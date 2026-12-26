const os = require('os');

/**
 * Normalize IPv4/IPv6 addresses (strips IPv6-mapped IPv4 ::ffff: prefix and maps ::1 to 127.0.0.1).
 */
function normalizeIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return 'unknown';
  let ip = rawIp.trim();
  if (ip === '::1') return '127.0.0.1';
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  return ip || 'unknown';
}

function isLoopbackIp(ip) {
  return ip === '127.0.0.1' || ip === '::1' || ip.startsWith('127.');
}

function getClientIp(req) {
  return normalizeIp(req.ip || req.socket?.remoteAddress || 'unknown');
}

/**
 * Parse the client IP for Socket.IO handshakes consistently with Express `trust proxy: loopback`.
 * Only trusts proxy headers when the direct TCP peer is loopback.
 * Walks X-Forwarded-For from RIGHT to LEFT so clients cannot spoof leftmost entries.
 */
function getSocketIp(socket) {
  const peerIp = normalizeIp(socket.handshake?.address || '');
  if (!isLoopbackIp(peerIp)) {
    return peerIp;
  }

  const xRealIp = socket.handshake?.headers?.['x-real-ip'];
  if (typeof xRealIp === 'string' && xRealIp.trim()) {
    const first = normalizeIp(xRealIp.split(',')[0]);
    if (first && first !== 'unknown') return first;
  }

  const xff = socket.handshake?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const hops = xff.split(',').map((h) => normalizeIp(h)).filter((h) => h && h !== 'unknown');
    for (let i = hops.length - 1; i >= 0; i -= 1) {
      if (!isLoopbackIp(hops[i])) {
        return hops[i];
      }
    }
    if (hops.length > 0) return hops[0];
  }

  return peerIp;
}

/**
 * Check whether an Origin header is allowed for same-origin or explicitly configured hosts.
 * Requests with no Origin header (same-origin navigation, non-browser API clients) are permitted.
 */
function isOriginAllowed(origin, hostHeader, allowedOrigins = []) {
  if (!origin) return true;
  if (typeof origin !== 'string') return false;
  const cleanOrigin = origin.trim().replace(/\/+$/, '').toLowerCase();
  if (allowedOrigins.includes(cleanOrigin)) return true;

  if (!hostHeader || typeof hostHeader !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(cleanOrigin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  return parsed.host.toLowerCase() === hostHeader.trim().toLowerCase();
}

function getLanAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        addresses.push({ interface: name, address: info.address });
      }
    }
  }
  return addresses;
}

module.exports = {
  normalizeIp,
  isLoopbackIp,
  getClientIp,
  getSocketIp,
  isOriginAllowed,
  getLanAddresses,
};
