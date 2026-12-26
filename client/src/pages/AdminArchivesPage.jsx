import React, { useEffect, useState, useCallback } from 'react';
import {
  Archive,
  Calendar,
  Download,
  Eye,
  FileSpreadsheet,
  FolderArchive,
  Loader2,
  Clock,
} from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import SubmissionInspectorModal from '../components/SubmissionInspectorModal';
import { api, getApiError, triggerFileDownload } from '../api/client';
import { useToast } from '../context/ToastContext';
import { formatBytes, formatTimeOnly } from '../utils/timeSync';

export default function AdminArchivesPage() {
  const toast = useToast();
  const [archives, setArchives] = useState([]);
  const [loading, setLoading] = useState(true);

  const [inspectBatch, setInspectBatch] = useState(null);
  const [batchRows, setBatchRows] = useState([]);
  const [batchLoading, setBatchLoading] = useState(false);

  const [studentInspect, setStudentInspect] = useState(null);

  const loadArchives = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/admin/archives');
      setArchives(res.data?.archives || []);
    } catch (err) {
      toast.error(getApiError(err, 'Failed to load examination archives.'));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadArchives();
  }, [loadArchives]);

  const openBatchTable = async (batch) => {
    setInspectBatch(batch);
    setBatchLoading(true);
    try {
      const res = await api.get(`/admin/batches/${batch.id}/monitor`);
      setBatchRows(res.data?.rows || []);
    } catch (err) {
      toast.error(getApiError(err, 'Failed to load batch records.'));
    } finally {
      setBatchLoading(false);
    }
  };

  return (
    <AdminLayout
      title="Post-Exam Review & Archives"
      subtitle="Permanent per-date examination archives with streaming Full-Day Master ZIP and CSV exports"
    >
      {loading ? (
        <div className="card p-12 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-academic" /> Loading archives...
        </div>
      ) : archives.length === 0 ? (
        <div className="card p-12 text-center space-y-2">
          <Archive className="mx-auto h-12 w-12 text-slate-300" />
          <h2 className="text-lg font-bold text-navy">No Archived Batches Yet</h2>
          <p className="text-sm text-slate-600">
            Completed and scheduled batches are automatically grouped here by exam date for grading and export.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {archives.map((group) => (
            <section key={group.exam_date} className="card overflow-hidden">
              <div className="border-b border-borderSubtle bg-slate-50 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-md bg-navy text-white">
                    <Calendar className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-mono text-base font-bold text-navy">{group.exam_date}</h2>
                    <div className="text-xs text-slate-600">
                      {group.batches.length} batch{group.batches.length > 1 ? 'es' : ''} ·{' '}
                      <strong>{group.total_logged_in}</strong> logged in ·{' '}
                      <strong className="text-emeraldOk">{group.total_submitted}</strong> submitted ·{' '}
                      <strong>{group.total_files}</strong> file{group.total_files !== 1 ? 's' : ''}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(`/api/admin/archives/${group.exam_date}/export-zip`)
                  }
                  className="btn-primary !py-2 !text-xs"
                >
                  <FolderArchive className="h-4 w-4" /> Download All Batches for {group.exam_date} (.ZIP)
                </button>
              </div>

              <div className="divide-y divide-slate-100">
                {group.batches.map((b) => (
                  <div
                    key={b.id}
                    className="px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 hover:bg-slate-50/60"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-navy">{b.batch_name}</span>
                        {b.subject_code && (
                          <span className="font-mono text-[11px] rounded border border-slate-200 bg-white px-1.5 py-0.5 text-slate-600">
                            {b.subject_code}
                          </span>
                        )}
                        <StatusBadge status={b.effective_status} />
                      </div>
                      <div className="text-xs text-slate-700">{b.exam_title}</div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Clock className="h-3 w-3" />
                          {formatTimeOnly(b.start_time)} – {formatTimeOnly(b.end_time)}
                        </span>
                        <span>
                          Logged In: <strong className="font-mono text-navy">{b.stats.logged_in}</strong>
                        </span>
                        <span>
                          Submitted: <strong className="font-mono text-emeraldOk">{b.stats.submitted}</strong>
                        </span>
                        <span>
                          Files: <strong className="font-mono text-navy">{b.stats.file_count}</strong>
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openBatchTable(b)}
                        className="btn-secondary !py-1.5 !px-3 !text-xs"
                      >
                        <Eye className="h-3.5 w-3.5" /> Inspect Table
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerFileDownload(`/api/admin/batches/${b.id}/report-csv`)}
                        className="btn-secondary !py-1.5 !px-3 !text-xs"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" /> Report (.CSV)
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerFileDownload(`/api/admin/batches/${b.id}/export-zip`)}
                        className="btn-success !py-1.5 !px-3 !text-xs"
                      >
                        <Download className="h-3.5 w-3.5" /> Download Batch (.ZIP)
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Inspect Batch Table Modal */}
      <Modal
        open={Boolean(inspectBatch)}
        onClose={() => setInspectBatch(null)}
        title={inspectBatch ? `${inspectBatch.batch_name} — ${inspectBatch.exam_title}` : ''}
        subtitle={
          inspectBatch
            ? `${inspectBatch.exam_date} · Click Preview on any student row to inspect uploaded files safely`
            : ''
        }
        maxWidth="max-w-5xl"
        footer={
          inspectBatch && (
            <>
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  triggerFileDownload(`/api/admin/batches/${inspectBatch.id}/report-csv`)
                }
              >
                <FileSpreadsheet className="h-4 w-4" /> CSV Report
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() =>
                  triggerFileDownload(`/api/admin/batches/${inspectBatch.id}/export-zip`)
                }
              >
                <Download className="h-4 w-4" /> Download Batch ZIP
              </button>
            </>
          )
        }
      >
        {batchLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-academic" /> Loading batch submissions...
          </div>
        ) : batchRows.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No student records found for this batch.
          </div>
        ) : (
          <div className="overflow-x-auto border border-borderSubtle rounded-md">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="table-header-cell">Roll No</th>
                  <th className="table-header-cell">Reg No</th>
                  <th className="table-header-cell">Student Name</th>
                  <th className="table-header-cell">Question</th>
                  <th className="table-header-cell">Status</th>
                  <th className="table-header-cell">Files</th>
                  <th className="table-header-cell text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batchRows.map((r) => (
                  <tr key={r.reg_number} className="hover:bg-slate-50">
                    <td className="table-cell font-mono font-semibold text-navy">
                      {r.roll_no || '—'}
                    </td>
                    <td className="table-cell font-mono text-xs font-bold text-navy">
                      {r.reg_number}
                    </td>
                    <td className="table-cell">{r.full_name || '—'}</td>
                    <td className="table-cell text-xs max-w-[180px] truncate">
                      {r.assigned_question_id
                        ? `#${r.assigned_question_id} ${r.assigned_question_title}`
                        : '—'}
                    </td>
                    <td className="table-cell">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="table-cell text-xs">
                      {r.file_count > 0 ? (
                        <span className="font-semibold text-emeraldOk">
                          {r.file_count} ({formatBytes(r.total_size_bytes)})
                        </span>
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                    </td>
                    <td className="table-cell text-right">
                      {r.session_id ? (
                        <button
                          type="button"
                          onClick={() =>
                            setStudentInspect({
                              batchId: inspectBatch.id,
                              regNumber: r.reg_number,
                            })
                          }
                          className="btn-secondary !py-1 !px-2.5 !text-xs"
                        >
                          <Eye className="h-3.5 w-3.5" /> Preview
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      <SubmissionInspectorModal
        open={Boolean(studentInspect)}
        onClose={() => setStudentInspect(null)}
        batchId={studentInspect?.batchId}
        regNumber={studentInspect?.regNumber}
      />
    </AdminLayout>
  );
}
