import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Socket } from 'node:net';
import { get } from 'node:http';
import { startPortal } from '../server/server.mjs';
import { createPostgresSources } from '../server/postgres-source.mjs';
import { loadNetworkConfig } from '../server/network-config.mjs';
import { localOrigin, isLocalIPv4, isPortalPath, localFilePath, parseAllowedLanHosts } from '../server/local-policy.mjs';
import { installLocalSockets, lookupPrivateHost } from '../server/local-sockets.mjs';

test('addresses are checked before DNS, parsing driver parameters or opening files', async () => {
  for (const ip of ['10.1.2.3','172.16.0.1','172.31.255.254','192.168.0.254','127.0.0.1']) {
    assert.equal(localOrigin('http://' + ip + ':8775/'), 'http://' + ip + ':8775');
  }
  for (const ip of ['0.0.0.0','172.15.1.1','172.32.0.1','100.90.1.1','192.168.1.256','012.1.1.1',
    '169.254.10.1','203.0.113.2','[::1]','[::ffff:203.0.113.5]','example.invalid','pc.ts.net']) {
    assert.equal(isLocalIPv4(ip), false);
    assert.throws(() => localOrigin('http://' + ip));
    await assert.rejects(startPortal({ port: 0, lanHost: ip }), /IPv4/);
  }
  for (const addr of ['https://127.0.0.1@outside.invalid', 'http://10.1.2.3/a','http://10.0.0.1\\@other/',
      'file:///c:/a','http://203.0.113.5','http://127.0.0.1?host=x']) {
    await assert.rejects(startPortal({ publicUrl: addr }), /IPv4/);
  }
  await assert.rejects(startPortal({ tailscaleHost: '100.100.100.100' }), /Tailscale/);
  for (const url of ['//outside.invalid', '/\\outside.invalid', '/\t/outside.invalid', 'https://outside.invalid',
      'file://outside.invalid/', '\\\\outside.invalid\\x', 'javascript:alert(1)']) assert.equal(isPortalPath(url), false);
  for (const value of ['\\\\outside.invalid\\x','//outside.invalid','https://outside.invalid/','file://server/x'])
    assert.throws(() => localFilePath(value));
  const create = address => createPostgresSources([{ id:'a', name:'db', schema:'a', relation:'r',
    connectionString: 'postgresql://user@' + address }]);
  for (const address of ['127.0.0.1/db?host=outside.invalid','192.168.1.1/db?sslcert=//outside.invalid/x',
    'outside.invalid/db','203.0.113.1/db','100.100.100.100/db','[2001:db8::1]/db']) assert.throws(() => create(address), /IPv4/);
  assert.equal(create('192.168.1.25:5432/db').list().length, 1);
});

test('legacy config cannot restore remote access, local listener rejects forwarded and foreign Host', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-portal-'));
  const config = join(dir,'old.json');
  await writeFile(config,JSON.stringify({autoDetectLan:false,lanHost:'203.0.113.3',tailscaleHost:'100.96.2.3',tailscaleDns:'demo.ts.net'}));
  assert.deepEqual(await loadNetworkConfig(config), {lanHost:undefined,autoDetectLan:false});
  const portal = await startPortal({port:0,dbPath:join(dir,'tags.sqlite')});
  t.after(async () => {
    await portal.close();
    await rm(dir,{recursive:true,force:true});
  });
  for (const headers of [{host:'outside.invalid'}, {'x-forwarded-for':'203.0.113.5'}, {forwarded:'host=outside.invalid'}]) {
    const status = await new Promise((resolve,reject) => get(portal.url, {headers}, r => {
      r.resume(); resolve(r.statusCode);
    }).on('error',reject));
    assert.equal(status,403);
  }
  for (const path of ['/', '/sw.js', '/api/health']) {
    const response = await fetch(portal.url + path);
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-security-policy'), /connect-src 'self' blob: data:;/);
    assert.equal(response.headers.get('x-dns-prefetch-control'),'off');
    await response.arrayBuffer();
  }
  const response = await fetch(portal.url + '/api/tags/V3_NW_LO', {method:'PATCH',headers:{'content-type':'application/json'},
    body:JSON.stringify({links:[{label:'remote',url:'//outside.invalid'}]})});
  assert.equal(response.status,400);
});

