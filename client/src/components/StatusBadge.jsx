import React from 'react';

const STATUS_MAP = {
  submitted: 'bg-emerald-50 text-emeraldOk border-emerald-200',
  'in progress': 'bg-blue-50 text-academic border-blue-200',
  waiting: 'bg-amber-50 text-amberWarn border-amber-200',
  absent: 'bg-slate-100 text-slate-600 border-slate-300',
  active: 'bg-emerald-50 text-emeraldOk border-emerald-200',
  scheduled: 'bg-blue-50 text-academic border-blue-200',
  paused: 'bg-amber-50 text-amberWarn border-amber-200',
  ended: 'bg-slate-100 text-slate-700 border-slate-300',
  online: 'bg-emerald-50 text-emeraldOk border-emerald-200',
  offline: 'bg-slate-100 text-slate-500 border-slate-200',
  locked: 'bg-red-50 text-crimsonErr border-red-200',
  inactive: 'bg-slate-100 text-slate-600 border-slate-300',
};

export default function StatusBadge({ status, label, className = '' }) {
  const key = String(status || '').trim().toLowerCase();
  const display = label || String(status || 'Unknown');
  const style = STATUS_MAP[key] || 'bg-slate-100 text-slate-700 border-slate-200';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${style} ${className}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          key === 'submitted' || key === 'active' || key === 'online'
            ? 'bg-emeraldOk'
            : key === 'in progress' || key === 'scheduled'
              ? 'bg-academic'
              : key === 'waiting' || key === 'paused'
                ? 'bg-amberWarn'
                : key === 'locked'
                  ? 'bg-crimsonErr'
                  : 'bg-slate-400'
        }`}
      />
      {display}
    </span>
  );
}
