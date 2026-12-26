import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { formatCountdown, getServerNowMs } from '../utils/timeSync';

export default function CountdownTimer({
  targetIso,
  label = 'Time Remaining',
  onExpire,
  variant = 'header', // 'header' | 'lobby'
  paused = false,
}) {
  const [remainingMs, setRemainingMs] = useState(() => {
    if (!targetIso) return 0;
    return Math.max(0, Date.parse(targetIso) - getServerNowMs());
  });

  useEffect(() => {
    if (!targetIso) return;
    let expiredFired = false;

    const tick = () => {
      const rem = Date.parse(targetIso) - getServerNowMs();
      const clamped = Math.max(0, rem);
      setRemainingMs(clamped);
      if (clamped === 0 && !expiredFired && onExpire) {
        expiredFired = true;
        onExpire();
      }
    };

    tick();
    if (paused) return;
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [targetIso, onExpire, paused]);

  const mins = remainingMs / 60000;
  let colorClass;
  if (paused) {
    colorClass = 'bg-amber-600/20 text-amber-100 border-amber-400/50';
  } else if (remainingMs === 0 || mins <= 2) {
    colorClass = 'bg-crimsonErr text-white border-red-400/60';
  } else if (mins <= 10) {
    colorClass = 'bg-amberWarn text-white border-amber-300/60';
  } else {
    colorClass = 'bg-academic text-white border-white/20';
  }

  if (variant === 'lobby') {
    return (
      <div className="inline-flex flex-col items-center rounded-lg border border-borderSubtle bg-slate-50 px-8 py-5">
        <span className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-1.5">
          {label}
        </span>
        <span className="font-mono text-4xl sm:text-5xl font-bold tracking-wider text-navy tabular-nums">
          {formatCountdown(remainingMs)}
        </span>
        <span className="mt-2 text-xs text-slate-500">
          Synchronized with lab server clock
        </span>
      </div>
    );
  }

  return (
    <div
      className={`flex items-center gap-2 rounded-md border px-3 py-1.5 ${colorClass}`}
      title="Server-synchronized examination timer"
    >
      <Clock className="h-4 w-4 shrink-0 opacity-90" />
      <div className="flex flex-col leading-none">
        <span className="text-[10px] font-medium uppercase tracking-wider opacity-85">
          {paused ? 'Paused' : label}
        </span>
        <span className="font-mono text-base font-bold tracking-wider tabular-nums">
          {formatCountdown(remainingMs)}
        </span>
      </div>
    </div>
  );
}
