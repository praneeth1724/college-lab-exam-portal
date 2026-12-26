import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  Users,
  UserCheck,
  Wifi,
  CheckCircle2,
  Clock,
  FileQuestion,
  Search,
  Eye,
  Download,
  Unlock,
  RefreshCw,
  Plus,
  Pause,
  Play,
  StopCircle,
  Loader2,
  CalendarClock,
} from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import StatusBadge from '../components/StatusBadge';
import SubmissionInspectorModal from '../components/SubmissionInspectorModal';
import ConfirmDialog from '../components/ConfirmDialog';
import { api, getApiError, triggerFileDownload } from '../api/client';
import { useToast } from '../context/ToastContext';
import { formatBytes, formatTimeOnly, applyServerEpoch } from '../utils/timeSync';

const STATUS_FILTERS = ['All', 'Submitted', 'In Progress', 'Waiting', 'Absent'];

export default function AdminMonitorPage() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialBatchId = searchParams.get('batchId') ? Number(searchParams.get('batchId')) : null;

  const [batches, setBatches] = useState([]);
  const [selectedBatchId, setSelectedBatchId] = useState(initialBatchId);
  const [monitorData, setMonitorData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [socketConnected, setSocketConnected] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  const [inspectTarget, setInspectTarget] = useState(null);
  const [unlockTarget, setUnlockTarget] = useState(null);
  const [unlocking, setUnlocking] = useState(false);
  const [forceEndOpen, setForceEndOpen] = useState(false);
  const [reopenExtendOpen, setReopenExtendOpen] = useState(false);
  const [batchActionBusy, setBatchActionBusy] = useState(false);

  const debounceRef = useRef(null);

  const loadBatches = useCallback(async () => {
    try {
      const res = await api.get('/admin/batches');
      const list = res.data?.batches || [];
      setBatches(list);
      if (res.data?.epochMs) applyServerEpoch(res.data.epochMs);

      setSelectedBatchId((prev) => {
        if (prev && list.some((b) => b.id === prev)) return prev;
        const active = list.find((b) => b.effective_status === 'active');
        const paused = list.find((b) => b.effective_status === 'paused');
        const waiting = list.find((b) => b.effective_status === 'waiting');
        return active?.id || paused?.id || waiting?.id || list[0]?.id || null;
      });
    } catch (err) {
      toast.error(getApiError(err, 'Failed to load batches.'));
    }
  }, [toast]);

  const loadMonitor = useCallback(
    async (batchId) => {
      if (!batchId) {
        setMonitorData(null);
        setLoading(false);
        return;
      }
      try {
        const res = await api.get(`/admin/batches/${batchId}/monitor`);
        setMonitorData(res.data);
        if (res.data?.epochMs) applyServerEpoch(res.data.epochMs);
      } catch (err) {
        toast.error(getApiError(err, 'Failed to load live monitor data.'));
      } finally {
        setLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    loadBatches();
  }, [loadBatches]);

  useEffect(() => {
    if (selectedBatchId) {
      setLoading(true);
      loadMonitor(selectedBatchId);
      setSearchParams({ batchId: String(selectedBatchId) }, { replace: true });
    } else {
      setLoading(false);
    }
  }, [selectedBatchId, loadMonitor, setSearchParams]);

  // Socket.IO live updates + 10s fallback polling
  useEffect(() => {
    const socket = io({
      withCredentials: true,
      transports: ['websocket', 'polling'],
      auth: { role: 'admin' },
    });

    socket.on('connect', () => setSocketConnected(true));
    socket.on('disconnect', () => setSocketConnected(false));

    socket.on('monitor:update', (evt) => {
      if (!evt || Number(evt.batchId) !== Number(selectedBatchId)) return;
      clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        loadMonitor(selectedBatchId);
      }, 200);
    });

    socket.on('batch:updated', (updated) => {
      loadBatches();
      if (updated && Number(updated.id) === Number(selectedBatchId)) {
        loadMonitor(selectedBatchId);
      }
    });

    const pollId = setInterval(() => {
      if (selectedBatchId) loadMonitor(selectedBatchId);
    }, 10000);

    return () => {
      clearTimeout(debounceRef.current);
      clearInterval(pollId);
      socket.disconnect();
    };
  }, [selectedBatchId, loadMonitor, loadBatches]);

  const handleBatchAction = async (action, payload = {}) => {
    if (!selectedBatchId) return;
    setBatchActionBusy(true);
    try {
      if (action === 'extend') {
        await api.post(`/admin/batches/${selectedBatchId}/extend`, {
          minutes: 10,
          reopen: Boolean(payload.reopen),
        });
        toast.success('Extended batch end time by +10 minutes.');
        setReopenExtendOpen(false);
      } else {
        await api.post(`/admin/batches/${selectedBatchId}/status`, payload);
        toast.success(`Batch status updated to "${payload.status}".`);
        setForceEndOpen(false);
      }
      await Promise.all([loadBatches(), loadMonitor(selectedBatchId)]);
    } catch (err) {
      if (err?.response?.status === 409 && err?.response?.data?.code === 'BATCH_ENDED_REOPEN_REQUIRED') {
        setReopenExtendOpen(true);
      } else {
        toast.error(getApiError(err, 'Batch control action failed.'));
      }
    } finally {
      setBatchActionBusy(false);
    }
  };

  const handleUnlockConfirmed = async () => {
    if (!unlockTarget?.session_id) return;
    setUnlocking(true);
    try {
      await api.post(`/admin/sessions/${unlockTarget.session_id}/unlock`);
      toast.success(`Unlocked terminal IP binding for ${unlockTarget.reg_number}.`);
      setUnlockTarget(null);
      await loadMonitor(selectedBatchId);
    } catch (err) {
      toast.error(getApiError(err, 'Failed to unlock terminal session.'));
    } finally {
      setUnlocking(false);
    }
  };

  const filteredRows = useMemo(() => {
    const rows = monitorData?.rows || [];
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        String(r.reg_number || '').toLowerCase().includes(q) ||
        String(r.full_name || '').toLowerCase().includes(q) ||
        String(r.roll_no || '').toLowerCase().includes(q) ||
        String(r.bound_ip || '').toLowerCase().includes(q)
      );
    });
  }, [monitorData?.rows, search, statusFilter]);

  const batch = monitorData?.batch;
  const kpis = monitorData?.kpis || {
    total_roster_expected: 0,
    logged_in: 0,
    online_now: 0,
    submitted: 0,
    pending_absent: 0,
    total_questions: 0,
  };

  const kpiCards = [
    {
      label: batch?.require_roster ? 'Roster' : 'Expected',
      value: kpis.total_roster_expected,
      icon: Users,
      accent: 'text-navy',
      bg: 'bg-slate-100',
    },
    {
      label: 'Logged In',
      value: kpis.logged_in,
      icon: UserCheck,
      accent: 'text-academic',
      bg: 'bg-blue-50',
    },
    {
      label: 'Online Now',
      value: kpis.online_now,
      icon: Wifi,
      accent: 'text-emeraldOk',
      bg: 'bg-emerald-50',
    },
    {
      label: 'Submitted',
      value: kpis.submitted,
      icon: CheckCircle2,
      accent: 'text-emeraldOk',
      bg: 'bg-emerald-50',
    },
    {
      label: 'Pending',
      value: kpis.pending_absent,
      icon: Clock,
      accent: 'text-amberWarn',
      bg: 'bg-amber-50',
    },
    {
      label: 'Questions',
      value: kpis.total_questions,
      icon: FileQuestion,
      accent: 'text-navy',
      bg: 'bg-slate-100',
    },
  ];

  const batchSwitcher = batches.length > 0 && (
    <select
      value={selectedBatchId || ''}
      onChange={(e) => setSelectedBatchId(Number(e.target.value))}
      className="form-input !py-1.5 !text-xs font-semibold w-auto max-w-[260px]"
      aria-label="Select examination batch"
    >
      {batches.map((b) => (
        <option key={b.id} value={b.id}>
          {b.exam_date} · {b.batch_name} ({b.effective_status.toUpperCase()})
        </option>
      ))}
    </select>
  );

  return (
    <AdminLayout
      title="Live Student Monitor"
      subtitle={
        batch
          ? `${batch.batch_name} — ${batch.exam_title}${
              batch.subject_code ? ` (${batch.subject_code})` : ''
            }`
          : 'Select or schedule an examination batch to begin monitoring'
      }
      batchSwitcher={batchSwitcher}
      socketConnected={socketConnected}
      actions={
        selectedBatchId && (
          <button
            type="button"
            onClick={() => loadMonitor(selectedBatchId)}
            className="btn-secondary !py-1.5 !px-3 !text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        )
      }
    >
      {batches.length === 0 ? (
        <div className="card p-12 text-center space-y-3">
          <CalendarClock className="mx-auto h-12 w-12 text-slate-300" />
          <h2 className="text-lg font-bold text-navy">No Examination Batches Scheduled</h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Create your first laboratory batch in the Batch Scheduler to start monitoring student logins and submissions.
          </p>
          <Link to="/admin/batches" className="btn-primary inline-flex">
            <Plus className="h-4 w-4" /> Schedule a Batch
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Quick KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3.5">
            {kpiCards.map(({ label, value, icon: Icon, accent, bg }) => (
              <div key={label} className="card px-4 py-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 truncate">
                    {label}
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold text-navy tabular-nums">
                    {value}
                  </div>
                </div>
                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${bg}`}>
                  <Icon className={`h-4 w-4 ${accent}`} />
                </div>
              </div>
            ))}
          </div>

          {/* Active Batch Control Bar */}
          {batch && (
            <div className="card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                <StatusBadge status={batch.effective_status} />
                <span className="font-mono">
                  {batch.exam_date} · {formatTimeOnly(batch.start_time)} – {formatTimeOnly(batch.end_time)}
                </span>
                <span>
                  Tag: <strong className="font-mono text-navy">{batch.question_tag}</strong>
                </span>
                <span>
                  Roster:{' '}
                  <strong className="text-navy">
                    {batch.require_roster ? 'Strict Mode' : 'Open Prefix'}
                  </strong>
                </span>
                <span>
                  Prefix: <strong className="font-mono text-navy">{batch.reg_prefix}</strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {batch.effective_status !== 'active' && (
                  <button
                    type="button"
                    onClick={() => handleBatchAction('status', { status: 'active' })}
                    className="btn-success !py-1.5 !px-3 !text-xs"
                  >
                    <Play className="h-3.5 w-3.5" /> Start / Resume
                  </button>
                )}
                {batch.effective_status === 'active' && (
                  <button
                    type="button"
                    onClick={() => handleBatchAction('status', { status: 'paused' })}
                    className="btn-secondary !py-1.5 !px-3 !text-xs text-amberWarn border-amber-300 hover:bg-amber-50"
                  >
                    <Pause className="h-3.5 w-3.5" /> Pause
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleBatchAction('extend')}
                  className="btn-secondary !py-1.5 !px-3 !text-xs"
                >
                  <Plus className="h-3.5 w-3.5" /> +10 Min
                </button>
                {batch.effective_status !== 'ended' && (
                  <button
                    type="button"
                    onClick={() => setForceEndOpen(true)}
                    className="btn-danger !py-1.5 !px-3 !text-xs"
                  >
                    <StopCircle className="h-3.5 w-3.5" /> Force End
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => triggerFileDownload(`/api/admin/batches/${batch.id}/export-zip`)}
                  className="btn-primary !py-1.5 !px-3 !text-xs"
                >
                  <Download className="h-3.5 w-3.5" /> Export ZIP
                </button>
              </div>
            </div>
          )}

          {/* Filter & Search Toolbar */}
          <div className="card overflow-hidden">
            <div className="border-b border-borderSubtle bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {STATUS_FILTERS.map((st) => {
                  const active = statusFilter === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-navy text-white'
                          : 'bg-white text-slate-600 border border-borderSubtle hover:bg-slate-100'
                      }`}
                    >
                      {st}
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search Name, Reg No, Roll No, IP..."
                  className="form-input pl-9 !py-1.5 !text-xs"
                />
              </div>
            </div>

            {/* Live Student Table */}
            <div className="overflow-x-auto">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-14 text-sm text-slate-500">
                  <Loader2 className="h-5 w-5 animate-spin text-academic" /> Loading live student roster...
                </div>
              ) : filteredRows.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  No matching students found for the selected filter.
                </div>
              ) : (
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className="table-header-cell !px-2.5">Roll</th>
                      <th className="table-header-cell !px-2.5">Reg No</th>
                      <th className="table-header-cell !px-2.5">Student Name</th>
                      <th className="table-header-cell !px-2.5">PC IP</th>
                      <th className="table-header-cell !px-2.5">Question</th>
                      <th className="table-header-cell !px-2.5">Login</th>
                      <th className="table-header-cell !px-2.5">Status</th>
                      <th className="table-header-cell !px-2.5">Files</th>
                      <th className="table-header-cell !px-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRows.map((row) => (
                      <tr key={row.reg_number} className="hover:bg-slate-50/80 transition-colors">
                        <td className="table-cell !px-2.5 font-mono font-semibold text-navy whitespace-nowrap text-xs">
                          {row.roll_no || '—'}
                        </td>
                        <td className="table-cell !px-2.5 font-mono text-xs font-bold text-navy whitespace-nowrap">
                          {row.reg_number}
                        </td>
                        <td className="table-cell !px-2.5">
                          <div className="font-medium text-slate-900 text-xs sm:text-sm">
                            {row.full_name || <span className="text-slate-400 italic">Not in roster</span>}
                          </div>
                          {row.section && (
                            <div className="text-[11px] text-slate-500">Sec: {row.section}</div>
                          )}
                        </td>
                        <td className="table-cell !px-2.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {row.bound_ip ? (
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  row.is_online ? 'bg-emeraldOk' : 'bg-slate-300'
                                }`}
                                title={row.is_online ? 'Online' : 'Offline'}
                              />
                              {row.bound_ip}
                            </div>
                          ) : (
                            <span className="text-slate-400">
                              {row.session_id ? 'Unlocked' : '—'}
                            </span>
                          )}
                        </td>
                        <td className="table-cell !px-2.5 max-w-[165px]">
                          {row.assigned_question_id ? (
                            <div className="truncate text-xs" title={row.assigned_question_title}>
                              <span className="font-mono font-semibold text-academic">
                                #{row.assigned_question_id}
                              </span>{' '}
                              {row.assigned_question_title}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="table-cell !px-2.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {row.login_at ? formatTimeOnly(row.login_at) : '—'}
                        </td>
                        <td className="table-cell !px-2.5">
                          <StatusBadge status={row.status} />
                        </td>
                        <td className="table-cell !px-2.5 max-w-[140px]">
                          {row.file_count > 0 ? (
                            <div className="text-xs space-y-0.5">
                              <div className="font-semibold text-emeraldOk whitespace-nowrap">
                                {row.file_count} file{row.file_count > 1 ? 's' : ''} (
                                {formatBytes(row.total_size_bytes)})
                              </div>
                              <div
                                className="truncate text-[11px] text-slate-500"
                                title={row.submissions.map((f) => f.original_name).join(', ')}
                              >
                                {row.submissions.map((f) => f.original_name).join(', ')}
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">None</span>
                          )}
                        </td>
                        <td className="table-cell !px-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {row.session_id && (
                              <button
                                type="button"
                                onClick={() =>
                                  setInspectTarget({ batchId: batch.id, regNumber: row.reg_number })
                                }
                                className="rounded border border-borderSubtle bg-white p-1.5 text-navy hover:bg-slate-100"
                                title="Preview / Inspect Submission"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {row.file_count > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  triggerFileDownload(
                                    `/api/admin/submissions/${row.submissions[0].id}/download`
                                  )
                                }
                                className="rounded border border-borderSubtle bg-white p-1.5 text-academic hover:bg-blue-50"
                                title={
                                  row.file_count > 1
                                    ? `Download first file (${row.submissions[0].original_name}); open Preview for all files`
                                    : `Download ${row.submissions[0].original_name}`
                                }
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {row.session_id && row.bound_ip && (
                              <button
                                type="button"
                                onClick={() => setUnlockTarget(row)}
                                className="rounded border border-amber-300 bg-amber-50 p-1.5 text-amberWarn hover:bg-amber-100"
                                title="Unlock PC Session (Allow Seat Change)"
                              >
                                <Unlock className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      <SubmissionInspectorModal
        open={Boolean(inspectTarget)}
        onClose={() => setInspectTarget(null)}
        batchId={inspectTarget?.batchId}
        regNumber={inspectTarget?.regNumber}
      />

      <ConfirmDialog
        open={Boolean(unlockTarget)}
        onClose={() => setUnlockTarget(null)}
        onConfirm={handleUnlockConfirmed}
        title="Unlock PC Session Binding"
        message={`Unlock terminal IP binding (${unlockTarget?.bound_ip}) for ${
          unlockTarget?.full_name || unlockTarget?.reg_number
        } (${unlockTarget?.reg_number})? Their assigned question and uploaded files will be preserved, and they will be allowed to sign in from another lab PC.`}
        confirmLabel="Unlock IP Session"
        loading={unlocking}
      />

      <ConfirmDialog
        open={forceEndOpen}
        onClose={() => setForceEndOpen(false)}
        onConfirm={() => handleBatchAction('status', { status: 'ended' })}
        title="Force End Examination Batch"
        message={`Immediately end "${batch?.batch_name}" and lock all student uploads? Students will no longer be able to submit or modify files.`}
        confirmLabel="Force End Batch"
        danger
        loading={batchActionBusy}
      />

      <ConfirmDialog
        open={reopenExtendOpen}
        onClose={() => setReopenExtendOpen(false)}
        onConfirm={() => handleBatchAction('extend', { reopen: true })}
        title="Reopen Ended Batch (+10 Min)"
        message={`"${batch?.batch_name}" is already ended. Reopen it and extend the upload deadline by +10 minutes from now?`}
        confirmLabel="Reopen & Extend"
        loading={batchActionBusy}
      />
    </AdminLayout>
  );
}
