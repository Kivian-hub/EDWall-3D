import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createNetServer, Socket } from 'node:net';
import { createServer, get } from 'node:http';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startPortal } from '../server/server.mjs';
import { createPostgresSources } from '../server/postgres-source.mjs';
import { loadNetworkConfig } from '../server/network-config.mjs';
import { portalCsp, localOrigin, isLocalIPv4, isPortalPath, localFilePath, parseAllowedLanHosts, normalizeIpAddress, isLocalSocketAddress, parseLocalListenHost } from '../server/local-policy.mjs';
import { installLocalSockets, lookupPrivateHost, selectLocalAddress, parseTrustedProxyCidrs, isTrustedProxyAddress, resolveRequestClient } from '../server/local-sockets.mjs';
import { createLocalFetch } from '../server/local-fetch.mjs';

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

test('LAN is opt-in by default, a network client uses session token, and publication URL never grants access', async t => {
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

  // 1. Local network mode (no publicUrl): LAN requires session token; loopback can toggle LAN live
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
  assert.match(setCookie, /tectum_lan=[a-f0-9]+;.*HttpOnly;.*SameSite=Strict/);
  const cookie = setCookie.split(';')[0];

  // Replay of the same QR URL is rejected (401), and loopback network-info exposes a rotated exchange code
  assert.equal((await fetch(personal.lanUrl + '/?tag=V3_NW_LO&lan_token=' + usedQrToken, { redirect: 'manual' })).status, 401);
  const rotatedInfo = await (await fetch(personal.url + '/api/network-info')).json();
  assert.ok(rotatedInfo.lanToken && rotatedInfo.lanToken !== usedQrToken);

  // Authenticated client can read tags but cannot toggle server LAN config
  assert.equal((await fetch(personal.lanUrl + '/api/tags', { headers: { Cookie: cookie } })).status, 200);
  const sessionToken = cookie.slice(cookie.indexOf('=') + 1);
  // One-release compatibility: old cookie and token header values still authenticate.
  assert.equal((await fetch(personal.lanUrl + '/api/tags', { headers: { Cookie: 'cadlink_lan=' + sessionToken } })).status, 200);
  assert.equal((await fetch(personal.lanUrl + '/api/tags', { headers: { 'x-tectum-lan-token': sessionToken } })).status, 200);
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

test('TECTUM_ALLOWED_LAN_HOSTS allows allowlisted internal hostnames only when resolved strictly to private IPv4', async () => {
  assert.throws(() => parseAllowedLanHosts('203.0.113.5'), /TECTUM_ALLOWED_LAN_HOSTS/);
  assert.throws(() => parseAllowedLanHosts('https://metabase.corp.local'), /TECTUM_ALLOWED_LAN_HOSTS/);
  assert.throws(() => parseAllowedLanHosts('*.corp.local'), /TECTUM_ALLOWED_LAN_HOSTS/);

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

function freeTcpPort() {
  return new Promise((resolve, reject) => {
    const reservation = createNetServer();
    reservation.once('error', reject);
    reservation.listen(0, '127.0.0.1', () => {
      const port = reservation.address().port;
      reservation.close(() => resolve(port));
    });
  });
}

async function startViewerProcess(t, overrides = {}) {
  const port = await freeTcpPort();
  const child = spawn(process.execPath, [fileURLToPath(new URL('../metabase/model-server.mjs', import.meta.url))], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: {
      ...process.env,
      TECTUM_VIEWER_PORT: String(port),
      TECTUM_VIEWER_ORIGIN: `http://127.0.0.1:${port}`,
      TECTUM_METABASE_ORIGINS: `http://127.0.0.1:${port}`,
      TECTUM_ALLOWED_LAN_HOSTS: '',
      TECTUM_TRUSTED_PROXY_CIDRS: '',
      ...overrides
    },
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited;
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error(`viewer exited early: ${stderr}`);
    try {
      const response = await fetch(base + '/health', { signal: AbortSignal.timeout(500) });
      await response.text();
      if (response.ok) return { base, port, child };
    } catch {}
    await wait(50);
  }
  throw new Error(`viewer did not start: ${stderr}`);
}

test('IPv4-mapped IPv6, loopback ::1 and localhost follow the local policy', async () => {
  assert.equal(normalizeIpAddress('::ffff:127.0.0.1'), '127.0.0.1');
  assert.equal(normalizeIpAddress('::ffff:7f00:1'), '127.0.0.1');
  assert.equal(normalizeIpAddress('[::FFFF:10.0.0.5]'), '10.0.0.5');
  assert.equal(normalizeIpAddress('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(isLocalIPv4('::ffff:127.0.0.1'), false);
  for (const address of ['127.0.0.1','127.0.0.2','10.1.2.3','172.16.0.1','192.168.1.5','::1','::ffff:127.0.0.1','::ffff:10.1.2.3']) {
    assert.equal(isLocalSocketAddress(address), true, address);
  }
  for (const address of ['203.0.113.9','::ffff:203.0.113.9','2001:db8::1','0.0.0.0','',null]) {
    assert.equal(isLocalSocketAddress(address), false, String(address));
  }

  assert.equal(localOrigin('http://localhost:3000/', { allowedHosts: new Set() }), 'http://localhost:3000');
  assert.equal(parseLocalListenHost(undefined), '127.0.0.1');
  assert.equal(parseLocalListenHost(''), '127.0.0.1');
  assert.equal(parseLocalListenHost('localhost'), '127.0.0.1');
  assert.equal(parseLocalListenHost('::ffff:127.0.0.1'), '127.0.0.1');
  assert.equal(parseLocalListenHost('::1'), '::1');
  assert.equal(parseLocalListenHost('0.0.0.0'), '0.0.0.0');
  assert.equal(parseLocalListenHost('10.1.2.3'), '10.1.2.3');
  for (const host of ['::', '203.0.113.5', '8.8.8.8', 'example.invalid', '100.64.0.1']) {
    assert.throws(() => parseLocalListenHost(host), /TECTUM_VIEWER_HOST/);
  }

  const mixed = [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }];
  assert.equal(await lookupPrivateHost('localhost', { lookup: (_h, _o, cb) => cb(null, mixed) }), '127.0.0.1');
  assert.deepEqual(selectLocalAddress('localhost', mixed), { address: '127.0.0.1', family: 4 });
  assert.deepEqual(selectLocalAddress('localhost', [{ address: '::1', family: 6 }]), { address: '::1', family: 6 });
  for (const answers of [
    [{ address: '127.0.0.1', family: 4 }, { address: '203.0.113.5', family: 4 }],
    [{ address: '127.0.0.1', family: 4 }, { address: '2001:db8::1', family: 6 }],
    [{ address: '::1', family: 6 }, { address: '203.0.113.5', family: 4 }],
    []
  ]) {
    await assert.rejects(lookupPrivateHost('localhost', { lookup: (_h, _o, cb) => cb(null, answers) }), /IPv4/);
  }
});

test('localhost lookup validates every answer but connects over IPv4 when ::1 is also present', async () => {
  const saved = Socket.prototype.connect;
  let captured = null;
  try {
    Socket.prototype.connect = (...args) => { captured = Array.isArray(args[0]) ? args[0][0] : args[0]; };
    installLocalSockets({
      allowedHosts: parseAllowedLanHosts(''),
      lookup: (_host, _opts, cb) => cb(null, [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }])
    });
    new Socket().connect({ host: 'localhost', port: 443 });
    assert.equal(typeof captured?.lookup, 'function');
    await new Promise((resolve, reject) => {
      captured.lookup('localhost', { all: true }, (error, list) => {
        if (error) return reject(error);
        assert.deepEqual(list, [{ address: '127.0.0.1', family: 4 }]);
        resolve();
      });
    });
    await new Promise((resolve, reject) => {
      captured.lookup('localhost', {}, (error, address, family) => {
        if (error) return reject(error);
        assert.equal(address, '127.0.0.1');
        assert.equal(family, 4);
        resolve();
      });
    });

    installLocalSockets({
      allowedHosts: parseAllowedLanHosts(''),
      lookup: (_host, _opts, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }, { address: '203.0.113.9', family: 4 }])
    });
    captured = null;
    new Socket().connect({ host: 'localhost', port: 443 });
    await new Promise(resolve => {
      captured.lookup('localhost', {}, error => {
        assert.match(error?.message || '', /IPv4/);
        resolve();
      });
    });
  } finally { Socket.prototype.connect = saved; }
});

test('forwarding headers require an explicitly trusted proxy and validated local hops', () => {
  const trusted = parseTrustedProxyCidrs('172.28.0.10/32, 10.20.0.0/16, ::1');
  assert.equal(isTrustedProxyAddress('172.28.0.10', trusted), true);
  assert.equal(isTrustedProxyAddress('::ffff:172.28.0.10', trusted), true);
  assert.equal(isTrustedProxyAddress('172.28.0.11', trusted), false);
  assert.equal(isTrustedProxyAddress('10.20.9.8', trusted), true);
  assert.equal(isTrustedProxyAddress('::1', trusted), true);
  assert.equal(isTrustedProxyAddress('::ffff:10.20.9.8', trusted), true);
  const okay = options => {
    const result = resolveRequestClient(options);
    assert.equal(result.ok, true, result.reason);
    return result;
  };
  const denied = options => {
    const result = resolveRequestClient(options);
    assert.equal(result.ok, false);
    return result;
  };

  const docker = okay({ remoteAddress: '::ffff:172.28.0.10', headers: { 'x-forwarded-for': '172.28.0.1' }, trustedProxies: trusted });
  assert.equal(docker.client, '172.28.0.1');
  assert.deepEqual(docker.chain, ['172.28.0.1']);
  const chain = okay({ remoteAddress: '172.28.0.10', headers: { 'x-forwarded-for': '172.28.0.1, 172.28.0.20' }, trustedProxies: trusted });
  assert.deepEqual(chain.chain, ['172.28.0.1', '172.28.0.20']);
  assert.equal(chain.client, '172.28.0.1');
  assert.equal(okay({ remoteAddress: '::ffff:172.28.0.10', headers: { 'x-forwarded-for': '::ffff:172.28.0.1' }, trustedProxies: trusted }).client, '172.28.0.1');
  assert.equal(okay({ remoteAddress: '::1', headers: { forwarded: 'for=127.0.0.1;proto=https' }, trustedProxies: trusted }).client, '127.0.0.1');
  assert.equal(okay({ remoteAddress: '::1', headers: { forwarded: 'for="[::1]:4711";proto=https' }, trustedProxies: trusted }).client, '::1');
  assert.equal(okay({ remoteAddress: '172.28.0.10', headers: { 'x-forwarded-for': '10.20.30.40', forwarded: 'for="10.20.30.40";proto=https' }, trustedProxies: trusted }).client, '10.20.30.40');
  assert.equal(okay({ remoteAddress: '172.28.0.10', headers: {}, trustedProxies: trusted }).client, '172.28.0.10');

  const none = parseTrustedProxyCidrs('');
  denied({ remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '127.0.0.1' }, trustedProxies: none });
  denied({ remoteAddress: '192.168.1.20', headers: { 'x-forwarded-for': '127.0.0.1' }, trustedProxies: none });
  denied({ remoteAddress: '::ffff:127.0.0.1', headers: { forwarded: 'for=127.0.0.1' }, trustedProxies: none });
  assert.equal(okay({ remoteAddress: '::ffff:127.0.0.1', headers: {}, trustedProxies: none }).client, '127.0.0.1');

  denied({ remoteAddress: '172.28.0.10', headers: { 'x-forwarded-for': '203.0.113.9' }, trustedProxies: trusted });
  denied({ remoteAddress: '172.28.0.10', headers: { 'x-forwarded-for': '127.0.0.1, not-an-ip' }, trustedProxies: trusted });
  denied({ remoteAddress: '172.28.0.10', headers: { 'x-forwarded-for': '127.0.0.1:99999' }, trustedProxies: trusted });
  denied({ remoteAddress: '172.28.0.10', headers: { 'x-forwarded-for': '' }, trustedProxies: trusted });
  denied({ remoteAddress: '172.28.0.10', headers: { forwarded: 'for=unknown' }, trustedProxies: trusted });
  denied({ remoteAddress: '172.28.0.10', headers: { forwarded: 'proto=https' }, trustedProxies: trusted });
  denied({ remoteAddress: '172.28.0.10', headers: { forwarded: 'for=127.0.0.1;for=10.0.0.1' }, trustedProxies: trusted });
  denied({ remoteAddress: '172.28.0.10', headers: { 'x-forwarded-for': '127.0.0.1', forwarded: 'for=10.20.30.40' }, trustedProxies: trusted });
  denied({ remoteAddress: '203.0.113.9', headers: {}, trustedProxies: none });

  for (const value of ['127.0.0.1/33', 'localhost', '127.0.0.1/nope', '::ffff:10.0.0.0/95']) {
    assert.throws(() => parseTrustedProxyCidrs(value), /TECTUM_TRUSTED_PROXY_CIDRS/);
  }
});

test('local fetch rechecks DNS and redirects on every hop; public answers never get a request', async t => {
  const hits = [];
  const server = createServer((req, res) => {
    hits.push(req.url);
    if (req.url === '/ok') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return; }
    if (req.url === '/redirect-local') { res.writeHead(302, { location: '/ok' }); res.end(); return; }
    if (req.url === '/redirect-external') { res.writeHead(302, { location: 'http://203.0.113.9/escape' }); res.end(); return; }
    if (req.url === '/redirect-host') { res.writeHead(302, { location: 'http://outside.invalid/escape' }); res.end(); return; }
    if (req.url === '/loop') { res.writeHead(302, { location: '/loop' }); res.end(); return; }
    res.writeHead(404); res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(() => new Promise(resolve => server.close(resolve)));

  const dns = {
    'viewer.local': [{ address: '127.0.0.1', family: 4 }],
    localhost: [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }]
  };
  const lookups = [];
  const localFetch = createLocalFetch({
    allowedHosts: parseAllowedLanHosts('viewer.local'),
    lookup: (host, _options, callback) => { lookups.push(host); callback(null, dns[host] ?? []); },
    maxRedirects: 2
  });

  const base = `http://viewer.local:${port}`;
  let response = await localFetch(base + '/ok');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'ok');
  assert.deepEqual(lookups, ['viewer.local']);

  lookups.length = 0;
  response = await localFetch(`http://localhost:${port}/ok`);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'ok');
  assert.deepEqual(lookups, ['localhost']);

  hits.length = 0;
  lookups.length = 0;
  response = await localFetch(base + '/redirect-local');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'ok');
  assert.deepEqual(hits, ['/redirect-local', '/ok']);
  assert.deepEqual(lookups, ['viewer.local', 'viewer.local']);

  hits.length = 0;
  lookups.length = 0;
  await assert.rejects(localFetch(base + '/redirect-external'), /blocked redirect/i);
  assert.deepEqual(hits, ['/redirect-external']);
  assert.deepEqual(lookups, ['viewer.local']);

  hits.length = 0;
  lookups.length = 0;
  await assert.rejects(localFetch(base + '/redirect-host'), /blocked redirect/i);
  assert.deepEqual(hits, ['/redirect-host']);
  assert.deepEqual(lookups, ['viewer.local']);

  hits.length = 0;
  dns['viewer.local'] = [{ address: '203.0.113.9', family: 4 }];
  await assert.rejects(localFetch(base + '/ok'), /IPv4|non-local/i);
  assert.deepEqual(hits, []);
  dns['viewer.local'] = [{ address: '127.0.0.1', family: 4 }, { address: '203.0.113.9', family: 4 }];
  await assert.rejects(localFetch(base + '/ok'), /IPv4|non-local/i);
  assert.deepEqual(hits, []);
  dns['viewer.local'] = [{ address: '127.0.0.1', family: 4 }, { address: '2001:db8::1', family: 6 }];
  await assert.rejects(localFetch(base + '/ok'), /IPv4|non-local/i);
  assert.deepEqual(hits, []);

  dns['viewer.local'] = [{ address: '127.0.0.1', family: 4 }];
  await assert.rejects(localFetch(base + '/loop'), /too many redirects/i);
});

