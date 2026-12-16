// Defence in depth for the portal's own Node processes, before TCP or DNS.
// http, https, fetch (undici), TLS and pg use net.Socket for outgoing TCP.
import { lookup as dnsLookup } from 'node:dns';
import { Socket } from 'node:net';
import { isAllowedLanHost, isLocalIPv4, parseAllowedLanHosts } from './local-policy.mjs';

export function lookupPrivateHost(host, { lookup = dnsLookup } = {}) {
  if (isLocalIPv4(host)) return Promise.resolve(host);
  return new Promise((resolve, reject) => {
    lookup(host, { all: true }, (err, addresses) => {
      if (err) {
        reject(new Error(`Kladis 3D: не удалось разрешить локальный хост ${host}: ${err.message}`));
        return;
      }
      const list = Array.isArray(addresses) ? addresses : [];
      if (!list.length || !list.every(entry => entry?.family === 4 && isLocalIPv4(entry.address))) {
        reject(new Error(`Kladis 3D: разрешены только локальные IPv4-соединения (хост ${host} вернул нечастный адрес).`));
        return;
      }
      resolve(list[0].address);
    });
  });
}

function createPrivateLookup(baseLookup) {
  return function privateLookup(hostname, opts, cb) {
    let options = opts;
    let callback = cb;
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    if (isLocalIPv4(hostname)) {
      if (options?.all) return callback(null, [{ address: hostname, family: 4 }]);
      return callback(null, hostname, 4);
    }
    const wantAll = Boolean(options?.all);
    const lookupFn = baseLookup || dnsLookup;
    lookupFn(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err);
      const list = Array.isArray(addresses) ? addresses : [];
      if (!list.length || !list.every(entry => entry?.family === 4 && isLocalIPv4(entry.address))) {
        return callback(new Error(`Kladis 3D: разрешены только локальные IPv4-соединения (DNS вернул нечастный IP для ${hostname}).`));
      }
      if (wantAll) return callback(null, list);
      return callback(null, list[0].address, 4);
    });
  };
}

export function installLocalSockets({ allowedHosts, lookup = dnsLookup } = {}) {
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    // net.connect and TLS also pass Node's already-normalized argument array.
    const isNormalized = Array.isArray(args[0]);
    const rawArgs = isNormalized ? args[0] : args;
    const [first, second, third] = rawArgs;
    const isOpts = typeof first === 'object' && first !== null;
    const host = isOpts ? first.host : second;
    if (first?.path || (typeof first === 'string' && !/^\d+$/.test(first))) {
      throw new Error('Kladis 3D: разрешены только локальные IPv4-соединения.');
    }
    if (isLocalIPv4(host)) {
      return Reflect.apply(connect, this, args);
    }
    const allowed = allowedHosts ?? parseAllowedLanHosts();
    if (isAllowedLanHost(host, allowed)) {
      const wrappedLookup = createPrivateLookup((isOpts ? first.lookup : undefined) || lookup);
      if (isOpts) {
        const nextOpts = { ...first, lookup: wrappedLookup };
        const nextRaw = [nextOpts, ...rawArgs.slice(1)];
        return Reflect.apply(connect, this, isNormalized ? [nextRaw] : nextRaw);
      }
      const nextOpts = { port: Number(first), host: second, lookup: wrappedLookup };
      const cb = typeof third === 'function' ? third : undefined;
      return Reflect.apply(connect, this, cb ? [nextOpts, cb] : [nextOpts]);
    }
    throw new Error('Kladis 3D: разрешены только локальные IPv4-соединения.');
  };
}
