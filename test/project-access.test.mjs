import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectAccess} from '../metabase/project-access.mjs';
import {parseAllowedLanHosts} from '../server/local-policy.mjs';

test('Viewer requests require live authorization for the configured project',async()=>{
  const config={origin:'https://192.168.1.20:8443',metabase:'http://127.0.0.1:3000'};
  assert.throws(()=>projectAccess(config),/ACCESS_CARD/);
  assert.throws(()=>projectAccess({...config,origin:'http://192.168.1.20',cardId:'2'}),/HTTPS/);
  let current={id:8,archived:false};
  const access=projectAccess({...config,cardId:'8',cacheTtlMs:0,request:async(url,opts)=>{
    assert.equal(url,config.metabase+'/api/card/8');
    assert.equal(opts.headers['X-Metabase-Session'],'synthetic-test-session');
    assert.ok(opts.signal);
    return Response.json(current,{status:current.status??200});
  }});
  const headers={cookie:'metabase.SESSION=synthetic-test-session'};
  assert.equal(await access({}),401);
  assert.equal(await access(headers),200);
  current={id:9,archived:false};
  assert.equal(await access(headers),403);
  current={id:8,archived:true};
  assert.equal(await access(headers),403);
  current={status:403};
  assert.equal(await access(headers),403);
  const offline=projectAccess({...config,cardId:'8',cacheTtlMs:0,request:async()=>{throw Error('Offline')}});
  assert.equal(await offline(headers),503);
});

test('projectAccess deduplicates concurrent checks, caches 200 only within TTL, and supports TECTUM_ALLOWED_LAN_HOSTS', async () => {
  const allowedHosts = parseAllowedLanHosts('tectum.corp.local, metabase.corp.local');
  let clock = 10_000;
  let calls = 0;
  let nextResponse = () => Response.json({ id: 42, archived: false }, { status: 200 });

  const access = projectAccess({
    origin: 'https://tectum.corp.local:8443',
    metabase: 'https://metabase.corp.local',
    cardId: '42',
    allowedHosts,
    cacheTtlMs: 15_000,
    now: () => clock,
    request: async () => {
      calls++;
      await new Promise(resolve => setTimeout(resolve, 15));
      return nextResponse();
    }
  });

  const headers = { cookie: 'metabase.SESSION=corp-session-123' };

  // 20 parallel bursts trigger only 1 Metabase API call
  const parallelStatuses = await Promise.all(Array.from({ length: 20 }, () => access(headers)));
  assert.deepEqual(parallelStatuses, Array(20).fill(200));
  assert.equal(calls, 1);

  // Cache hit inside TTL triggers no new API call
  clock += 5_000;
  assert.equal(await access(headers), 200);
  assert.equal(calls, 1);

  // Expiry past TTL re-queries and picks up revocation (403); 403 is never cached
  clock += 11_000;
  nextResponse = () => Response.json({ id: 42, archived: true }, { status: 200 });
  assert.equal(await access(headers), 403);
  assert.equal(calls, 2);

  // Next request immediately re-queries because 403 was not cached
  nextResponse = () => Response.json({ id: 42, archived: false }, { status: 200 });
  assert.equal(await access(headers), 200);
  assert.equal(calls, 3);
});

test('Metabase model-server serves report CSS assets with TECTUM_* env vars', async (t) => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { spawn } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { setTimeout: wait } = await import('node:timers/promises');
  const net = await import('node:net');

  const dir = await mkdtemp(join(tmpdir(), 'mb-css-'));
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'report-model.html'), '<!doctype html><html></html>');
  await writeFile(join(dir, 'assets', 'report-model-test.css'), '.language-switch{color:red}');

  const port = await new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
  const proc = spawn(process.execPath, ['metabase/model-server.mjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      TECTUM_VIEWER_DIST: dir,
      TECTUM_VIEWER_PORT: String(port),
      TECTUM_VIEWER_ORIGIN: `http://127.0.0.1:${port}`,
      TECTUM_METABASE_ORIGINS: `http://127.0.0.1:${port}`
    },
    stdio: 'ignore'
  });
  t.after(async () => { proc.kill(); await rm(dir, { recursive: true, force: true }); });

  for (let i = 0; i < 30; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/health`); if (r.ok) break; } catch {}
    await wait(100);
  }
  const css = await fetch(`http://127.0.0.1:${port}/assets/report-model-test.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') || '', /^text\/css/);
  assert.match(await css.text(), /language-switch/);
});