test('local fetch pins the validated IPv4 and preserves the TLS SNI hostname', async () => {
  const localFetch = createLocalFetch({
    allowedHosts: parseAllowedLanHosts('viewer.local'),
    lookup: (_host, _options, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }])
  });
  const saved = https.request;
  let captured;
  try {
    https.request = (options, _callback) => {
      captured = options;
      const request = new EventEmitter();
      request.write = () => {};
      request.end = () => queueMicrotask(() => request.emit('error', new Error('stubbed transport')));
      return request;
    };
    await assert.rejects(localFetch('https://viewer.local:8443/check', { headers: { accept: 'application/json' } }), /stubbed transport/);
  } finally { https.request = saved; }
  assert.equal(captured.hostname, 'viewer.local');
  assert.equal(captured.servername, 'viewer.local');
  assert.equal(captured.family, 4);
  assert.equal(captured.agent, false);
  assert.equal(captured.path, '/check');
  assert.equal(captured.headers.accept, 'application/json');
  await new Promise((resolve, reject) => {
    captured.lookup('viewer.local', {}, (error, address, family) => {
      if (error) return reject(error);
      assert.equal(address, '127.0.0.1');
      assert.equal(family, 4);
      resolve();
    });
  });
  await new Promise((resolve, reject) => {
    captured.lookup('viewer.local', { all: true }, (error, list) => {
      if (error) return reject(error);
      assert.deepEqual(list, [{ address: '127.0.0.1', family: 4 }]);
      resolve();
    });
  });
});

