import { useEffect, useRef } from 'react';
import type { TranscriptMessage } from '../types/friday.ts';

interface TranscriptLogProps {
  messages: TranscriptMessage[];
  liveTranscript: string;
}

export function TranscriptLog({ messages, liveTranscript }: TranscriptLogProps) {
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveTranscript]);

  return (
    <div className="flex flex-col flex-1 min-h-[260px] rounded-xl border border-white/10 bg-[#121824] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/8">
        <h2 className="text-sm font-semibold text-slate-100">Conversation Transcript</h2>
        <span className="text-xs text-slate-400 font-mono tabular-nums">
          {messages.length} {messages.length === 1 ? 'entry' : 'entries'}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {messages.length === 0 && !liveTranscript ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4">
            <p className="text-sm text-slate-300 font-medium">Friday is standing by.</p>
            <p className="text-xs text-slate-400 mt-1.5 max-w-sm leading-relaxed">
              Enable Always-On Wake Word and say &ldquo;Hey Friday, what&apos;s on my calendar today?&rdquo;, use Push-to-Talk, or type a request below.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="space-y-1">
              <div className="flex items-center gap-2 text-xs">
                <span
                  className={`font-semibold ${
                    msg.role === 'assistant'
                      ? 'text-sky-300'
                      : msg.role === 'system'
                        ? 'text-amber-300'
                        : 'text-slate-200'
                  }`}
                >
                  {msg.role === 'assistant' ? 'Friday' : msg.role === 'system' ? 'System' : 'You'}
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <time className="text-slate-500 font-mono text-[11px]">{msg.timestamp}</time>
                {msg.toolUsed && msg.toolUsed.length > 0 && (
                  <>
                    <span aria-hidden="true" className="text-slate-600">
                      ·
                    </span>
                    <span className="text-slate-400 text-[11px]">
                      {msg.toolUsed.join(', ').replace(/_/g, ' ')}
                    </span>
                  </>
                )}
              </div>
              <p
                className={`text-sm leading-relaxed ${
                  msg.role === 'assistant'
                    ? 'text-slate-100'
                    : msg.role === 'system'
                      ? 'text-amber-200/90 text-xs'
                      : 'text-slate-300'
                }`}
              >
                {msg.text}
              </p>
            </div>
          ))
        )}

        {liveTranscript && (
          <div className="space-y-1 pt-2 border-t border-white/8">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-amber-300">You (listening)</span>
            </div>
            <p className="text-sm text-amber-100/90 italic">{liveTranscript}</p>
          </div>
        )}

        <div ref={endRef} />
      </div>
    </div>
  );
}
