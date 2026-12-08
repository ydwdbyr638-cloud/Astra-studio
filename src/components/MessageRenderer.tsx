import React, { useState } from 'react';
import { Copy, Check } from 'lucide-react';

interface MessageRendererProps {
  content: string;
}

export const MessageRenderer: React.FC<MessageRendererProps> = ({ content }) => {
  const [copiedBlock, setCopiedBlock] = useState<number | null>(null);

  const handleCopyCode = async (code: string, index: number) => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedBlock(index);
    setTimeout(() => setCopiedBlock(null), 1800);
  };

  // Split fenced code blocks ```lang\n...\n```
  const segments = content.split(/(```[\s\S]*?```)/g);

  const renderInline = (text: string) => {
    const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g);
    return parts.map((part, idx) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return (
          <code
            key={idx}
            className="px-1.5 py-0.5 rounded-md bg-slate-900/8 text-slate-900 font-mono text-[13px]"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={idx} className="font-semibold text-slate-950">
            {part.slice(2, -2)}
          </strong>
        );
      }
      const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (linkMatch) {
        return (
          <a
            key={idx}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-slate-900 underline decoration-slate-400/70 underline-offset-2 hover:decoration-slate-900 transition-colors"
          >
            {linkMatch[1]}
          </a>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  return (
    <div className="space-y-2.5 text-[15px] leading-relaxed text-slate-800 break-words">
      {segments.map((segment, segIdx) => {
        if (!segment) return null;

        if (segment.startsWith('```') && segment.endsWith('```')) {
          const inner = segment.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const lang = firstNewline > -1 ? inner.slice(0, firstNewline).trim() : 'code';
          const codeBody = firstNewline > -1 ? inner.slice(firstNewline + 1) : inner;

          return (
            <div
              key={segIdx}
              className="my-2 rounded-2xl overflow-hidden border border-slate-900/10 bg-slate-900/[0.045]"
            >
              <div className="px-4 py-2 border-b border-slate-900/8 flex items-center justify-between text-xs text-slate-600">
                <span className="font-mono font-medium">{lang || 'code'}</span>
                <button
                  type="button"
                  onClick={() => handleCopyCode(codeBody.trim(), segIdx)}
                  className="flex items-center gap-1.5 font-medium text-slate-700 hover:text-slate-950 cursor-pointer transition-colors"
                >
                  {copiedBlock === segIdx ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                      <span className="text-emerald-700">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="p-4 overflow-x-auto text-[13px] leading-relaxed font-mono text-slate-900">
                <code>{codeBody.trimEnd()}</code>
              </pre>
            </div>
          );
        }

        const lines = segment.split('\n');
        return (
          <div key={segIdx} className="space-y-1.5">
            {lines.map((line, lineIdx) => {
              const trimmed = line.trim();
              if (!trimmed) {
                return <div key={lineIdx} className="h-1" />;
              }

              if (trimmed.startsWith('### ')) {
                return (
                  <h4 key={lineIdx} className="text-base font-bold text-slate-950 pt-1">
                    {renderInline(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h3 key={lineIdx} className="text-lg font-bold text-slate-950 pt-1.5">
                    {renderInline(trimmed.slice(3))}
                  </h3>
                );
              }

              if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                return (
                  <div key={lineIdx} className="flex items-start gap-2.5 pl-1">
                    <span className="mt-2 w-1.5 h-1.5 rounded-full bg-slate-500/70 shrink-0" />
                    <span className="flex-1">{renderInline(trimmed.slice(2))}</span>
                  </div>
                );
              }

              const numMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
              if (numMatch) {
                return (
                  <div key={lineIdx} className="flex items-start gap-2.5 pl-1">
                    <span className="font-mono text-xs font-semibold text-slate-600 mt-1 tabular-nums shrink-0">
                      {numMatch[1]}.
                    </span>
                    <span className="flex-1">{renderInline(numMatch[2])}</span>
                  </div>
                );
              }

              return <p key={lineIdx}>{renderInline(line)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
};