test('TCP guard refuses non-local targets before delegating to the OS', () => {
  const saved = Socket.prototype.connect;
  let calls = 0;
  try {
    Socket.prototype.connect = () => { calls++; };
    installLocalSockets();
    for (const host of ['outside.invalid','203.0.113.1','100.65.1.2','::1']) {
      assert.throws(() => new Socket().connect({host,port:80}),/IPv4/);
      assert.throws(() => new Socket().connect(443,host),/IPv4/);
    }
    assert.equal(calls,0);
    new Socket().connect({host:'192.168.1.1',port:5432});
    assert.equal(calls,1);
  } finally { Socket.prototype.connect = saved; }
});

test('LAN is opt-in by default, personal phone uses session token, and publication URL never grants access', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-lan-auth-'));
  let personal;
  let biPortal;
  t.after(async () => {
    if (biPortal) await biPortal.close();
    if (personal) await personal.close();
    await rm(dir, { recursive: true, force: true });
  });

  // Missing config or autoDetectLan:false with stale private IP keeps LAN off
  const missingCfg = join(dir, 'missing.json');
  assert.deepEqual(await loadNetworkConfig(missingCfg), { lanHost: undefined, autoDetectLan: false });
  const staleCfg = join(dir, 'stale.json');
  await writeFile(staleCfg, JSON.stringify({ lanHost: '192.168.0.50', autoDetectLan: false }));
  assert.deepEqual(await loadNetworkConfig(staleCfg), { lanHost: undefined, autoDetectLan: false });

  // 1. Personal phone mode (no publicUrl): LAN requires session token; loopback can toggle LAN live
  const cfgPath = join(dir, 'home-network.json');
  personal = await startPortal({ port: 0, dbPath: join(dir, 'personal.sqlite'), lanHost: '127.0.0.2', lanConfigPath: cfgPath });

  assert.equal((await fetch(personal.lanUrl + '/api/health')).status, 200);
  assert.equal((await fetch(personal.lanUrl + '/api/tags')).status, 401);
  assert.equal((await fetch(personal.lanUrl + '/')).status, 401);

  // Loopback gets lanToken + toggle capability
  const netInfo = await (await fetch(personal.url + '/api/network-info')).json();
  assert.equal(netInfo.lanEnabled, true);
  assert.equal(netInfo.lanToggleSupported, true);
  assert.equal(netInfo.lanToken, personal.lanToken);

  // Handshake via one-time QR URL sets HttpOnly cookie, strips lan_token from redirect URL, and invalidates replay
  const usedQrToken = personal.lanToken;
  const handshake = await fetch(personal.lanUrl + '/?tag=V3_NW_LO&lan_token=' + usedQrToken, { redirect: 'manual' });
  assert.equal(handshake.status, 302);
  assert.equal(handshake.headers.get('location'), '/?tag=V3_NW_LO');
  const setCookie = handshake.headers.get('set-cookie') || '';
  assert.match(setCookie, /kladis_lan=[a-f0-9]+;.*HttpOnly;.*SameSite=Strict/);
  const cookie = setCookie.split(';')[0];

  // Replay of the same QR URL is rejected (401), and loopback network-info exposes a rotated exchange code
  assert.equal((await fetch(personal.lanUrl + '/?tag=V3_NW_LO&lan_token=' + usedQrToken, { redirect: 'manual' })).status, 401);
  const rotatedInfo = await (await fetch(personal.url + '/api/network-info')).json();
  assert.ok(rotatedInfo.lanToken && rotatedInfo.lanToken !== usedQrToken);

  // Authenticated phone can read tags but cannot toggle server LAN config
  assert.equal((await fetch(personal.lanUrl + '/api/tags', { headers: { Cookie: cookie } })).status, 200);
  const sessionToken = cookie.slice(cookie.indexOf('=') + 1);
  // One-release compatibility: old cookie and token header values still authenticate.
  assert.equal((await fetch(personal.lanUrl + '/api/tags', { headers: { Cookie: 'cadlink_lan=' + sessionToken } })).status, 200);
  assert.equal((await fetch(personal.lanUrl + '/api/tags', { headers: { 'x-kladis-lan-token': sessionToken } })).status, 200);
  assert.equal((await fetch(personal.lanUrl + '/api/tags', { headers: { 'x-portal-lan-token': sessionToken } })).status, 200);
  const lanToggleAttempt = await fetch(personal.lanUrl + '/api/network-config', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false })
  });
  assert.equal(lanToggleAttempt.status, 403);

  // Cross-site fetch metadata is rejected even on loopback
  const crossSite = await fetch(personal.url + '/api/network-config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
    body: JSON.stringify({ enabled: false })
  });
  assert.equal(crossSite.status, 403);

  // Loopback disables LAN cleanly and re-enables with a rotated token
  const prevToken = personal.lanToken;
  const offResp = await fetch(personal.url + '/api/network-config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false })
  });
  assert.equal(offResp.status, 200);
  const offData = await offResp.json();
  assert.equal(offData.lanEnabled, false);
  assert.equal(personal.lanUrl, undefined);
  assert.deepEqual(await loadNetworkConfig(cfgPath), { lanHost: undefined, autoDetectLan: false });

  const onResp = await fetch(personal.url + '/api/network-config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true, host: '127.0.0.2' })
  });
  assert.equal(onResp.status, 200);
  const onData = await onResp.json();
  assert.equal(onData.lanEnabled, true);
  assert.ok(onData.lanToken && onData.lanToken !== prevToken);

  // 2. Metabase deep-link mode (publicUrl set): LAN still requires owner authorization
  biPortal = await startPortal({
    port: 0,
    dbPath: join(dir, 'bi.sqlite'),
    lanHost: '127.0.0.2',
    publicUrl: 'http://127.0.0.2:8775/'
  });
  for (const path of ['/api/tags', '/api/projects', '/api/backup.zip', '/api/network-info', '/model.ifc', '/']) {
    for (const method of ['GET','HEAD']) {
      assert.equal((await fetch(biPortal.lanUrl + path, {method})).status, 401, method+' '+path);
    }
  }
  assert.equal((await fetch(biPortal.lanUrl + '/api/tags/V3_NW_LO', {method:'PATCH'})).status, 401);
  assert.equal((await fetch(biPortal.url + '/api/tags')).status, 200);
});