test('model-server rejects forwarded headers by default and validates chains only from trusted proxy CIDRs', async t => {
  const strict = await startViewerProcess(t);
  const strictStatus = async headers => {
    const response = await fetch(strict.base + '/health', { headers });
    await response.text();
    return response.status;
  };
  assert.equal(await strictStatus(undefined), 200);
  assert.equal(await strictStatus({ 'x-forwarded-for': '127.0.0.1' }), 403);
  assert.equal(await strictStatus({ forwarded: 'for=127.0.0.1' }), 403);

  const trusted = await startViewerProcess(t, {
    TECTUM_TRUSTED_PROXY_CIDRS: '127.0.0.1/32',
    TECTUM_VIEWER_HOST: '127.0.0.1'
  });
  const trustedStatus = async headers => {
    const response = await fetch(trusted.base + '/health', { headers });
    await response.text();
    return response.status;
  };
  assert.equal(await trustedStatus({ 'x-forwarded-for': '10.1.2.3' }), 200);
  assert.equal(await trustedStatus({ 'x-forwarded-for': '127.0.0.1, 10.1.2.3' }), 200);
  assert.equal(await trustedStatus({ 'x-forwarded-for': '::ffff:10.1.2.3' }), 200);
  assert.equal(await trustedStatus({ forwarded: 'for=10.1.2.3;proto=https' }), 200);
  assert.equal(await trustedStatus({ 'x-forwarded-for': '203.0.113.9' }), 403);
  assert.equal(await trustedStatus({ 'x-forwarded-for': 'not-an-ip' }), 403);
  assert.equal(await trustedStatus({ 'x-forwarded-for': '10.1.2.3', forwarded: 'for=127.0.0.1' }), 403);
});

