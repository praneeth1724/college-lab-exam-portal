import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Plus,
  Edit3,
  Trash2,
  Eye,
  FileImage,
  FileVideo,
  UploadCloud,
  CheckCircle2,
  XCircle,
  Loader2,
  Tag,
} from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import FormattedStatement from '../components/FormattedStatement';
import ImageLightbox from '../components/ImageLightbox';
import { api, getApiError } from '../api/client';
import { useToast } from '../context/ToastContext';
import { formatBytes } from '../utils/timeSync';

export default function AdminQuestionsPage() {
  const toast = useToast();
  const mediaInputRef = useRef(null);

  const [questions, setQuestions] = useState([]);
  const [tags, setTags] = useState([]);
  const [tagFilter, setTagFilter] = useState('ALL_FILTER');
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    title: '',
    body_text: '',
    category_tag: 'ALL',
    is_active: true,
  });
  const [existingMedia, setExistingMedia] = useState([]);
  const [queuedMedia, setQueuedMedia] = useState([]);
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const [previewQuestion, setPreviewQuestion] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const loadQuestions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/admin/questions', {
        params: tagFilter !== 'ALL_FILTER' ? { tag: tagFilter } : {},
      });
      setQuestions(res.data?.questions || []);
      setTags(res.data?.tags || []);
    } catch (err) {
      toast.error(getApiError(err, 'Failed to load questions.'));
    } finally {
      setLoading(false);
    }
  }, [tagFilter, toast]);

  useEffect(() => {
    loadQuestions();
  }, [loadQuestions]);

  const openCreate = () => {
    setEditing(null);
    setForm({ title: '', body_text: '', category_tag: 'ALL', is_active: true });
    setExistingMedia([]);
    setQueuedMedia([]);
    setUploadProgress(0);
    setModalOpen(true);
  };

  const openEdit = (q) => {
    setEditing(q);
    setForm({
      title: q.title,
      body_text: q.body_text,
      category_tag: q.category_tag,
      is_active: Boolean(q.is_active),
    });
    setExistingMedia(q.media || []);
    setQueuedMedia([]);
    setUploadProgress(0);
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setUploadProgress(0);
    try {
      let questionId;
      if (editing) {
        const res = await api.put(`/admin/questions/${editing.id}`, form);
        questionId = res.data.question.id;
      } else {
        const res = await api.post('/admin/questions', form);
        questionId = res.data.question.id;
      }

      if (queuedMedia.length > 0) {
        const fd = new FormData();
        for (const f of queuedMedia) fd.append('media', f);
        await api.post(`/admin/questions/${questionId}/media`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (evt) => {
            if (evt.total) setUploadProgress(Math.round((evt.loaded * 100) / evt.total));
          },
        });
      }

      toast.success(editing ? 'Question updated.' : 'Question added to Question Bank.');
      setModalOpen(false);
      await loadQuestions();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to save question.'));
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveExistingMedia = async (mediaId) => {
    try {
      await api.delete(`/admin/media/${mediaId}`);
      setExistingMedia((prev) => prev.filter((m) => m.id !== mediaId));
      toast.success('Media attachment removed.');
      await loadQuestions();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to remove media attachment.'));
    }
  };

  const handleToggleActive = async (q) => {
    try {
      await api.put(`/admin/questions/${q.id}`, { is_active: !q.is_active });
      toast.success(`Question #${q.id} ${!q.is_active ? 'activated' : 'deactivated'}.`);
      await loadQuestions();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to update question status.'));
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/admin/questions/${deleteTarget.id}`);
      toast.success(`Deleted question #${deleteTarget.id}.`);
      setDeleteTarget(null);
      await loadQuestions();
    } catch (err) {
      toast.error(getApiError(err, 'Failed to delete question.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AdminLayout
      title="Question Bank Manager"
      subtitle="Create tagged laboratory questions with code blocks, diagrams, and reference videos"
      actions={
        <button type="button" onClick={openCreate} className="btn-primary !py-2 !text-xs">
          <Plus className="h-4 w-4" /> Add Question
        </button>
      }
    >
      <div className="space-y-4">
        {/* Tag Filter */}
        <div className="card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTagFilter('ALL_FILTER')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                tagFilter === 'ALL_FILTER'
                  ? 'bg-navy text-white'
                  : 'bg-white border border-borderSubtle text-slate-600 hover:bg-slate-50'
              }`}
            >
              All Tags
            </button>
            {tags.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTagFilter(t)}
                className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-mono font-semibold ${
                  tagFilter === t
                    ? 'bg-navy text-white'
                    : 'bg-white border border-borderSubtle text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Tag className="h-3 w-3" /> {t}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500">
            Showing <strong>{questions.length}</strong> question{questions.length !== 1 ? 's' : ''}
          </span>
        </div>

        {/* Question List */}
        {loading ? (
          <div className="card p-12 flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-academic" /> Loading question bank...
          </div>
        ) : questions.length === 0 ? (
          <div className="card p-12 text-center space-y-3">
            <p className="text-sm font-semibold text-navy">No questions found.</p>
            <p className="text-xs text-slate-600">
              Create questions tagged <code className="font-mono">ALL</code> or batch-specific tags like{' '}
              <code className="font-mono">Batch-1</code> to prevent cross-batch leaks.
            </p>
            <button type="button" onClick={openCreate} className="btn-primary">
              <Plus className="h-4 w-4" /> Create First Question
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {questions.map((q) => {
              const imgCount = q.media.filter((m) => m.media_type === 'image').length;
              const vidCount = q.media.filter((m) => m.media_type === 'video').length;
              return (
                <div
                  key={q.id}
                  className={`card p-5 flex flex-col justify-between gap-4 ${
                    !q.is_active ? 'opacity-70 bg-slate-50' : ''
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-navy px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                          #{q.id}
                        </span>
                        <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-academic">
                          {q.category_tag}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleActive(q)}
                        className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${
                          q.is_active
                            ? 'border-emerald-200 bg-emerald-50 text-emeraldOk'
                            : 'border-slate-300 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {q.is_active ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" /> Active
                          </>
                        ) : (
                          <>
                            <XCircle className="h-3 w-3" /> Inactive
                          </>
                        )}
                      </button>
                    </div>
                    <h3 className="text-base font-bold text-navy leading-snug">{q.title}</h3>
                    <p className="text-xs text-slate-600 line-clamp-3 whitespace-pre-wrap">
                      {q.body_text}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                    <div className="flex items-center gap-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <FileImage className="h-3.5 w-3.5 text-emeraldOk" /> {imgCount}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <FileVideo className="h-3.5 w-3.5 text-academic" /> {vidCount}
                      </span>
                      <span>
                        Assigned: <strong className="font-mono text-navy">{q.assigned_count}</strong>
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewQuestion(q)}
                        className="btn-secondary !py-1 !px-2.5 !text-xs"
                      >
                        <Eye className="h-3.5 w-3.5" /> Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(q)}
                        className="btn-secondary !py-1 !px-2.5 !text-xs"
                      >
                        <Edit3 className="h-3.5 w-3.5" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(q)}
                        className="rounded border border-red-200 bg-red-50 p-1.5 text-crimsonErr hover:bg-red-100"
                        title="Delete Question"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Question Modal */}
      <Modal
        open={modalOpen}
        onClose={() => !saving && setModalOpen(false)}
        title={editing ? `Edit Question #${editing.id}` : 'Add New Question'}
        subtitle="Use triple backticks (```python ... ```) inside the statement for formatted code blocks."
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="sm:col-span-2">
              <label className="form-label">Question Title</label>
              <input
                type="text"
                required
                className="form-input"
                placeholder="e.g. Binary Search Tree Traversal Implementation"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>
            <div>
              <label className="form-label">Category / Batch Tag</label>
              <input
                type="text"
                required
                list="qTags"
                className="form-input font-mono"
                placeholder="ALL or Batch-1"
                value={form.category_tag}
                onChange={(e) => setForm({ ...form, category_tag: e.target.value })}
              />
              <datalist id="qTags">
                <option value="ALL" />
                {tags.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </div>
          </div>

          <div>
            <label className="form-label">Question Statement</label>
            <textarea
              required
              rows={7}
              className="form-input font-mono text-xs leading-relaxed"
              placeholder="Write clear problem instructions, sample input/output, and expected submission format..."
              value={form.body_text}
              onChange={(e) => setForm({ ...form, body_text: e.target.value })}
            />
          </div>

          {/* Existing Media Attachments */}
          {existingMedia.length > 0 && (
            <div className="space-y-2">
              <div className="form-label">Attached Media ({existingMedia.length})</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {existingMedia.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-borderSubtle bg-slate-50 p-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {m.media_type === 'image' ? (
                        <img
                          src={m.url}
                          alt={m.original_name}
                          className="h-10 w-10 rounded border object-cover bg-white shrink-0"
                        />
                      ) : (
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-academic/10">
                          <FileVideo className="h-5 w-5 text-academic" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-navy truncate">
                          {m.original_name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {formatBytes(m.size_bytes)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveExistingMedia(m.id)}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-crimsonErr"
                      title="Remove attachment"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Upload New Media */}
          <div className="space-y-2">
            <div className="form-label">Attach Images / Videos (Optional)</div>
            <div
              onClick={() => mediaInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                setQueuedMedia((prev) => [...prev, ...Array.from(e.dataTransfer.files || [])]);
              }}
              className="cursor-pointer rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 p-5 text-center hover:border-academic"
            >
              <input
                ref={mediaInputRef}
                type="file"
                multiple
                accept=".png,.jpg,.jpeg,.webp,.gif,.mp4,.webm,.mov,.ogg"
                className="hidden"
                onChange={(e) =>
                  setQueuedMedia((prev) => [...prev, ...Array.from(e.target.files || [])])
                }
              />
              <UploadCloud className="mx-auto h-7 w-7 text-academic mb-1" />
              <div className="text-xs font-semibold text-navy">
                Drop PNG, JPG, WebP, GIF, MP4, or WebM files here, or click to browse
              </div>
            </div>
            {queuedMedia.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {queuedMedia.map((f, i) => (
                  <span
                    key={`${f.name}-${i}`}
                    className="inline-flex items-center gap-1.5 rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs text-navy"
                  >
                    <span className="max-w-[180px] truncate">{f.name}</span>
                    <button
                      type="button"
                      className="text-slate-500 hover:text-crimsonErr"
                      onClick={() => setQueuedMedia((prev) => prev.filter((_, idx) => idx !== i))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            {saving && uploadProgress > 0 && (
              <div className="space-y-1">
                <div className="text-xs text-navy font-mono">Uploading media: {uploadProgress}%</div>
                <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full bg-academic transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-navy cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-navy"
            />
            Question is active and eligible for random batch assignment
          </label>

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
              {saving ? 'Saving...' : editing ? 'Save Question' : 'Add Question'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Preview Modal */}
      <Modal
        open={Boolean(previewQuestion)}
        onClose={() => setPreviewQuestion(null)}
        title={previewQuestion ? `#${previewQuestion.id} — ${previewQuestion.title}` : ''}
        subtitle={previewQuestion ? `Tag: ${previewQuestion.category_tag}` : ''}
        maxWidth="max-w-3xl"
      >
        {previewQuestion && (
          <div className="space-y-4">
            <FormattedStatement text={previewQuestion.body_text} />
            {previewQuestion.media.filter((m) => m.media_type === 'image').length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t">
                {previewQuestion.media
                  .filter((m) => m.media_type === 'image')
                  .map((m) => (
                    <img
                      key={m.id}
                      src={m.url}
                      alt={m.original_name}
                      onClick={() => setLightbox({ src: m.url, name: m.original_name })}
                      className="cursor-zoom-in h-48 w-full object-contain rounded border bg-white p-1"
                    />
                  ))}
              </div>
            )}
            {previewQuestion.media
              .filter((m) => m.media_type === 'video')
              .map((m) => (
                <video
                  key={m.id}
                  controls
                  preload="metadata"
                  src={m.url}
                  className="w-full max-h-[380px] rounded bg-black"
                />
              ))}
          </div>
        )}
      </Modal>

      <ImageLightbox
        src={lightbox?.src}
        name={lightbox?.name}
        onClose={() => setLightbox(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteConfirmed}
        title="Delete Question"
        message={`Delete question #${deleteTarget?.id} ("${deleteTarget?.title}") and all its media attachments?`}
        confirmLabel="Delete"
        danger
        loading={deleting}
      />
    </AdminLayout>
  );
}
