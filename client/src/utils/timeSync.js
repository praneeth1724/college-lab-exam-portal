import { api } from '../api/client';

let serverOffsetMs = 0;
let lastSyncAt = 0;

/**
 * Compute round-trip midpoint clock offset against authoritative /api/time.
 */
export async function syncServerClock() {
  try {
    const t0 = Date.now();
    const res = await api.get('/time');
    const t1 = Date.now();
    const serverEpoch = Number(res.data?.epochMs);
    if (!Number.isNaN(serverEpoch)) {
      const midpoint = (t0 + t1) / 2;
      serverOffsetMs = serverEpoch - midpoint;
      lastSyncAt = t1;
    }
    return serverOffsetMs;
  } catch {
    return serverOffsetMs;
  }
}

export function applyServerEpoch(epochMs) {
  const num = Number(epochMs);
  if (!Number.isNaN(num)) {
    serverOffsetMs = num - Date.now();
    lastSyncAt = Date.now();
  }
}

export function getServerNowMs() {
  return Date.now() + serverOffsetMs;
}

export function getLastSyncAt() {
  return lastSyncAt;
}

export function formatCountdown(remainingMs) {
  const clamped = Math.max(0, Math.floor(remainingMs / 1000));
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  return [hours, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
}

export function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  if (num < 1024 * 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(2)} MB`;
  return `${(num / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatTimeOnly(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function toLocalDateTimeInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function getTodayDateString() {
  const d = new Date(getServerNowMs());
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
