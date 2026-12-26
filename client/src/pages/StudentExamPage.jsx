import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  CheckCircle2,
  UploadCloud,
  Trash2,
  File as FileIcon,
  AlertCircle,
  PauseCircle,
  Lock,
  Loader2,
  ZoomIn,
  ShieldCheck,
  User,
  Monitor,
  Clock,
  FileImage,
  FileVideo,
  X,
} from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useApp } from '../context/AppContext';
import { useToast } from '../context/ToastContext';
import {
  applyServerEpoch,
  formatBytes,
  formatDateTime,
  formatTimeOnly,
} from '../utils/timeSync';
import InstitutionalHeader from '../components/InstitutionalHeader';
import CountdownTimer from '../components/CountdownTimer';
import FormattedStatement from '../components/FormattedStatement';
import ImageLightbox from '../components/ImageLightbox';
import ConfirmDialog from '../components/ConfirmDialog';

export default function StudentExamPage() {
  const { institution, student, setStudent, studentBatch, setStudentBatch, refreshStudent } =
    useApp();
  const navigate = useNavigate();
  const toast = useToast();

  const [initializing, setInitializing] = useState(true);
  const [question, setQuestion] = useState(null);
  const [questionLoading, setQuestionLoading] = useState(false);
  const [questionError, setQuestionError] = useState('');

  const [submissions, setSubmissions] = useState([]);
  const [maxFiles, setMaxFiles] = useState(5);
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [dragActive, setDragActive] = useState(false);

  const [lightbox, setLightbox] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const fileInputRef = useRef(null);
  const socketRef = useRef(null);

  const loadSubmissions = useCallback(async () => {
    try {
      const res = await api.get('/student/submissions');
      setSubmissions(res.data?.submissions || []);
      setMaxFiles(res.data?.max_files || 5);
    } catch {
      // handled elsewhere
    }
  }, []);

  const loadQuestion = useCallback(async () => {
    setQuestionLoading(true);
    setQuestionError('');
    try {
      const res = await api.get('/student/question');
      setQuestion(res.data?.question || null);
      if (res.data?.batch) setStudentBatch(res.data.batch);
      if (res.data?.epochMs) applyServerEpoch(res.data.epochMs);
    } catch (err) {
      const status = err?.response?.status;
      const eff = err?.response?.data?.effective_status;
      if (status === 401) {
        toast.error(getApiError(err, 'Session expired. Please sign in again.'));
        setStudent(null);
        navigate('/');
        return;
      }
      if (eff === 'waiting' || eff === 'paused' || eff === 'ended') {
        setStudentBatch((prev) => (prev ? { ...prev, effective_status: eff } : prev));
      } else {
        setQuestionError(getApiError(err, 'Could not load assigned question.'));
      }
    } finally {
      setQuestionLoading(false);
    }
  }, [navigate, setStudent, setStudentBatch, toast]);

  // Initial session hydration
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await refreshStudent();
      if (cancelled) return;
      if (!res.ok) {
        navigate('/');
        return;
      }
      const eff = res.data?.batch?.effective_status;
      if (eff === 'active' || eff === 'ended') {
        await Promise.all([loadQuestion(), loadSubmissions()]);
      } else {
        await loadSubmissions();
      }
      setInitializing(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshStudent, navigate, loadQuestion, loadSubmissions]);

  // Update page title
  useEffect(() => {
    document.title = studentBatch
      ? `${studentBatch.exam_title} — Exam Portal`
      : 'Examination Workspace';
  }, [studentBatch]);

  // Real-time Socket.IO connection for live status changes (+10 Min, Pause, End, Unlock)
  useEffect(() => {
    if (!student?.session_id) return;

    const socket = io({
      withCredentials: true,
      transports: ['websocket', 'polling'],
      auth: { role: 'student' },
    });
    socketRef.current = socket;

    socket.on('batch:updated', (updatedBatch) => {
      if (!updatedBatch) return;
      setStudentBatch((prev) => {
        if (!prev || prev.id !== updatedBatch.id) return prev;
        return updatedBatch;
      });
      if (updatedBatch.effective_status === 'active') {
        loadQuestion();
        loadSubmissions();
      }
    });

    socket.on('session:unlocked', (payload) => {
      toast.warning(
        payload?.message ||
          'Your terminal session was unlocked by the Examiner. Please sign in again.'
      );
      setStudent(null);
      setStudentBatch(null);
      navigate('/');
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [student?.session_id, navigate, loadQuestion, loadSubmissions, setStudent, setStudentBatch, toast]);

  const effectiveStatus = studentBatch?.effective_status || 'waiting';

  const handleTimerExpire = useCallback(async () => {
    const res = await refreshStudent();
    if (!res.ok) {
      navigate('/');
      return;
    }
    const newEff = res.data?.batch?.effective_status;
    if (newEff === 'active') {
      toast.info('The examination has started. Loading your assigned question...');
      await loadQuestion();
    } else if (newEff === 'ended') {
      toast.warning('The examination window has closed. Uploads are now locked.');
      await loadSubmissions();
    }
  }, [refreshStudent, navigate, loadQuestion, loadSubmissions, toast]);

  const handleLogout = async () => {
    try {
      await api.post('/student/logout');
    } catch {
      // ignore
    }
    setStudent(null);
    setStudentBatch(null);
    navigate('/');
  };

  const remainingSlots = Math.max(0, maxFiles - submissions.length);
  const canUpload =
    effectiveStatus === 'active' &&
    remainingSlots > 0 &&
    (submissions.length === 0 || Boolean(studentBatch?.allow_resubmit));

  const addFilesToQueue = (fileList) => {
    setUploadError('');
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    const maxBytes = (studentBatch?.max_upload_mb || 250) * 1024 * 1024;
    const oversized = incoming.find((f) => f.size > maxBytes);
    if (oversized) {
      setUploadError(
        `"${oversized.name}" exceeds the batch limit of ${studentBatch?.max_upload_mb || 250} MB.`
      );
      return;
    }

    setSelectedFiles((prev) => {
      const combined = [...prev, ...incoming];
      if (combined.length > remainingSlots) {
        setUploadError(
          `You can only upload ${remainingSlots} more file(s) (maximum ${maxFiles} total).`
        );
        return combined.slice(0, remainingSlots);
      }
      return combined;
    });
  };

  const handleUploadSubmit = async () => {
    if (selectedFiles.length === 0) return;
    setUploading(true);
    setUploadProgress(0);
    setUploadError('');

    const formData = new FormData();
    for (const file of selectedFiles) {
      formData.append('files', file);
    }

    try {
      const res = await api.post('/student/submissions', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (evt) => {
          if (evt.total) {
            setUploadProgress(Math.round((evt.loaded * 100) / evt.total));
          }
        },
      });
      setSubmissions(res.data?.submissions || []);
      setSelectedFiles([]);
      setUploadProgress(100);
      if (fileInputRef.current) fileInputRef.current.value = '';
      toast.success('Answer file(s) uploaded and recorded successfully.');
    } catch (err) {
      if (err?.response?.status === 401) {
        toast.error(getApiError(err, 'Session invalidated.'));
        navigate('/');
        return;
      }
      setUploadError(getApiError(err, 'Failed to upload answer file(s).'));
      await refreshStudent();
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await api.delete(`/student/submissions/${deleteTarget.id}`);
      setSubmissions(res.data?.submissions || []);
      toast.success(`Removed "${deleteTarget.original_name}".`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(getApiError(err, 'Could not remove file.'));
    } finally {
      setDeleting(false);
    }
  };

  if (initializing) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-slate-600 text-sm font-medium">
          <Loader2 className="h-5 w-5 animate-spin text-navy" />
          Loading Examination Workspace...
        </div>
      </div>
    );
  }

  const images = question?.media?.filter((m) => m.media_type === 'image') || [];
  const videos = question?.media?.filter((m) => m.media_type === 'video') || [];

  const countdownTarget =
    effectiveStatus === 'waiting' ? studentBatch?.start_time : studentBatch?.end_time;
  const countdownLabel =
    effectiveStatus === 'waiting'
      ? 'Starts In'
      : effectiveStatus === 'ended'
        ? 'Closed'
        : 'Time Remaining';

  return (
    <div className="min-h-screen bg-canvas flex flex-col">
      <InstitutionalHeader
        institution={institution}
        batch={studentBatch}
        student={student}
        onLogout={handleLogout}
        countdownTargetIso={countdownTarget}
        countdownLabel={countdownLabel}
        isPaused={effectiveStatus === 'paused'}
        onTimerExpire={handleTimerExpire}
      />

      {/* Persistent Invigilator Identity Verification Bar */}
      {student && (
        <div className="bg-white border-b border-borderSubtle">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs sm:text-sm">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <div className="flex items-center gap-1.5">
                <User className="h-4 w-4 text-academic shrink-0" />
                <span className="text-slate-500 font-medium">Student:</span>
                <span className="font-bold text-navy">
                  {student.full_name || 'Unlisted (Open Mode)'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 font-medium">Reg No:</span>
                <span className="font-mono font-bold text-navy bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 text-xs">
                  {student.reg_number}
                </span>
              </div>
              {student.roll_no && (
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500 font-medium">Roll No:</span>
                  <span className="font-mono font-bold text-navy bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 text-xs">
                    {student.roll_no}
                  </span>
                </div>
              )}
              {student.section && (
                <div className="flex items-center gap-1.5 text-slate-600">
                  <span className="font-medium">Sec:</span>
                  <span className="font-semibold text-navy">{student.section}</span>
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 font-mono">
              <Monitor className="h-3.5 w-3.5 text-emeraldOk" />
              IP Locked: {student.bound_ip}
            </div>
          </div>
        </div>
      )}

      <main className="flex-1 mx-auto w-full max-w-5xl px-4 sm:px-6 py-6 space-y-6">
        {/* PRE-START WAITING LOBBY */}
        {effectiveStatus === 'waiting' && (
          <div className="card p-8 sm:p-10 text-center space-y-6">
            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amberWarn">
                <Clock className="h-3.5 w-3.5" /> Pre-Start Waiting Lobby
              </span>
              <h1 className="text-2xl font-bold text-navy">
                You Are Verified &amp; Checked In
              </h1>
              <p className="text-sm text-slate-600 max-w-lg mx-auto">
                Your attendance has been reported to the Examiner. Your assigned question will appear automatically when the timer reaches <span className="font-mono font-semibold text-navy">00:00:00</span>.
              </p>
            </div>

            <CountdownTimer
              targetIso={studentBatch?.start_time}
              label="Examination Starts In"
              variant="lobby"
              onExpire={handleTimerExpire}
            />

            <div className="mx-auto max-w-xl rounded-md border border-borderSubtle bg-slate-50 p-5 text-left">
              <h2 className="text-xs font-bold uppercase tracking-wider text-navy mb-2.5">
                Laboratory Examination Rules
              </h2>
              <ul className="space-y-2 text-sm text-slate-700 list-disc pl-5">
                <li>
                  Scheduled Window:{' '}
                  <span className="font-mono font-medium">
                    {formatTimeOnly(studentBatch?.start_time)} – {formatTimeOnly(studentBatch?.end_time)}
                  </span>
                </li>
                <li>
                  Your question is randomly assigned and permanently bound to your Registration Number.
                </li>
                <li>
                  Do not switch terminals—your session is locked to IP{' '}
                  <span className="font-mono font-medium">{student?.bound_ip}</span>.
                </li>
                <li>
                  All answer formats are accepted (up to <strong>{maxFiles} files</strong>, max{' '}
                  <strong>{studentBatch?.max_upload_mb} MB</strong> per file).
                </li>
              </ul>
            </div>
          </div>
        )}

        {/* PAUSED NOTICE */}
        {effectiveStatus === 'paused' && (
          <div className="card p-10 text-center space-y-3 border-amber-300 bg-amber-50/40">
            <PauseCircle className="mx-auto h-12 w-12 text-amberWarn" />
            <h1 className="text-xl font-bold text-navy">Examination Paused</h1>
            <p className="text-sm text-slate-700 max-w-md mx-auto">
              The Examiner has temporarily paused this examination session. Questions and file uploads are locked until resumed. Please remain seated.
            </p>
          </div>
        )}

        {/* ENDED / LOCKED BANNER */}
        {effectiveStatus === 'ended' && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-5 flex flex-wrap items-start gap-3">
            <Lock className="h-5 w-5 text-crimsonErr shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-crimsonErr">
                Examination Window Closed — Read-Only Confirmation
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-red-900/90">
                The deadline for <strong>{studentBatch?.batch_name}</strong> has passed. File uploads are permanently locked. Your recorded submission receipt is shown below.
              </p>
            </div>
          </div>
        )}

        {/* ACTIVE (OR ENDED READ-ONLY) QUESTION VIEW */}
        {(effectiveStatus === 'active' || effectiveStatus === 'ended') && (
          <>
            {questionLoading ? (
              <div className="card p-12 text-center text-slate-500">
                <Loader2 className="mx-auto h-6 w-6 animate-spin text-academic mb-2" />
                Assigning and loading your question...
              </div>
            ) : questionError ? (
              <div className="card p-6 border-red-200 bg-red-50 flex items-center gap-3 text-crimsonErr text-sm">
                <AlertCircle className="h-5 w-5 shrink-0" />
                <span>{questionError}</span>
              </div>
            ) : question ? (
              <article className="card overflow-hidden">
                <div className="border-b border-borderSubtle bg-slate-50 px-6 py-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-widest text-academic">
                      Assigned Laboratory Task · Question #{question.id}
                    </div>
                    <h1 className="mt-0.5 text-xl font-bold text-navy leading-snug">
                      {question.title}
                    </h1>
                  </div>
                  <span className="rounded border border-borderSubtle bg-white px-2.5 py-1 text-xs font-mono font-semibold text-slate-600">
                    {question.category_tag}
                  </span>
                </div>

                <div className="p-6 space-y-6">
                  <FormattedStatement text={question.body_text} />

                  {/* Attached Images */}
                  {images.length > 0 && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <FileImage className="h-3.5 w-3.5" /> Reference Diagrams / Images ({images.length})
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {images.map((img) => (
                          <figure
                            key={img.id}
                            className="group relative overflow-hidden rounded-md border border-borderSubtle bg-slate-50"
                          >
                            <button
                              type="button"
                              onClick={() => setLightbox({ src: img.url, name: img.original_name })}
                              className="block w-full text-left focus:outline-none focus:ring-2 focus:ring-academic"
                            >
                              <img
                                src={img.url}
                                alt={img.original_name}
                                className="h-60 w-full object-contain bg-white p-2 transition-transform group-hover:scale-[1.01]"
                              />
                              <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded bg-navy/85 px-2 py-1 text-[11px] font-medium text-white opacity-90 group-hover:opacity-100">
                                <ZoomIn className="h-3.5 w-3.5" /> Zoom
                              </span>
                            </button>
                            <figcaption className="border-t border-borderSubtle px-3 py-1.5 text-xs text-slate-600 truncate">
                              {img.original_name} ({formatBytes(img.size_bytes)})
                            </figcaption>
                          </figure>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Attached Videos (HTTP 206 Range Streamed) */}
                  {videos.length > 0 && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <FileVideo className="h-3.5 w-3.5" /> Reference Video Attachments ({videos.length})
                      </div>
                      <div className="space-y-4">
                        {videos.map((vid) => (
                          <div
                            key={vid.id}
                            className="overflow-hidden rounded-md border border-borderSubtle bg-slate-950"
                          >
                            <video
                              controls
                              preload="metadata"
                              src={vid.url}
                              className="w-full max-h-[460px]"
                            />
                            <div className="bg-slate-50 border-t border-borderSubtle px-3.5 py-2 flex items-center justify-between text-xs text-slate-600">
                              <span className="font-medium truncate pr-4">{vid.original_name}</span>
                              <span className="font-mono shrink-0">{formatBytes(vid.size_bytes)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </article>
            ) : null}

            {/* ANSWER UPLOAD & SUBMISSION RECEIPT */}
            <section className="card overflow-hidden">
              <div className="border-b border-borderSubtle bg-slate-50 px-6 py-3.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-navy">Answer File Submission</h2>
                  <p className="text-xs text-slate-600">
                    All file formats accepted (code, documents, slides, PDFs, images, videos, ZIP archives) · Max{' '}
                    <strong>{studentBatch?.max_upload_mb} MB</strong>/file · Up to{' '}
                    <strong>{maxFiles} files</strong>
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold text-slate-600">
                  {submissions.length} / {maxFiles} Uploaded
                </span>
              </div>

              <div className="p-6 space-y-5">
                {/* Verified Submission Receipt Card */}
                {submissions.length > 0 && (
                  <div className="rounded-lg border border-emerald-300 bg-emerald-50/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200 pb-2.5">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-5 w-5 text-emeraldOk shrink-0" />
                        <span className="text-sm font-bold text-emeraldOk">
                          Submission Recorded
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded bg-emeraldOk px-2 py-0.5 text-[11px] font-semibold text-white">
                        <ShieldCheck className="h-3.5 w-3.5" /> Server Verified
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-emerald-950">
                      <div>
                        <span className="text-emerald-800">Candidate: </span>
                        <strong>{student?.full_name || student?.reg_number}</strong>
                      </div>
                      <div className="font-mono">
                        <span className="text-emerald-800 font-sans">Reg / Roll: </span>
                        <strong>
                          {student?.reg_number}
                          {student?.roll_no ? ` / ${student.roll_no}` : ''}
                        </strong>
                      </div>
                      <div>
                        <span className="text-emerald-800">Batch: </span>
                        <strong>{studentBatch?.batch_name}</strong>
                      </div>
                    </div>

                    <ul className="divide-y divide-emerald-200 rounded-md border border-emerald-200 bg-white">
                      {submissions.map((sub) => (
                        <li
                          key={sub.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileIcon className="h-4 w-4 text-emeraldOk shrink-0" />
                            <div className="min-w-0">
                              <div className="font-semibold text-navy truncate">
                                {sub.original_name}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                {formatBytes(sub.size_bytes)} · Recorded{' '}
                                {formatDateTime(sub.submitted_at)}
                              </div>
                            </div>
                          </div>
                          {effectiveStatus === 'active' && studentBatch?.allow_resubmit && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(sub)}
                              className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-crimsonErr hover:bg-red-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Remove
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Upload Controls */}
                {effectiveStatus === 'active' && canUpload ? (
                  <div className="space-y-4">
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                        addFilesToQueue(e.dataTransfer.files);
                      }}
                      onClick={() => fileInputRef.current?.click()}
                      className={`cursor-pointer rounded-lg border-2 border-dashed p-7 text-center transition-colors ${
                        dragActive
                          ? 'border-academic bg-academic-soft'
                          : 'border-slate-300 bg-slate-50 hover:border-academic hover:bg-academic-soft/40'
                      }`}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => addFilesToQueue(e.target.files)}
                      />
                      <UploadCloud className="mx-auto h-9 w-9 text-academic mb-2" />
                      <p className="text-sm font-semibold text-navy">
                        Drag and drop your answer file(s) here, or click to browse
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {remainingSlots} file slot(s) remaining · Any file extension (.py, .cpp, .java, .docx, .pptx, .xlsx, .pdf, .zip, .png, .mp4, etc.)
                      </p>
                    </div>

                    {uploadError && (
                      <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-crimsonErr">
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        {uploadError}
                      </div>
                    )}

                    {selectedFiles.length > 0 && (
                      <div className="space-y-3">
                        <ul className="divide-y divide-slate-200 rounded-md border border-borderSubtle bg-white">
                          {selectedFiles.map((file, idx) => (
                            <li
                              key={`${file.name}-${idx}`}
                              className="flex items-center justify-between gap-2 px-3.5 py-2 text-sm"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <FileIcon className="h-4 w-4 text-slate-500 shrink-0" />
                                <span className="truncate font-medium text-navy">{file.name}</span>
                                <span className="font-mono text-xs text-slate-500 shrink-0">
                                  ({formatBytes(file.size)})
                                </span>
                              </div>
                              {!uploading && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="text-slate-400 hover:text-crimsonErr"
                                  aria-label={`Remove ${file.name}`}
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>

                        {uploading && (
                          <div className="space-y-1">
                            <div className="flex justify-between text-xs font-medium text-navy">
                              <span>Uploading to lab server...</span>
                              <span className="font-mono">{uploadProgress}%</span>
                            </div>
                            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                              <div
                                className="h-full bg-emeraldOk transition-all duration-150"
                                style={{ width: `${uploadProgress}%` }}
                              />
                            </div>
                          </div>
                        )}

                        <div className="flex justify-end gap-2.5">
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={uploading}
                            onClick={() => {
                              setSelectedFiles([]);
                              if (fileInputRef.current) fileInputRef.current.value = '';
                            }}
                          >
                            Clear Queue
                          </button>
                          <button
                            type="button"
                            className="btn-success"
                            disabled={uploading}
                            onClick={handleUploadSubmit}
                          >
                            {uploading ? (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin" />
                                Uploading ({uploadProgress}%)
                              </>
                            ) : (
                              <>
                                <UploadCloud className="h-4 w-4" />
                                Submit {selectedFiles.length} File{selectedFiles.length > 1 ? 's' : ''}
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : effectiveStatus === 'active' && !canUpload ? (
                  <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                    {submissions.length >= maxFiles
                      ? `Maximum upload limit (${maxFiles} files) reached.${
                          studentBatch?.allow_resubmit
                            ? ' Remove an existing file above to replace it.'
                            : ''
                        }`
                      : 'Resubmissions are disabled for this examination batch. Your submission above is locked.'}
                  </div>
                ) : null}
              </div>
            </section>
          </>
        )}
      </main>

      <ImageLightbox
        src={lightbox?.src}
        name={lightbox?.name}
        onClose={() => setLightbox(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteConfirmed}
        title="Remove Uploaded File"
        message={`Are you sure you want to remove "${deleteTarget?.original_name}" from your submission? You can upload a replacement before the exam timer ends.`}
        confirmLabel="Remove File"
        danger
        loading={deleting}
      />
    </div>
  );
}
