import React, { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  GraduationCap,
  ShieldCheck,
  Clock,
  AlertCircle,
  Calendar,
  ArrowRight,
  Monitor,
  Loader2,
} from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import { applyServerEpoch, formatTimeOnly } from '../utils/timeSync';
import StatusBadge from '../components/StatusBadge';

export default function StudentLoginPage() {
  const {
    institution,
    activeBatch,
    publicLoading,
    refreshPublicStatus,
    setStudent,
    setStudentBatch,
  } = useApp();
  const navigate = useNavigate();

  const [regNumber, setRegNumber] = useState('');
  const [accessPin, setAccessPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = `Student Sign In — ${institution?.college_name || 'Lab Exam Portal'}`;
    refreshPublicStatus();
  }, [institution?.college_name, refreshPublicStatus]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const trimmed = regNumber.trim();
    if (!trimmed) {
      setError('Please enter your Registration Number.');
      return;
    }
    if (activeBatch?.requires_pin && !accessPin.trim()) {
      setError('Please enter the Examination Access PIN announced by the Examiner.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        regNumber: trimmed,
        password: trimmed,
      };
      if (activeBatch?.requires_pin) {
        payload.accessPin = accessPin.trim();
      }
      const res = await api.post('/student/login', payload);
      if (res.data?.epochMs) applyServerEpoch(res.data.epochMs);
      setStudent(res.data.student);
      setStudentBatch(res.data.batch);
      navigate('/exam');
    } catch (err) {
      setError(getApiError(err, 'Unable to sign in. Contact the Examiner.'));
    } finally {
      setSubmitting(false);
    }
  };

  const prefixHint = activeBatch?.reg_prefix || institution?.default_reg_prefix || '2609';

  return (
    <div className="min-h-screen flex flex-col bg-canvas">
      {/* Formal Institutional Top Banner */}
      <header className="bg-navy text-white border-b border-navy-dark shadow-sm">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-white/10 border border-white/15">
              <GraduationCap className="h-6 w-6 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight leading-tight truncate">
                {institution?.college_name}
              </h1>
              <p className="text-xs sm:text-sm text-blue-200 leading-tight truncate">
                {institution?.department_name}
              </p>
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-2 rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-blue-100">
            <Monitor className="h-3.5 w-3.5" />
            Computer Lab Examination Portal
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-xl space-y-5">
          {publicLoading ? (
            <div className="card p-10 text-center text-slate-500">
              <Loader2 className="mx-auto h-6 w-6 animate-spin text-academic mb-2" />
              <p className="text-sm">Checking active examination schedule...</p>
            </div>
          ) : !activeBatch ? (
            <div className="card overflow-hidden">
              <div className="h-1.5 bg-slate-400" />
              <div className="p-8 sm:p-10 text-center">
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 border border-slate-200">
                  <Calendar className="h-7 w-7 text-slate-500" />
                </div>
                <h2 className="text-xl font-bold text-navy">
                  No Active Examination Session
                </h2>
                <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
                  There is currently no active or upcoming examination batch scheduled for today.
                  Please wait for the Examiner to open your lab batch, then refresh this page.
                </p>
                <button
                  type="button"
                  onClick={() => refreshPublicStatus()}
                  className="btn-secondary mt-6"
                >
                  Check Again
                </button>
              </div>
            </div>
          ) : (
            <div className="card overflow-hidden">
              <div className="h-1.5 bg-navy" />

              {/* Active Batch Metadata Strip */}
              <div className="border-b border-borderSubtle bg-slate-50 px-6 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-academic">
                    {activeBatch.batch_name}
                    {activeBatch.subject_code ? ` · ${activeBatch.subject_code}` : ''}
                  </span>
                  <StatusBadge
                    status={activeBatch.effective_status}
                    label={
                      activeBatch.effective_status === 'active'
                        ? 'Session Active'
                        : activeBatch.effective_status === 'paused'
                          ? 'Session Paused'
                          : 'Opening Soon'
                    }
                  />
                </div>
                <h2 className="mt-1 text-lg font-bold text-navy leading-snug">
                  {activeBatch.exam_title}
                </h2>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-slate-400" />
                    {activeBatch.exam_date}
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <Clock className="h-3.5 w-3.5 text-slate-400" />
                    {formatTimeOnly(activeBatch.start_time)} – {formatTimeOnly(activeBatch.end_time)}
                  </span>
                  {activeBatch.require_roster && (
                    <span className="inline-flex items-center gap-1 text-emeraldOk font-medium">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Authorized Roster Verified
                    </span>
                  )}
                </div>
              </div>

              {/* Student Login Form */}
              <form onSubmit={handleSubmit} className="p-6 sm:p-7 space-y-5">
                <div>
                  <h3 className="text-base font-bold text-navy">Candidate Verification</h3>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Enter your official university Registration Number starting with{' '}
                    <span className="font-mono font-semibold text-navy">{prefixHint}</span>.
                    Your Registration Number serves as both your username and password.
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-crimsonErr"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span className="leading-snug">{error}</span>
                  </div>
                )}

                <div>
                  <label htmlFor="regNumberInput" className="form-label">
                    Registration Number
                  </label>
                  <input
                    id="regNumberInput"
                    type="text"
                    value={regNumber}
                    onChange={(e) => setRegNumber(e.target.value)}
                    placeholder={`e.g. ${prefixHint}001`}
                    autoComplete="off"
                    autoFocus
                    className="form-input font-mono text-base tracking-wide uppercase py-2.5"
                    disabled={submitting}
                  />
                </div>

                {activeBatch?.requires_pin && (
                  <div>
                    <label htmlFor="accessPinInput" className="form-label">
                      Examination Access PIN
                    </label>
                    <input
                      id="accessPinInput"
                      type="password"
                      value={accessPin}
                      onChange={(e) => setAccessPin(e.target.value)}
                      placeholder="Enter batch PIN from Examiner"
                      autoComplete="off"
                      className="form-input font-mono text-base tracking-widest py-2.5"
                      disabled={submitting}
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-primary w-full py-2.5 text-sm"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Verifying Terminal...
                    </>
                  ) : (
                    <>
                      Enter Examination Terminal
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>

                <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 space-y-1">
                  <div className="font-semibold text-navy">Terminal Security Notice</div>
                  <p>
                    Each Registration Number is locked to a single lab PC IP address for this batch.
                    If your workstation restarts or needs replacement, notify the Examiner to unlock your session.
                  </p>
                </div>
              </form>
            </div>
          )}

          {/* Footer link to Examiner Portal */}
          <div className="flex items-center justify-between text-xs text-slate-500 px-1">
            <span>Offline LAN Mode · Server-Synced Time</span>
            <Link
              to="/admin/login"
              className="font-medium text-academic hover:text-navy underline underline-offset-2"
            >
              Examiner / Admin Portal
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
