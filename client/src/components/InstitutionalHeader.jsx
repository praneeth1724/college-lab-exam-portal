import React from 'react';
import { GraduationCap, LogOut, UserCheck } from 'lucide-react';
import CountdownTimer from './CountdownTimer';

export default function InstitutionalHeader({
  institution,
  batch,
  student,
  onLogout,
  onTimerExpire,
  countdownTargetIso,
  countdownLabel = 'Time Remaining',
  isPaused = false,
}) {
  return (
    <header className="sticky top-0 z-30 bg-navy text-white border-b border-white/10 shadow-sm">
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Left: Institutional identity */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-white/10 border border-white/15">
            <GraduationCap className="h-5 w-5 text-white" />
          </div>
          <div className="min-w-0">
            <div className="text-sm sm:text-base font-bold leading-tight tracking-tight truncate">
              {institution?.college_name || 'Institute of Engineering & Technology'}
            </div>
            <div className="text-xs text-slate-300 leading-tight truncate">
              {institution?.department_name || 'Department of Computer Science & Engineering'}
            </div>
          </div>
        </div>

        {/* Center: Active Batch & Exam Info */}
        {batch && (
          <div className="hidden lg:flex flex-col items-center text-center px-3 border-x border-white/15 max-w-md">
            <div className="text-xs font-semibold text-blue-200 uppercase tracking-wider truncate max-w-full">
              {batch.batch_name}
              {batch.subject_code ? ` · ${batch.subject_code}` : ''}
            </div>
            <div className="text-sm font-semibold text-white truncate max-w-full">
              {batch.exam_title}
            </div>
          </div>
        )}

        {/* Right: Synced Countdown + Student Identity + Logout */}
        <div className="flex items-center gap-2.5 sm:gap-3 ml-auto">
          {countdownTargetIso && (
            <CountdownTimer
              targetIso={countdownTargetIso}
              label={countdownLabel}
              paused={isPaused}
              onExpire={onTimerExpire}
            />
          )}

          {student && (
            <div className="hidden sm:flex items-center gap-2 rounded-md border border-white/15 bg-white/10 px-3 py-1.5">
              <UserCheck className="h-4 w-4 text-emerald-300 shrink-0" />
              <div className="leading-tight">
                <div className="text-xs font-bold text-white max-w-[170px] truncate">
                  {student.full_name || 'Verified Candidate'}
                </div>
                <div className="text-[11px] font-mono text-blue-100">
                  {student.reg_number}
                  {student.roll_no ? ` · Roll: ${student.roll_no}` : ''}
                </div>
              </div>
            </div>
          )}

          {onLogout && (
            <button
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/20 bg-white/5 px-3 py-2 text-xs font-semibold text-white hover:bg-white/15 transition-colors"
              title="Sign Out"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Logout</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact mobile/tablet batch strip */}
      {batch && (
        <div className="lg:hidden border-t border-white/10 bg-navy-dark px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-blue-100 truncate">
            {batch.batch_name}: {batch.exam_title}
            {batch.subject_code ? ` (${batch.subject_code})` : ''}
          </span>
          {student && (
            <span className="sm:hidden font-mono text-slate-200">
              {student.reg_number}
              {student.roll_no ? ` | ${student.roll_no}` : ''}
            </span>
          )}
        </div>
      )}
    </header>
  );
}
