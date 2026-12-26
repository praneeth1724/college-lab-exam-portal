import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus,
  Edit3,
  Copy,
  Trash2,
  Play,
  Pause,
  StopCircle,
  Clock,
  Activity,
  ShieldCheck,
  Loader2,
  Calendar,
} from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import { api, getApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import { useToast } from '../context/ToastContext';
import {
  formatTimeOnly,
  toLocalDateTimeInput,
  getTodayDateString,
  applyServerEpoch,
} from '../utils/timeSync';

function makeDefaultForm(institution) {
  const today = getTodayDateString();
  const start = new Date();
  start.setSeconds(0, 0);
  const end = new Date(start.getTime() + 90 * 60 * 1000);
  return {
    exam_date: today,
    batch_name: 'Batch 1',
    exam_title: 'Computer Science Lab Examination',
    subject_code: 'CS301L',
    reg_prefix: institution?.default_reg_prefix || '2609',
    require_roster: true,
    section_filter: '',
    reg_range_start: '',
    reg_range_end: '',
    question_tag: 'ALL',
    start_time: toLocalDateTimeInput(start.toISOString()),
    end_time: toLocalDateTimeInput(end.toISOString()),
    max_upload_mb: institution?.default_max_upload_mb || 250,
    allow_resubmit: true,
    access_pin: '',
    clear_pin: false,
    status: 'scheduled',
  };
}

export default function AdminBatchesPage() {
  const { institution } = useApp();
  const toast = useToast();

  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [availableTags, setAvailableTags] = useState(['ALL']);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState(null);
  const [form, setForm] = useState(() => makeDefaultForm(institution));
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [forceEndTarget, setForceEndTarget] = useState(null);
  const [reopenTarget, setReopenTarget] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [batchRes, qRes] = await Promise.all([
        api.get('/admin/batches'),
        api.get('/admin/questions'),
      ]);
      setBatches(batchRes.data?.batches || []);
      if (batchRes.data?.epochMs) applyServerEpoch(batchRes.data.epochMs);
      const qTags = qRes.data?.tags || [];
      setAvailableTags(Array.from(new Set(['ALL', ...qTags])));
    } catch (err) {
      toast.error(getApiError(err, 'Failed to load scheduled batches.'));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const groupedByDate = useMemo(() => {
    const map = new Map();
    for (const b of batches) {
      if (!map.has(b.exam_date)) map.set(b.exam_date, []);
      map.get(b.exam_date).push(b);
    }
    return Array.from(map.entries());
  }, [batches]);

  const openCreateModal = () => {
    setEditingBatch(null);
    const nextNum = batches.filter((b) => b.exam_date === getTodayDateString()).length + 1;
    const def = makeDefaultForm(institution);
    def.batch_name = `Batch ${nextNum}`;
    setForm(def);
    setModalOpen(true);
  };

  const openEditModal = (batch) => {
    setEditingBatch(batch);
    setForm({
      exam_date: batch.exam_date,
      batch_name: batch.batch_name,
      exam_title: batch.exam_title,
      subject_code: batch.subject_code || '',
      reg_prefix: batch.reg_prefix || '2609',
      require_roster: Boolean(batch.require_roster),
      section_filter: batch.section_filter || '',
      reg_range_start: batch.reg_range_start || '',
      reg_range_end: batch.reg_range_end || '',
      question_tag: batch.question_tag || 'ALL',
      start_time: toLocalDateTimeInput(batch.start_time),
      end_time: toLocalDateTimeInput(batch.end_time),
      max_upload_mb: batch.max_upload_mb || 250,
      allow_resubmit: Boolean(batch.allow_resubmit),
      access_pin: '',
      clear_pin: false,
      status: batch.status,
    });
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        start_time: new Date(form.start_time).toISOString(),
        end_time: new Date(form.end_time).toISOString(),
        max_upload_mb: Number(form.max_upload_mb),
      };
      if (!form.access_pin && !form.clear_pin) {
        delete payload.access_pin;
      }
      if (editingBatch) {
        await api.put(`/admin/batches/${editingBatch.id}`, payload);
        toast.success(`Updated "${form.batch_name}".`);
      } else {
        await api.post('/admin/batches', payload);
        toast.success(`Created "${form.batch_name}".`);
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to save batch.'));
    } finally {
      setSaving(false);
    }
  };

  const handleClone = async (batch) => {
    try {
      const res = await api.post(`/admin/batches/${batch.id}/clone`);
      toast.success(`Cloned as "${res.data?.batch?.batch_name}".`);
      await loadData();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to clone batch.'));
    }
  };

  const handleStatus = async (batch, status) => {
    setActionBusy(true);
    try {
      await api.post(`/admin/batches/${batch.id}/status`, { status });
      toast.success(`${batch.batch_name} set to ${status}.`);
      setForceEndTarget(null);
      await loadData();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to update batch status.'));
    } finally {
      setActionBusy(false);
    }
  };

  const handleExtend = async (batch, minutes = 10, reopen = false) => {
    setActionBusy(true);
    try {
      await api.post(`/admin/batches/${batch.id}/extend`, { minutes, reopen });
      toast.success(`Extended ${batch.batch_name} by +${minutes} minutes.`);
      setReopenTarget(null);
      await loadData();
    } catch (err) {
      if (err?.response?.status === 409 && err?.response?.data?.code === 'BATCH_ENDED_REOPEN_REQUIRED') {
        setReopenTarget(batch);
      } else {
        toast.error(getApiError(err, 'Failed to extend batch.'));
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/admin/batches/${deleteTarget.id}?force=true`);
      toast.success(`Deleted "${deleteTarget.batch_name}".`);
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to delete batch.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AdminLayout
      title="Batch Scheduler & Control"
      subtitle="Schedule multiple isolated lab batches per day without overwriting earlier submissions"
      actions={
        <button type="button" onClick={openCreateModal} className="btn-primary !py-2 !text-xs">
          <Plus className="h-4 w-4" /> Create New Batch
        </button>
      }
    >
      {loading ? (
        <div className="card p-12 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-academic" /> Loading batches...
        </div>
      ) : groupedByDate.length === 0 ? (
        <div className="card p-12 text-center space-y-3">
          <Calendar className="mx-auto h-12 w-12 text-slate-300" />
          <h2 className="text-lg font-bold text-navy">No Batches Scheduled Yet</h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Create Batch 1, Batch 2, and Batch 3 for the same exam date. Each batch keeps its own isolated sessions, question tags, and submission folders.
          </p>
          <button type="button" onClick={openCreateModal} className="btn-primary">
            <Plus className="h-4 w-4" /> Schedule First Batch
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {groupedByDate.map(([date, list]) => (
            <section key={date} className="space-y-3">
              <div className="flex items-center gap-2.5">
                <Calendar className="h-4 w-4 text-academic" />
                <h2 className="font-mono text-sm font-bold text-navy">{date}</h2>
                <span className="rounded bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  {list.length} Batch{list.length > 1 ? 'es' : ''}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3.5">
                {list.map((b) => (
                  <div key={b.id} className="card p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-bold text-navy">{b.batch_name}</span>
                        {b.subject_code && (
                          <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-mono font-semibold text-slate-700">
                            {b.subject_code}
                          </span>
                        )}
                        <StatusBadge status={b.effective_status} />
                        {b.require_roster && (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emeraldOk">
                            <ShieldCheck className="h-3 w-3" /> Strict Roster
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-medium text-slate-800">{b.exam_title}</div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {formatTimeOnly(b.start_time)} – {formatTimeOnly(b.end_time)}
                        </span>
                        <span>
                          Tag: <strong className="font-mono text-navy">{b.question_tag}</strong>
                        </span>
                        <span>
                          Prefix: <strong className="font-mono text-navy">{b.reg_prefix}</strong>
                        </span>
                        {b.section_filter && (
                          <span>
                            Section: <strong className="text-navy">{b.section_filter}</strong>
                          </span>
                        )}
                        {(b.reg_range_start || b.reg_range_end) && (
                          <span className="font-mono">
                            Range: {b.reg_range_start || '*'} – {b.reg_range_end || '*'}
                          </span>
                        )}
                        <span>
                          Max Upload: <strong>{b.max_upload_mb} MB</strong>
                        </span>
                        <span>
                          Logged In: <strong className="font-mono">{b.stats?.logged_in || 0}</strong> · Submitted:{' '}
                          <strong className="font-mono text-emeraldOk">{b.stats?.submitted || 0}</strong>
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Link
                        to={`/admin?batchId=${b.id}`}
                        className="btn-secondary !py-1.5 !px-3 !text-xs"
                      >
                        <Activity className="h-3.5 w-3.5" /> Monitor
                      </Link>
                      {b.effective_status !== 'active' && (
                        <button
                          type="button"
                          onClick={() => handleStatus(b, 'active')}
                          className="btn-success !py-1.5 !px-2.5 !text-xs"
                          title="Activate / Resume Batch"
                        >
                          <Play className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {b.effective_status === 'active' && (
                        <button
                          type="button"
                          onClick={() => handleStatus(b, 'paused')}
                          className="btn-secondary !py-1.5 !px-2.5 !text-xs text-amberWarn border-amber-300"
                          title="Pause Batch"
                        >
                          <Pause className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleExtend(b, 10)}
                        className="btn-secondary !py-1.5 !px-2.5 !text-xs font-mono"
                        title="Extend End Time by +10 Minutes"
                      >
                        +10m
                      </button>
                      {b.effective_status !== 'ended' && (
                        <button
                          type="button"
                          onClick={() => setForceEndTarget(b)}
                          className="btn-secondary !py-1.5 !px-2.5 !text-xs text-crimsonErr border-red-200 hover:bg-red-50"
                          title="Force End Batch"
                        >
                          <StopCircle className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditModal(b)}
                        className="btn-secondary !py-1.5 !px-2.5 !text-xs"
                        title="Edit Batch"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleClone(b)}
                        className="btn-secondary !py-1.5 !px-2.5 !text-xs"
                        title="Clone Batch"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(b)}
                        className="btn-secondary !py-1.5 !px-2.5 !text-xs text-crimsonErr hover:bg-red-50"
                        title="Delete Batch"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Create / Edit Batch Modal */}
      <Modal
        open={modalOpen}
        onClose={() => !saving && setModalOpen(false)}
        title={editingBatch ? `Edit ${editingBatch.batch_name}` : 'Schedule New Examination Batch'}
        subtitle="Times are entered in your local computer time and stored safely in UTC."
        maxWidth="max-w-3xl"
        footer={
          <>
            <button
              type="button"
              className="btn-secondary"
              disabled={saving}
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" form="batch-form" className="btn-primary" disabled={saving}>
              {saving ? 'Saving...' : editingBatch ? 'Save Changes' : 'Create Batch'}
            </button>
          </>
        }
      >
        <form id="batch-form" onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="form-label">Exam Date</label>
              <input
                type="date"
                required
                className="form-input font-mono"
                value={form.exam_date}
                onChange={(e) => setForm({ ...form, exam_date: e.target.value })}
              />
            </div>
            <div>
              <label className="form-label">Batch Name</label>
              <input
                type="text"
                required
                placeholder="e.g. Batch 1"
                className="form-input"
                value={form.batch_name}
                onChange={(e) => setForm({ ...form, batch_name: e.target.value })}
              />
            </div>
            <div>
              <label className="form-label">Subject Code</label>
              <input
                type="text"
                placeholder="e.g. CS301L"
                className="form-input font-mono"
                value={form.subject_code}
                onChange={(e) => setForm({ ...form, subject_code: e.target.value })}
              />
            </div>
          </div>

          <div>
            <label className="form-label">Examination Title</label>
            <input
              type="text"
              required
              placeholder="e.g. Data Structures Practical Examination"
              className="form-input"
              value={form.exam_title}
              onChange={(e) => setForm({ ...form, exam_title: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="form-label">Start Date &amp; Time</label>
              <input
                type="datetime-local"
                required
                className="form-input font-mono"
                value={form.start_time}
                onChange={(e) => setForm({ ...form, start_time: e.target.value })}
              />
            </div>
            <div>
              <label className="form-label">End Date &amp; Time</label>
              <input
                type="datetime-local"
                required
                className="form-input font-mono"
                value={form.end_time}
                onChange={(e) => setForm({ ...form, end_time: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="form-label">Registration Prefix</label>
              <input
                type="text"
                required
                className="form-input font-mono uppercase"
                value={form.reg_prefix}
                onChange={(e) => setForm({ ...form, reg_prefix: e.target.value.toUpperCase() })}
              />
            </div>
            <div>
              <label className="form-label">Question Pool Tag</label>
              <input
                type="text"
                list="questionTagOptions"
                className="form-input font-mono"
                placeholder="ALL or Batch-1"
                value={form.question_tag}
                onChange={(e) => setForm({ ...form, question_tag: e.target.value })}
              />
              <datalist id="questionTagOptions">
                {availableTags.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="form-label">Max Upload Size (MB)</label>
              <input
                type="number"
                min={1}
                max={2048}
                required
                className="form-input font-mono"
                value={form.max_upload_mb}
                onChange={(e) => setForm({ ...form, max_upload_mb: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="form-label">Section Filter (Optional)</label>
              <input
                type="text"
                placeholder="e.g. A"
                className="form-input"
                value={form.section_filter}
                onChange={(e) => setForm({ ...form, section_filter: e.target.value })}
              />
            </div>
            <div>
              <label className="form-label">Reg Range Start (Optional)</label>
              <input
                type="text"
                placeholder="e.g. 2609001"
                className="form-input font-mono uppercase"
                value={form.reg_range_start}
                onChange={(e) =>
                  setForm({ ...form, reg_range_start: e.target.value.toUpperCase() })
                }
              />
            </div>
            <div>
              <label className="form-label">Reg Range End (Optional)</label>
              <input
                type="text"
                placeholder="e.g. 2609060"
                className="form-input font-mono uppercase"
                value={form.reg_range_end}
                onChange={(e) =>
                  setForm({ ...form, reg_range_end: e.target.value.toUpperCase() })
                }
              />
            </div>
          </div>

          <div className="rounded-md border border-borderSubtle bg-slate-50 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.require_roster}
                onChange={(e) => setForm({ ...form, require_roster: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-navy focus:ring-academic"
              />
              <div>
                <div className="text-xs font-bold text-navy">Strict Roster Mode</div>
                <div className="text-[11px] text-slate-600">
                  Allow only Registration Numbers present in the uploaded student roster.
                </div>
              </div>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.allow_resubmit}
                onChange={(e) => setForm({ ...form, allow_resubmit: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-navy focus:ring-academic"
              />
              <div>
                <div className="text-xs font-bold text-navy">Allow Resubmission / Replace</div>
                <div className="text-[11px] text-slate-600">
                  Let students add, remove, or replace uploaded files before end time.
                </div>
              </div>
            </label>
          </div>

          <div className="rounded-md border border-borderSubtle bg-white p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="form-label !mb-0">
                Optional Access PIN (Prevents Pre-Exam Seat Squatters)
              </label>
              {editingBatch?.requires_pin && (
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-crimsonErr cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.clear_pin}
                    onChange={(e) => setForm({ ...form, clear_pin: e.target.checked, access_pin: '' })}
                    className="h-3.5 w-3.5 rounded"
                  />
                  Remove existing PIN
                </label>
              )}
            </div>
            <input
              type="text"
              maxLength={16}
              disabled={form.clear_pin}
              placeholder={
                editingBatch?.requires_pin
                  ? 'PIN is set — enter a new PIN to replace it (4–16 chars)'
                  : 'Leave blank for no PIN, or set a 4–16 character lab PIN'
              }
              className="form-input font-mono"
              value={form.access_pin}
              onChange={(e) => setForm({ ...form, access_pin: e.target.value })}
            />
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteConfirmed}
        title="Delete Examination Batch"
        message={`Permanently delete "${deleteTarget?.batch_name}" (${deleteTarget?.exam_date}) and all associated session records and uploaded files? Download the ZIP archive first if this batch has submissions.`}
        confirmLabel="Delete Batch"
        danger
        loading={deleting}
      />

      <ConfirmDialog
        open={Boolean(forceEndTarget)}
        onClose={() => setForceEndTarget(null)}
        onConfirm={() => handleStatus(forceEndTarget, 'ended')}
        title="Force End Examination Batch"
        message={`Immediately end "${forceEndTarget?.batch_name}" and lock all student uploads?`}
        confirmLabel="Force End Batch"
        danger
        loading={actionBusy}
      />

      <ConfirmDialog
        open={Boolean(reopenTarget)}
        onClose={() => setReopenTarget(null)}
        onConfirm={() => handleExtend(reopenTarget, 10, true)}
        title="Reopen Ended Batch (+10 Min)"
        message={`"${reopenTarget?.batch_name}" is already ended. Reopen it and extend the upload deadline by +10 minutes from now?`}
        confirmLabel="Reopen & Extend"
        loading={actionBusy}
      />
    </AdminLayout>
  );
}
