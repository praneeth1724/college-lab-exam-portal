import React, { useEffect, useState } from 'react';
import {
  Download,
  FileCode2,
  FileImage,
  FileText,
  FileVideo,
  FileArchive,
  AlertCircle,
  Loader2,
  Lock,
} from 'lucide-react';
import Modal from './Modal';
import FormattedStatement from './FormattedStatement';
import { api, getApiError, triggerFileDownload } from '../api/client';
import { formatBytes, formatDateTime } from '../utils/timeSync';

function FileIcon({ kind }) {
  switch (kind) {
    case 'image':
      return <FileImage className="h-4 w-4 text-emeraldOk shrink-0" />;
    case 'video':
      return <FileVideo className="h-4 w-4 text-academic shrink-0" />;
    case 'pdf':
      return <FileText className="h-4 w-4 text-crimsonErr shrink-0" />;
    case 'text':
      return <FileCode2 className="h-4 w-4 text-navy shrink-0" />;
    default:
      return <FileArchive className="h-4 w-4 text-slate-500 shrink-0" />;
  }
}

export default function SubmissionInspectorModal({
  open,
  onClose,
  batchId,
  regNumber,
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [selectedFileId, setSelectedFileId] = useState(null);

  const [textContent, setTextContent] = useState('');
  const [textTruncated, setTextTruncated] = useState(false);
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState('');

  useEffect(() => {
    if (!open || !batchId || !regNumber) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setDetail(null);
    setSelectedFileId(null);

    api
      .get(`/admin/batches/${batchId}/students/${encodeURIComponent(regNumber)}/detail`)
      .then((res) => {
        if (cancelled) return;
        setDetail(res.data);
        if (res.data?.submissions?.length > 0) {
          setSelectedFileId(res.data.submissions[0].id);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(getApiError(err, 'Failed to load submission details.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, batchId, regNumber]);

  const selectedFile =
    detail?.submissions?.find((f) => f.id === selectedFileId) || null;

  useEffect(() => {
    if (!selectedFile || selectedFile.preview_kind !== 'text') {
      setTextContent('');
      setTextTruncated(false);
      setTextError('');
      return;
    }

    let cancelled = false;
    setTextLoading(true);
    setTextError('');

    api
      .get(selectedFile.preview_url.replace(/^\/api/, ''), {
        responseType: 'text',
        transformResponse: [(data) => data],
      })
      .then((res) => {
        if (cancelled) return;
        setTextContent(typeof res.data === 'string' ? res.data : String(res.data ?? ''));
        setTextTruncated(String(res.headers?.['x-preview-truncated']) === 'true');
      })
      .catch((err) => {
        if (!cancelled) setTextError(getApiError(err, 'Could not load text preview.'));
      })
      .finally(() => {
        if (!cancelled) setTextLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedFile]);

  const st = detail?.student;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        st
          ? `Submission Inspector — ${st.full_name || st.reg_number}`
          : 'Submission Inspector'
      }
      subtitle={
        st
          ? `Reg No: ${st.reg_number}${st.roll_no ? ` · Roll No: ${st.roll_no}` : ''}${
              st.section ? ` · Section: ${st.section}` : ''
            }${st.bound_ip ? ` · PC IP: ${st.bound_ip}` : ''}`
          : 'Inspecting student submission safely in-browser'
      }
      maxWidth="max-w-5xl"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <div className="text-xs text-slate-500">
            All previews are sandboxed as non-executable read-only content. Use Download for full native viewing.
          </div>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      }
    >
      {loading && (
        <div className="flex items-center justify-center gap-2 py-16 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading student record...
        </div>
      )}

      {!loading && error && (
        <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-crimsonErr">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {!loading && !error && detail && (
        <div className="space-y-4">
          {/* Assigned Question Summary */}
          <div className="rounded-md border border-borderSubtle bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Assigned Question
              </span>
              {detail.question && (
                <span className="rounded bg-navy px-2 py-0.5 text-[11px] font-mono text-white">
                  #{detail.question.id} · {detail.question.category_tag}
                </span>
              )}
            </div>
            {detail.question ? (
              <>
                <h3 className="text-sm font-bold text-navy mb-2">{detail.question.title}</h3>
                <div className="max-h-40 overflow-y-auto pr-2 text-sm">
                  <FormattedStatement text={detail.question.body_text} />
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500 italic">No question was assigned to this student.</p>
            )}
          </div>

          {/* Uploaded Files Inspector */}
          {detail.submissions.length === 0 ? (
            <div className="rounded-md border border-dashed border-slate-300 bg-white py-12 text-center">
              <Lock className="mx-auto h-8 w-8 text-slate-300 mb-2" />
              <p className="text-sm font-medium text-slate-700">No files submitted</p>
              <p className="text-xs text-slate-500 mt-1">
                This student has not uploaded any answer files for {detail.batch?.batch_name}.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* File List */}
              <div className="lg:col-span-4 space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Uploaded Files ({detail.submissions.length})
                </div>
                <div className="space-y-1.5">
                  {detail.submissions.map((f) => {
                    const active = f.id === selectedFile?.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setSelectedFileId(f.id)}
                        className={`w-full rounded-md border p-2.5 text-left transition-colors ${
                          active
                            ? 'border-academic bg-academic-soft'
                            : 'border-borderSubtle bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <FileIcon kind={f.preview_kind} />
                          <span className="text-xs font-semibold text-navy truncate">
                            {f.original_name}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                          <span className="font-mono">{formatBytes(f.size_bytes)}</span>
                          <span className="uppercase">{f.preview_kind}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Safe Preview Area */}
              <div className="lg:col-span-8 flex flex-col rounded-md border border-borderSubtle bg-white overflow-hidden">
                {selectedFile && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borderSubtle bg-slate-50 px-3.5 py-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-navy truncate">
                          {selectedFile.original_name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatBytes(selectedFile.size_bytes)} · Uploaded{' '}
                          {formatDateTime(selectedFile.submitted_at)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => triggerFileDownload(selectedFile.download_url)}
                        className="btn-secondary !py-1.5 !px-3 !text-xs shrink-0"
                      >
                        <Download className="h-3.5 w-3.5" /> Download
                      </button>
                    </div>

                    <div className="p-3 bg-slate-100/60 min-h-[280px] max-h-[480px] overflow-auto flex flex-col justify-center">
                      {selectedFile.preview_kind === 'image' && (
                        <img
                          src={selectedFile.preview_url}
                          alt={selectedFile.original_name}
                          className="mx-auto max-h-[440px] max-w-full rounded border border-borderSubtle object-contain bg-white"
                        />
                      )}

                      {selectedFile.preview_kind === 'video' && (
                        <video
                          controls
                          preload="metadata"
                          src={selectedFile.preview_url}
                          className="mx-auto max-h-[440px] w-full rounded bg-black"
                        />
                      )}

                      {selectedFile.preview_kind === 'pdf' && (
                        <iframe
                          title={selectedFile.original_name}
                          src={selectedFile.preview_url}
                          className="h-[440px] w-full rounded border border-borderSubtle bg-white"
                        />
                      )}

                      {selectedFile.preview_kind === 'text' && (
                        <div className="w-full">
                          {textLoading ? (
                            <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
                              <Loader2 className="h-4 w-4 animate-spin" /> Loading source preview...
                            </div>
                          ) : textError ? (
                            <div className="text-sm text-crimsonErr p-4">{textError}</div>
                          ) : (
                            <>
                              {textTruncated && (
                                <div className="mb-2 rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amberWarn">
                                  Preview truncated to the first 1 MB. Download the file to view full contents.
                                </div>
                              )}
                              <pre className="w-full overflow-x-auto rounded border border-slate-300 bg-slate-900 p-3.5 text-xs font-mono text-slate-100 leading-relaxed whitespace-pre">
                                <code>{textContent}</code>
                              </pre>
                            </>
                          )}
                        </div>
                      )}

                      {selectedFile.preview_kind === 'binary' && (
                        <div className="mx-auto max-w-sm rounded-lg border border-borderSubtle bg-white p-6 text-center shadow-sm">
                          <FileArchive className="mx-auto h-10 w-10 text-academic mb-3" />
                          <h4 className="text-sm font-bold text-navy">
                            Binary / Office Document
                          </h4>
                          <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                            This file format ({selectedFile.original_name}) cannot be safely rendered directly inside the browser. Download it to inspect with its native application.
                          </p>
                          <button
                            type="button"
                            onClick={() => triggerFileDownload(selectedFile.download_url)}
                            className="btn-primary mt-4"
                          >
                            <Download className="h-4 w-4" /> Download to Inspect
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
