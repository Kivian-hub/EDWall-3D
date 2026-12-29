import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startPortal } from '../server/server.mjs';
import { readModelSource } from '../src/transport.js';

test('Source reads check the file revision at each range, including beyond signed 32-bit offsets', async () => {
  const url = '/projects/area/api/models/11/file';
  const part = 32 * 1024 ** 2;
  const size = 2 ** 31 + 7;
  const segment = new Blob(Array(32).fill(new Blob([new Uint8Array(1024 ** 2)])));
  let stop = '', calls = 0;
  const read = async (path, {headers}) => {
    assert.equal(path, url);
    const offset = calls++ * part;
    const end = Math.min(size - 1, offset + part - 1);
    assert.equal(headers.Range, `bytes=${offset}-${end}`);
    assert.equal(headers['If-Match'], offset ? '"current"' : undefined);
    if (offset && stop === 'access') return {status:403};
    if (offset && stop === 'ignored') return {status:200};
    return {
      status:206, ok:true,
      headers:new Headers({
        ETag:offset && stop === 'changed' ? '"replaced"' : '"current"',
        'Content-Range':`bytes ${offset}-${end}/${size}`
      }),
      blob:async()=> offset && stop === 'short' ? new Blob([]) :
        offset + part <= size ? segment : new Blob(['END-NWD'])
    };
  };
  const {source} = await readModelSource(url, size, {read});
  assert.equal(calls, 65);
  assert.equal(source.size, size);
  assert.equal(await source.slice(2 ** 31).text(), 'END-NWD');
  for (stop of ['changed', 'ignored', 'short', 'access']) {
    calls = 0;
    await assert.rejects(readModelSource(url, size, {read}),
      {code:stop === 'access' ? 'access' : 'MODEL_SOURCE_CHANGED'});
    assert.equal(calls, 2);
  }
  stop = '';
  const storage = Object.assign(new Error('sensitive internal diagnostics'), {name:'QuotaExceededError'});
  for (const reason of [storage, new TypeError('Failed to fetch')]) {
    calls = 0;
    await assert.rejects(readModelSource(url, size, {read:async (...args) => {
      const part = await read(...args);
      part.blob = async () => { throw reason; };
      return part;
    }}), error => error.code === 'MODEL_DOWNLOAD_FAILED' &&
      error.message.includes('regular browser window') && !error.message.includes(reason.message));
  }
  const controller = new AbortController();
  calls = 0;
  await assert.rejects(readModelSource(url, size, {read, signal:controller.signal, progress:() => controller.abort()}),
    {name:'AbortError'});
  assert.equal(calls, 1);
});

test('The model API streams exact byte ranges, limits and retries, then reopens the verified source', async t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'source-files-'));
  const database = join(dir.path,'tags.sqlite');
  const start = () => startPortal({port:0,dbPath:database,host:'127.0.0.1'});
  let server = await start();
  t.after(async () => { await server.close(); dir.remove(); });
  const models = '/api/models';
  const file = readFileSync(new URL('./fixtures/native-sample.nwc', import.meta.url));
  const body = Buffer.from(file);
  const upload = () => fetch(server.url + models, {method:'POST', body,
    headers:{'Idempotency-Key':'first upload','X-Model-Name':'area.nwd'}});
  const post = await upload();
  assert.equal(post.status, 201);
  const model = await post.json();
  assert.equal(model.sizeBytes, body.length);
  const sources = join(dir.path,'custom-models');
  const source = join(sources,model.filename);
  assert.deepEqual(readFileSync(source),body);
  await server.close();
  server = await start();
  const retry = await upload();
  assert.equal(retry.status,200);
  assert.equal((await retry.json()).id,model.id);
  assert.deepEqual(readdirSync(sources),[model.filename]);
  const path = server.url + model.url;
  const head = await fetch(path,{method:'HEAD'});
  assert.equal(head.headers.get('Accept-Ranges'),'bytes');
  assert.equal(Number(head.headers.get('Content-Length')),body.length);
  const tag = head.headers.get('ETag');
  assert.ok(tag);
  for (const [range, startAt, endAt] of [['3-6',3,6],['-7',body.length-7,body.length-1],['20-',20,body.length-1]]) {
    const part = await fetch(path,{headers:{Range:'bytes='+range,'If-Match':tag}});
    assert.equal(part.status,206);
    assert.equal(part.headers.get('Content-Range'),`bytes ${startAt}-${endAt}/${body.length}`);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()),body.subarray(startAt,endAt+1));
  }
  for (const range of ['-0','2-1','2147483648-','-','0-1,5-8']) {
    const failed = await fetch(path,{headers:{Range:'bytes='+range}});
    assert.equal(failed.status,416);
    assert.equal(failed.headers.get('Content-Range'),'bytes */'+body.length);
    assert.equal((await failed.arrayBuffer()).byteLength,0);
  }
  assert.equal((await fetch(path,{headers:{Range:'bytes=0-1','If-Match':'"wrong"'}})).status,412);
  for (const lang of ['en','ru']) {
    const denied = await new Promise((resolve,reject) => {
      const req=request(server.url+models,{method:'POST',headers:{
        'Content-Length':16 * 1024 ** 3 + 1, 'Accept-Language':lang,
        'X-Model-Name':'oversized.nwd', 'Idempotency-Key':'too large'
      }}, res => {
        let text='';
        res.setEncoding('utf8');
        res.on('data',chunk => { text+=chunk; });
        res.on('end',()=>resolve({status:res.statusCode,...JSON.parse(text)}));
        res.on('error',reject);
      });
      req.on('error',reject);
      req.end();
    });
    assert.equal(denied.status,413);
    assert.equal(denied.code,'MODEL_UPLOAD_LIMIT');
    assert.match(denied.error,lang === 'ru' ? /16 ГиБ/ : /16 GiB/);
    assert.deepEqual(readdirSync(sources),[model.filename]);
  }
  const changed = Buffer.from(body);
  changed[changed.length - 1] ^= 1;
  writeFileSync(source,changed);
  const refused = await upload();
  assert.equal(refused.status,409);
  assert.equal((await refused.json()).code,'IDEMPOTENCY_CONFLICT');
  assert.deepEqual(readFileSync(source),changed);
  assert.deepEqual(readdirSync(sources),[model.filename]);
});