test('KLADIS_ALLOWED_LAN_HOSTS allows allowlisted internal hostnames only when resolved strictly to private IPv4', async () => {
  assert.throws(() => parseAllowedLanHosts('203.0.113.5'), /KLADIS_ALLOWED_LAN_HOSTS/);
  assert.throws(() => parseAllowedLanHosts('https://metabase.corp.local'), /KLADIS_ALLOWED_LAN_HOSTS/);
  assert.throws(() => parseAllowedLanHosts('*.corp.local'), /KLADIS_ALLOWED_LAN_HOSTS/);

  const allowedHosts = parseAllowedLanHosts('metabase.corp.local, pg-intranet.local');
  assert.equal(localOrigin('https://metabase.corp.local:8443/', { allowedHosts }), 'https://metabase.corp.local:8443');
  assert.throws(() => localOrigin('https://outside.invalid:8443/', { allowedHosts }), /IPv4/);

  const sources = createPostgresSources([{
    id: 'corp', name: 'Corp DB', schema: 'public', relation: 'tags_view',
    connectionString: 'postgresql://reader@pg-intranet.local:5432/plant?sslmode=verify-full'
  }], () => {}, { allowedHosts });
  assert.equal(sources.list().length, 1);

  assert.throws(() => createPostgresSources([{
    id: 'bad', name: 'Bad DB', schema: 'public', relation: 'tags_view',
    connectionString: 'postgresql://reader@outside.invalid:5432/plant'
  }], () => {}, { allowedHosts }), /IPv4/);

  // lookupPrivateHost verifies every DNS answer is private IPv4
  const okIp = await lookupPrivateHost('metabase.corp.local', {
    lookup: (_host, _opts, cb) => cb(null, [{ address: '10.20.30.40', family: 4 }])
  });
  assert.equal(okIp, '10.20.30.40');

  await assert.rejects(lookupPrivateHost('metabase.corp.local', {
    lookup: (_host, _opts, cb) => cb(null, [{ address: '203.0.113.5', family: 4 }])
  }), /IPv4/);

  await assert.rejects(lookupPrivateHost('metabase.corp.local', {
    lookup: (_host, _opts, cb) => cb(null, [
      { address: '10.20.30.40', family: 4 },
      { address: '203.0.113.5', family: 4 }
    ])
  }), /IPv4/);

  // installLocalSockets wraps DNS lookup for allowlisted hosts and still blocks non-allowlisted hosts before DNS
  const saved = Socket.prototype.connect;
  let capturedOpts = null;
  let dnsCalls = 0;
  try {
    Socket.prototype.connect = (...args) => { capturedOpts = Array.isArray(args[0]) ? args[0][0] : args[0]; };
    installLocalSockets({
      allowedHosts,
      lookup: (_host, _opts, cb) => {
        dnsCalls++;
        cb(null, [{ address: '10.20.30.40', family: 4 }]);
      }
    });
    assert.throws(() => new Socket().connect({ host: 'evil.corp.local', port: 443 }), /IPv4/);
    assert.equal(dnsCalls, 0);

    new Socket().connect({ host: 'metabase.corp.local', port: 443 });
    assert.equal(typeof capturedOpts?.lookup, 'function');
    await new Promise((resolve, reject) => {
      capturedOpts.lookup('metabase.corp.local', { family: 4 }, (err, address, family) => {
        if (err) return reject(err);
        assert.equal(address, '10.20.30.40');
        assert.equal(family, 4);
        resolve();
      });
    });
    assert.equal(dnsCalls, 1);

    // Mixed/public DNS answer is rejected before TCP connect
    capturedOpts = null;
    installLocalSockets({
      allowedHosts,
      lookup: (_host, _opts, cb) => cb(null, [{ address: '203.0.113.9', family: 4 }])
    });
    new Socket().connect({ host: 'metabase.corp.local', port: 443 });
    await new Promise((resolve) => {
      capturedOpts.lookup('metabase.corp.local', {}, (err) => {
        assert.match(err?.message || '', /IPv4/);
        resolve();
      });
    });
  } finally {
    Socket.prototype.connect = saved;
  }
});

test('LAN listener automatically shuts down after idle timeout', async (t) => {
  const { setTimeout: wait } = await import('node:timers/promises');
  const dir = await mkdtemp(join(tmpdir(), 'local-lan-idle-'));
  const portal = await startPortal({
    port: 0,
    dbPath: join(dir, 'tags.sqlite'),
    lanHost: '127.0.0.2',
    lanIdleMs: 80
  });
  t.after(async () => {
    await portal.close();
    await rm(dir, { recursive: true, force: true });
  });
  assert.ok(portal.lanUrl);
  for (let i = 0; i < 20 && portal.lanUrl; i++) await wait(30);
  assert.equal(portal.lanUrl, undefined);
  const netInfo = await (await fetch(portal.url + '/api/network-info')).json();
  assert.equal(netInfo.lanEnabled, false);
});
