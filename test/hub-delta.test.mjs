import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectHub } from '../server/hub-client.mjs';

const links = globalThis.EDWallLinks;
const project = 'Sample';
const base = links.addMany(links.empty(project), Array.from({length: 5}, (_, i) => ({
  id: 'sample-' + i, module: 'Audit', tag: 'P-' + i, document: 'drawing.pdf',
  revision: 'R1', origin: 'mention', page: 1
})));
const reviewed = base.events.slice(0, 4).reduce((state, event, index) =>
  links.decide(state, event.id, index === 3 ? 'reject' : 'confirm', {module:'Audit', author:'Engineer'}), base);
const delta = { append: 1, events: reviewed.events.slice(5), editions: [] };
const registry = links.add(links.empty(project), {
  id: 'local', document: 'local.pdf', tag: 'P-0', origin: 'manual', module: '3D'
});

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'review-changes-'));
  const configPath = join(dir, 'connection.json');
  const requests = [], replies = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const part of req) chunks.push(part);
    requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    const incoming = replies.shift();
    res.writeHead(incoming ? 200 : 400, {'content-type':'application/json'});
    res.end(JSON.stringify({installation:'sample', version:0, incoming}));
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive:true, force:true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await writeFile(configPath, JSON.stringify({
    port:server.address().port, project, module:'3D', workspace:null,
    scope:'North', installation:'sample', key:'demo'
  }));
  async function open(...responses) {
    replies.push(...responses);
    const client = await connectHub({project:{name:project}, configPath, publishable:async()=>null});
    try {
      await client.ready;
      return client.apply({registry,version:0});
    } finally { await client.close(); }
  }
  const read = () => readFile(join(dir, 'received.json'),'utf8');
  const first = await open({Audit:{version:1,data:base}});
  assert.equal(first.hub.version,1);
  return {open, read, requests};
}

test('decisions can follow findings in a separate Audit publication without resending local 3D links', async t => {
  const {open, requests} = await fixture(t);
  assert.throws(() => links.validate({...links.empty(project), events:delta.events}));
  const view = await open({Audit:{version:2,data:delta}});
  assert.equal(view.hub.version,2);
  assert.equal(view.hub.online,true);
  assert.deepEqual(view.registry.events, [...registry.events, ...reviewed.events]);
  const replay = await open({});
  assert.deepEqual(replay.registry,view.registry);
  assert.deepEqual(requests.map(x=>x.seen.Audit),[undefined,1,2]);
  assert.ok(requests.every(x=>x.publish===null));
});

test('a stale base requests a single full snapshot without publishing again', async t => {
  const {open, requests} = await fixture(t);
  const view = await open({Audit:{version:3,data:{...delta,append:2}}}, {Audit:{version:3,data:reviewed}});
  assert.equal(view.hub.version,3);
  assert.deepEqual(view.registry.events, [...registry.events, ...reviewed.events]);
  assert.equal(requests.length,3);
  assert.equal(requests[2].publish,null);
  assert.equal(requests[2].incremental,false);
  assert.equal(requests[2].seen.Audit,undefined);
});

test('a missing parent, changed link, foreign register or invalid retry leaves the last good state intact', async t => {
  const {open, read, requests} = await fixture(t);
  const prior = await read();
  for (const data of [
    {...delta,events:[{...delta.events[0],parent:'missing'}]},
    {...delta,events:[{...delta.events[0],tag:'other'}]},
    {...delta,project:'South'}, {...reviewed,project:'South'}, {...base,events:base.events.slice(1)}
  ]) {
    const view = await open({Audit:{version:2,data}});
    assert.equal(view.hub.online,false);
    assert.equal(view.hub.version,1);
    assert.equal(await read(),prior);
  }
  const count = requests.length;
  const wrong = { Audit:{version:3,data:{...delta,append:2}} };
  const view = await open(wrong, wrong);
  assert.equal(requests.length, count+2);
  assert.equal(view.hub.online,false);
  assert.equal(await read(),prior);
});
