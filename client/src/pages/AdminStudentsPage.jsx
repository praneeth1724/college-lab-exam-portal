import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  UploadCloud,
  Download,
  UserPlus,
  Search,
  Edit3,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
} from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import { api, getApiError, triggerFileDownload } from '../api/client';
import { useApp } from '../context/AppContext';
import { useToast } from '../context/ToastContext';

export default function AdminStudentsPage() {
  const { institution } = useApp();
  const toast = useToast();
  const fileInputRef = useRef(null);

  const [students, setStudents] = useState([]);
  const [sections, setSections] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const [importing, setImporting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [importReport, setImportReport] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ reg_number: '', roll_no: '', full_name: '', section: '' });
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const loadStudents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/admin/students', {
        params: { page, limit: 25, search: search.trim(), section: sectionFilter },
      });
      setStudents(res.data?.students || []);
      setTotal(res.data?.total || 0);
      setTotalPages(res.data?.totalPages || 1);
      setSections(res.data?.sections || []);
    } catch (err) {
      toast.error(getApiError(err, 'Failed to load student roster.'));
    } finally {
      setLoading(false);
    }
  }, [page, search, sectionFilter, toast]);

  useEffect(() => {
    const t = setTimeout(loadStudents, 150);
    return () => clearTimeout(t);
  }, [loadStudents]);

  const handleRosterFile = async (file) => {
    if (!file) return;
    setImporting(true);
    setImportReport(null);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await api.post('/admin/students/import', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setImportReport(res.data);
      toast.success(
        `Import complete: ${res.data.added} added, ${res.data.updated} updated, ${res.data.skipped.length} skipped.`
      );
      setPage(1);
      await loadStudents();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to import roster file.'));
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const openAddModal = () => {
    setEditing(null);
    setForm({ reg_number: institution?.default_reg_prefix || '2609', roll_no: '', full_name: '', section: '' });
    setModalOpen(true);
  };

  const openEditModal = (st) => {
    setEditing(st);
    setForm({
      reg_number: st.reg_number,
      roll_no: st.roll_no || '',
      full_name: st.full_name || '',
      section: st.section || '',
    });
    setModalOpen(true);
  };

  const handleSaveStudent = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await api.put(`/admin/students/${editing.id}`, form);
        toast.success(`Updated ${form.full_name}.`);
      } else {
        await api.post('/admin/students', form);
        toast.success(`Added ${form.full_name} to roster.`);
      }
      setModalOpen(false);
      await loadStudents();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to save student record.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!deleteTarget) return;
    setActionBusy(true);
    try {
      await api.delete(`/admin/students/${deleteTarget.id}`);
      toast.success(`Deleted ${deleteTarget.reg_number}.`);
      setDeleteTarget(null);
      await loadStudents();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to delete student.'));
    } finally {
      setActionBusy(false);
    }
  };

  const handleClearRoster = async () => {
    setActionBusy(true);
    try {
      const res = await api.delete('/admin/students', { data: { confirm: true } });
      toast.success(`Cleared ${res.data?.deleted || 0} student records.`);
      setClearConfirmOpen(false);
      setImportReport(null);
      setPage(1);
      await loadStudents();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to clear roster.'));
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <AdminLayout
      title="Students / Roster Manager"
      subtitle="Upload Excel/CSV student rosters and manage Registration Numbers, Roll Nos, and Names"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => triggerFileDownload('/api/admin/students/template')}
            className="btn-secondary !py-1.5 !px-3 !text-xs"
          >
            <Download className="h-3.5 w-3.5" /> Download Sample Template (.csv)
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="btn-primary !py-1.5 !px-3 !text-xs"
          >
            <UserPlus className="h-3.5 w-3.5" /> Add Student
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Bulk Upload Zone */}
        <div className="card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-emeraldOk" />
              <div>
                <h2 className="text-sm font-bold text-navy">Bulk Roster Upload (.xlsx, .xls, .csv)</h2>
                <p className="text-xs text-slate-600">
                  Columns are mapped automatically (e.g., <code className="font-mono">reg_number</code>,{' '}
                  <code className="font-mono">roll_no</code>, <code className="font-mono">full_name</code>,{' '}
                  <code className="font-mono">section</code>). Valid prefix:{' '}
                  <strong className="font-mono text-navy">{institution?.default_reg_prefix || '2609'}</strong>.
                </p>
              </div>
            </div>
            {total > 0 && (
              <button
                type="button"
                onClick={() => setClearConfirmOpen(true)}
                className="btn-secondary !py-1.5 !px-3 !text-xs text-crimsonErr border-red-200 hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear Roster
              </button>
            )}
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const file = e.dataTransfer.files?.[0];
              if (file) handleRosterFile(file);
            }}
            onClick={() => !importing && fileInputRef.current?.click()}
            className={`cursor-pointer rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
              dragActive
                ? 'border-emeraldOk bg-emerald-50'
                : 'border-slate-300 bg-slate-50 hover:border-academic hover:bg-academic-soft/40'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => handleRosterFile(e.target.files?.[0])}
            />
            {importing ? (
              <div className="flex items-center justify-center gap-2 text-sm font-semibold text-academic">
                <Loader2 className="h-5 w-5 animate-spin" /> Parsing and upserting spreadsheet...
              </div>
            ) : (
              <>
                <UploadCloud className="mx-auto h-8 w-8 text-academic mb-1.5" />
                <div className="text-sm font-semibold text-navy">
                  Drag and drop Excel or CSV roster here, or click to select file
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Existing Registration Numbers are updated automatically without duplicates. Max 10 MB.
                </div>
              </>
            )}
          </div>

          {/* Import Summary Report */}
          {importReport && (
            <div className="rounded-md border border-borderSubtle bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-navy">
                  <CheckCircle2 className="h-4 w-4 text-emeraldOk" /> Import Validation Summary
                </div>
                <button
                  type="button"
                  className="text-xs text-slate-500 hover:text-navy"
                  onClick={() => setImportReport(null)}
                >
                  Dismiss
                </button>
              </div>
              <div className="grid grid-cols-3 gap-3 max-w-md">
                <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2">
                  <div className="text-[11px] font-semibold uppercase text-emeraldOk">Added</div>
                  <div className="font-mono text-xl font-bold text-emeraldOk">{importReport.added}</div>
                </div>
                <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2">
                  <div className="text-[11px] font-semibold uppercase text-academic">Updated</div>
                  <div className="font-mono text-xl font-bold text-academic">{importReport.updated}</div>
                </div>
                <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2">
                  <div className="text-[11px] font-semibold uppercase text-amberWarn">Skipped</div>
                  <div className="font-mono text-xl font-bold text-amberWarn">
                    {importReport.skipped?.length || 0}
                  </div>
                </div>
              </div>

              {importReport.skipped?.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amberWarn">
                    <AlertTriangle className="h-3.5 w-3.5" /> Skipped Rows (Exact Row Numbers &amp; Reasons)
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded border border-amber-200 bg-white">
                    <table className="w-full text-xs">
                      <thead className="bg-amber-50 text-amber-900">
                        <tr>
                          <th className="px-3 py-1.5 text-left font-semibold">Row #</th>
                          <th className="px-3 py-1.5 text-left font-semibold">Reg Number</th>
                          <th className="px-3 py-1.5 text-left font-semibold">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-100">
                        {importReport.skipped.map((sk, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-1.5 font-mono font-semibold">{sk.row}</td>
                            <td className="px-3 py-1.5 font-mono">{sk.reg_number}</td>
                            <td className="px-3 py-1.5 text-slate-700">{sk.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Searchable Paginated Student Directory */}
        <div className="card overflow-hidden">
          <div className="border-b border-borderSubtle bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <span>Authorized Roster Directory</span>
              <span className="rounded bg-navy px-2 py-0.5 font-mono text-[11px] text-white">
                {total}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {sections.length > 0 && (
                <select
                  value={sectionFilter}
                  onChange={(e) => {
                    setSectionFilter(e.target.value);
                    setPage(1);
                  }}
                  className="form-input !py-1.5 !text-xs w-36"
                >
                  <option value="">All Sections</option>
                  {sections.map((s) => (
                    <option key={s} value={s}>
                      Section {s}
                    </option>
                  ))}
                </select>
              )}
              <div className="relative w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search Name, Reg No, Roll No..."
                  className="form-input pl-9 !py-1.5 !text-xs"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-academic" /> Loading roster...
              </div>
            ) : students.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                No students in the roster yet. Upload a spreadsheet or add a student manually.
              </div>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="table-header-cell">Roll No</th>
                    <th className="table-header-cell">Registration Number</th>
                    <th className="table-header-cell">Full Name</th>
                    <th className="table-header-cell">Section</th>
                    <th className="table-header-cell text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {students.map((st) => (
                    <tr key={st.id} className="hover:bg-slate-50/80">
                      <td className="table-cell font-mono font-semibold text-navy">
                        {st.roll_no || '—'}
                      </td>
                      <td className="table-cell font-mono font-bold text-navy">{st.reg_number}</td>
                      <td className="table-cell font-medium text-slate-900">{st.full_name}</td>
                      <td className="table-cell text-slate-600">{st.section || '—'}</td>
                      <td className="table-cell text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(st)}
                            className="rounded border border-borderSubtle bg-white p-1.5 text-navy hover:bg-slate-100"
                            title="Edit Student"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(st)}
                            className="rounded border border-red-200 bg-red-50 p-1.5 text-crimsonErr hover:bg-red-100"
                            title="Delete Student"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {totalPages > 1 && (
            <div className="border-t border-borderSubtle bg-slate-50 px-4 py-2.5 flex items-center justify-between text-xs text-slate-600">
              <span>
                Page <strong>{page}</strong> of <strong>{totalPages}</strong> ({total} students)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="btn-secondary !py-1 !px-2 !text-xs"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="btn-secondary !py-1 !px-2 !text-xs"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit Single Student Modal */}
      <Modal
        open={modalOpen}
        onClose={() => !saving && setModalOpen(false)}
        title={editing ? `Edit Student — ${editing.reg_number}` : 'Add Single Student'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveStudent} className="space-y-3.5">
          <div>
            <label className="form-label">Registration Number</label>
            <input
              type="text"
              required
              className="form-input font-mono uppercase"
              value={form.reg_number}
              onChange={(e) => setForm({ ...form, reg_number: e.target.value.toUpperCase() })}
              placeholder="2609001"
            />
          </div>
          <div>
            <label className="form-label">Roll No</label>
            <input
              type="text"
              className="form-input font-mono"
              value={form.roll_no}
              onChange={(e) => setForm({ ...form, roll_no: e.target.value })}
              placeholder="R01"
            />
          </div>
          <div>
            <label className="form-label">Full Name</label>
            <input
              type="text"
              required
              className="form-input"
              value={form.full_name}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              placeholder="Aarav Sharma"
            />
          </div>
          <div>
            <label className="form-label">Section (Optional)</label>
            <input
              type="text"
              className="form-input"
              value={form.section}
              onChange={(e) => setForm({ ...form, section: e.target.value })}
              placeholder="A"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              className="btn-secondary"
              disabled={saving}
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Student'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteConfirmed}
        title="Remove Student"
        message={`Remove ${deleteTarget?.full_name} (${deleteTarget?.reg_number}) from the master roster?`}
        confirmLabel="Delete"
        danger
        loading={actionBusy}
      />

      <ConfirmDialog
        open={clearConfirmOpen}
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={handleClearRoster}
        title="Clear Entire Student Roster"
        message={`This will permanently delete all ${total} student records from the roster directory. Past examination submissions and sessions will remain archived. Continue?`}
        confirmLabel="Clear All Students"
        danger
        loading={actionBusy}
      />
    </AdminLayout>
  );
}