test('the installed socket guard accepts the pinned local fetch path', async t => {
  const server = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('guarded'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(() => new Promise(resolve => server.close(resolve)));
  const saved = Socket.prototype.connect;
  try {
    const allowedHosts = parseAllowedLanHosts('viewer.local');
    const lookup = (_host, _options, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }]);
    installLocalSockets({ allowedHosts, lookup });
    const localFetch = createLocalFetch({ allowedHosts, lookup });
    const response = await localFetch(`http://viewer.local:${port}/ok`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'guarded');
    const body = await new Promise((resolve, reject) => {
      get({ host: 'viewer.local', port, path: '/ok', lookup }, res => {
        let text = '';
        res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve(text));
      }).on('error', reject);
    });
    assert.equal(body, 'guarded');
  } finally { Socket.prototype.connect = saved; }
});

test('Docker example pins loopback ports and trusts only the fixed proxy address', async () => {
  const compose = await readFile(new URL('../metabase/docker-compose.example.yml', import.meta.url), 'utf8');
  assert.match(compose, /^name: tectum-metabase-viewer$/m);
  assert.match(compose, /^\s+TECTUM_VIEWER_HOST: 0\.0\.0\.0$/m);
  assert.match(compose, /^\s+TECTUM_ALLOWED_LAN_HOSTS: metabase,localhost,host\.docker\.internal$/m);
  assert.match(compose, /^\s+TECTUM_TRUSTED_PROXY_CIDRS: 172\.28\.0\.10\/32$/m);
  assert.match(compose, /^\s+- "127\.0\.0\.1:\$\{TECTUM_METABASE_PORT:-8443\}:\$\{TECTUM_METABASE_PORT:-8443\}"$/m);
  assert.match(compose, /^\s+- "127\.0\.0\.1:\$\{TECTUM_VIEWER_PUBLIC_PORT:-8444\}:\$\{TECTUM_VIEWER_PUBLIC_PORT:-8444\}"$/m);
  assert.doesNotMatch(compose, /^\s+- "(?:8443|8444):/m);
  assert.match(compose, /^\s+- "127\.0\.0\.1:\$\{TECTUM_METABASE_HTTP_PORT:-3000\}:3000"$/m);
  assert.match(compose, /ipv4_address: 172\.28\.0\.10/);
  assert.match(compose, /subnet: 172\.28\.0\.0\/24/);
  const caddy = await readFile(new URL('../metabase/Caddyfile.example', import.meta.url), 'utf8');
  assert.match(caddy, /request_header -Forwarded/);
  assert.match(caddy, /request_header -X-Forwarded-For/);
  assert.match(caddy, /reverse_proxy viewer:8776/);
});
test('Server restricts connections to approved origins in the current mode',()=>{
  const allowlist = [{scope:'lan',origin:'http://192.168.2.1:8123'},
    {scope:'internet',origin:'https://example.org'}, {scope:'lan',origin:'http://invalid;script-src *'}];
  const policy = mode => portalCsp({networkPolicy:{mode,allowlist}}).split('; ').find(s=>s.startsWith('connect-src'));
  assert.equal(policy('local'), "connect-src 'self' blob: data:");
  assert.equal(policy('lan'), "connect-src 'self' http://192.168.2.1:8123 blob: data:");
  assert.equal(policy('internet'), "connect-src 'self' http://192.168.2.1:8123 https://example.org blob: data:");
  assert.match(portalCsp({portable:true}), /connect-src https: http: blob: data:/);
});
