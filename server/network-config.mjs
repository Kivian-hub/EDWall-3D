import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { networkInterfaces } from 'node:os';
import { isLocalIPv4 } from './local-policy.mjs';

const NON_LAN_IFACE_RE = /(vethernet|wsl|hyper-v|virtualbox|vmware|amnezia|wireguard|openvpn|zerotier|tailscale|wintun)/i;

export function isPrivateLanIpv4(ip) {
  return isLocalIPv4(ip) && !ip.startsWith('127.');
}

export function detectNetworkInterfaces() {
  const ifaces = networkInterfaces();
  let wifiIp = null;
  let ethernetIp = null;


  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    const lower = name.toLowerCase();
    const isNonLan = NON_LAN_IFACE_RE.test(lower);
    for (const addr of entries) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (isNonLan) continue;
      if (isPrivateLanIpv4(addr.address)) {
        if (lower.includes('wi-fi') || lower.includes('wifi') || lower.includes('wlan') || lower.includes('wireless')) {
          wifiIp ??= addr.address;
        } else {
          ethernetIp ??= addr.address;
        }
      }
    }
  }
  return { lanHost: wifiIp || ethernetIp || undefined };
}

export async function loadNetworkConfig(configPath) {
  let saved = {};
  try {
    saved = JSON.parse(await readFile(configPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Не удалось прочитать настройки сети:', error.message);
  }
  const autoDetectLan = saved.autoDetectLan === true;
  if (!autoDetectLan) {
    return { lanHost: undefined, autoDetectLan: false };
  }
  const detected = detectNetworkInterfaces();
  const lanHost = detected.lanHost || saved.lanHost;
  return { lanHost: isPrivateLanIpv4(lanHost) ? lanHost : undefined, autoDetectLan: true };
}

export async function saveNetworkConfig(configPath, data) {
  const autoDetectLan = data?.autoDetectLan === true;
  const payload = {
    ...(autoDetectLan && isPrivateLanIpv4(data?.lanHost) ? { lanHost: data.lanHost } : {}),
    autoDetectLan
  };
  await mkdir(dirname(configPath), { recursive: true });
  await writeFile(configPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return payload;
}
