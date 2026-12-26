import React from 'react';

/**
 * Safely renders question statements preserving line breaks and fenced code blocks (```lang ... ```)
 * using zero external markdown dependencies (100% offline, XSS-safe React nodes).
 */
export default function FormattedStatement({ text }) {
  if (!text) return null;

  const segments = [];
  const regex = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', content: text.slice(lastIndex, match.index) });
    }
    segments.push({
      type: 'code',
      lang: match[1] || '',
      content: match[2].replace(/\r?\n$/, ''),
    });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', content: text.slice(lastIndex) });
  }

  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-slate-800">
      {segments.map((seg, idx) => {
        if (seg.type === 'code') {
          return (
            <div
              key={idx}
              className="overflow-hidden rounded-md border border-slate-300 bg-slate-900 text-slate-100"
            >
              {seg.lang && (
                <div className="border-b border-slate-700 bg-slate-800 px-3 py-1 text-[11px] font-mono uppercase tracking-wider text-slate-300">
                  {seg.lang}
                </div>
              )}
              <pre className="overflow-x-auto p-3.5 text-xs sm:text-sm font-mono leading-relaxed">
                <code>{seg.content}</code>
              </pre>
            </div>
          );
        }

        const parts = seg.content.split(/(`[^`\r\n]+`)/g);
        return (
          <div key={idx} className="whitespace-pre-wrap break-words">
            {parts.map((part, pIdx) => {
              if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
                return (
                  <code
                    key={pIdx}
                    className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[13px] font-semibold text-navy"
                  >
                    {part.slice(1, -1)}
                  </code>
                );
              }
              return <React.Fragment key={pIdx}>{part}</React.Fragment>;
            })}
          </div>
        );
      })}
    </div>
  );
}
