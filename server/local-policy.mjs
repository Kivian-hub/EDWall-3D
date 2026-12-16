import './env-compat.mjs';
// Shared by Node, the web client and the standalone HTML.
// Numeric private IPv4 is the default; hostnames require explicit opt-in via KLADIS_ALLOWED_LAN_HOSTS.
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export function parseAllowedLanHosts(raw = typeof process !== 'undefined' ? process.env?.KLADIS_ALLOWED_LAN_HOSTS : '') {
  const allowed = new Set();
  if (raw == null || raw === '') return allowed;
  if (typeof raw !== 'string') throw new Error('KLADIS_ALLOWED_LAN_HOSTS must be a comma- or space-separated hostname list.');
  for (const token of raw.split(/[\s,]+/)) {
    const entry = token.trim().toLowerCase();
    if (!entry) continue;
    if (/^\d+(?:\.\d+)*$/.test(entry) || !HOSTNAME_RE.test(entry) || entry.length > 253) {
      throw new Error(`Недопустимое имя хоста в KLADIS_ALLOWED_LAN_HOSTS: ${token}`);
    }
    allowed.add(entry);
  }
  return allowed;
}

export function isAllowedLanHost(host, allowed) {
  return typeof host === 'string' && Boolean(allowed) && allowed.size > 0 && allowed.has(host.toLowerCase());
}

export function isLocalIPv4(host) {
  if (typeof host !== 'string' || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(host)) return false;
  const parts = host.split('.').map(Number);
  if (parts.some(n => n > 255)) return false;
  const [a, b] = parts;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function isLocalHttpUrl(value, { allowedHosts = parseAllowedLanHosts() } = {}) {
  if (typeof value !== 'string' || /[\\\x00-\x20]/.test(value)) return false;
  const ipv4Match = /^https?:\/\/([\d.]+)(?::\d+)?(?:[/?#]|$)/i.exec(value);
  if (ipv4Match) {
    if (!isLocalIPv4(ipv4Match[1])) return false;
    try { return new URL(value).hostname === ipv4Match[1]; } catch { return false; }
  }
  if (!allowedHosts || allowedHosts.size === 0) return false;
  const hostMatch = /^https?:\/\/([a-z0-9.-]+)(?::\d+)?(?:[/?#]|$)/i.exec(value);
  if (!hostMatch) return false;
  const candidate = hostMatch[1].toLowerCase();
  if (!isAllowedLanHost(candidate, allowedHosts)) return false;
  try { return new URL(value).hostname === candidate; } catch { return false; }
}

export function localOrigin(value, { allowedHosts = parseAllowedLanHosts() } = {}) {
  if (isLocalHttpUrl(value, { allowedHosts }) && /^https?:\/\/[^/?#]+\/?$/i.test(value)) return new URL(value).origin;
  throw new Error('Укажите локальный IPv4-адрес HTTP(S) (или разрешённый KLADIS_ALLOWED_LAN_HOSTS) без пути, пароля и параметров.');
}

export function isPortalPath(path) {
  return typeof path === 'string' && /^\/(?!\/)/.test(path) && !/[\\\x00-\x1f]/.test(path);
}

export function localFilePath(path) {
  if (typeof path !== 'string' || /^[\\/]{2}/.test(path.trim()) || /^[a-z][\w+.-]+:\/\//i.test(path.trim())) {
    throw new Error('Укажите локальный путь без URL и сетевого имени.');
  }
  return path;
}

export function portalCsp({ portable = false, embedded = false } = {}) {
  const server = portable ? '' : " 'self'";
  return [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'",
    "script-src" + server + (portable || embedded ? " 'unsafe-inline'" : '') + " 'wasm-unsafe-eval' blob: data:",
    "style-src" + server + " 'unsafe-inline'", "worker-src" + server + " blob: data:",
    "connect-src" + server + " blob: data:", "img-src" + server + " blob: data:",
    "font-src" + server + " data:", "media-src" + server + " blob: data:",
    ...(portable ? [] : ["manifest-src 'self'", "frame-src 'self'"])
  ].join('; ');
}
