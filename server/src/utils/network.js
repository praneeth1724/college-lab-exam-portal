const os = require('os');

/**
 * Normalize IPv4/IPv6 addresses (strips IPv6-mapped IPv4 ::ffff: prefix and maps ::1 to 127.0.0.1).
 */
function normalizeIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return 'unknown';
  let ip = rawIp.trim();
  // If comma-separated list slipped through, take the first entry
  if (ip.includes(',')) {
    ip = ip.split(',')[0].trim();
  }
  if (ip === '::1') return '127.0.0.1';
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  // Strip IPv6 zone ID if present (e.g., fe80::1%eth0)
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  return ip || 'unknown';
}

function getClientIp(req) {
  return normalizeIp(req.ip || req.socket?.remoteAddress || 'unknown');
}

function getSocketIp(socket) {
  const trustProxy = socket.handshake?.address;
  const xRealIp = socket.handshake?.headers?.['x-real-ip'];
  const xff = socket.handshake?.headers?.['x-forwarded-for'];
  const rawAddr = normalizeIp(trustProxy || '');
  // Only trust proxy headers if the socket comes from loopback (Nginx on same machine)
  if ((rawAddr === '127.0.0.1' || rawAddr === 'unknown') && (xRealIp || xff)) {
    return normalizeIp(xRealIp || xff);
  }
  return rawAddr;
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
  getClientIp,
  getSocketIp,
  getLanAddresses,
};
