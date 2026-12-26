import React, { useEffect } from 'react';
import { X, Download } from 'lucide-react';

export default function ImageLightbox({ src, name, onClose }) {
  useEffect(() => {
    if (!src) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [src, onClose]);

  if (!src) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col bg-slate-950/90 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="flex items-center justify-between text-white pb-3">
        <span className="text-sm font-medium truncate pr-4">{name || 'Image Preview'}</span>
        <div className="flex items-center gap-2">
          <a
            href={src}
            download={name || 'image'}
            className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
          >
            <Download className="h-3.5 w-3.5" /> Save
          </a>
          <button
            onClick={onClose}
            className="rounded-md bg-white/10 p-1.5 text-white hover:bg-white/20"
            aria-label="Close lightbox"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>
      <div
        className="flex-1 flex items-center justify-center overflow-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <img
          src={src}
          alt={name || 'Question attachment'}
          className="max-h-[85vh] max-w-full rounded border border-white/15 object-contain shadow-2xl"
        />
      </div>
    </div>
  );
}
