import { Mail, RefreshCw } from 'lucide-react';
import type { GmailMessageItem } from '../types/friday.ts';

interface InboxCardProps {
  messages: GmailMessageItem[];
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSignIn: () => void;
  onAskAboutEmail: (email: GmailMessageItem) => void;
}

function formatEmailDate(rawDate: string): string {
  if (!rawDate) return '';
  const d = new Date(rawDate);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  return sameDay
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function InboxCard({
  messages,
  isAuthenticated,
  isLoading,
  error,
  onRefresh,
  onSignIn,
  onAskAboutEmail,
}: InboxCardProps) {
  return (
    <aside className="flex flex-col h-full rounded-xl border border-white/10 bg-[#121824] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/8">
        <div className="flex items-center gap-2">
          <Mail className="w-4 h-4 text-sky-400" />
          <h2 className="text-sm font-semibold text-slate-100">Priority Inbox</h2>
        </div>
        {isAuthenticated && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-40"
            aria-label="Refresh inbox"
            title="Refresh inbox"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-white/8">
        {!isAuthenticated ? (
          <div className="p-5 text-center flex flex-col items-center justify-center h-full min-h-[220px]">
            <p className="text-sm font-medium text-slate-200">Gmail not connected</p>
            <p className="text-xs text-slate-400 mt-1 mb-4 max-w-[240px] leading-relaxed">
              Sign in with Google to surface unread messages and draft or send replies with Friday.
            </p>
            <button
              type="button"
              onClick={onSignIn}
              className="h-9 px-4 rounded-lg bg-white/10 border border-white/12 text-xs font-medium text-slate-100 hover:bg-white/15 transition-colors cursor-pointer"
            >
              Connect Gmail
            </button>
          </div>
        ) : error ? (
          <div className="p-4 text-xs text-rose-300 space-y-2">
            <p>{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="underline text-slate-300 hover:text-white cursor-pointer"
            >
              Try again
            </button>
          </div>
        ) : isLoading && messages.length === 0 ? (
          <div className="p-4 space-y-3">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="space-y-1.5 animate-pulse">
                <div className="h-3 w-24 bg-white/8 rounded" />
                <div className="h-4 w-48 bg-white/10 rounded" />
                <div className="h-3 w-full bg-white/6 rounded" />
              </div>
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="p-6 text-center flex flex-col items-center justify-center h-full min-h-[220px]">
            <p className="text-sm font-medium text-slate-200">Inbox clear</p>
            <p className="text-xs text-slate-400 mt-1">
              No unread messages waiting in your primary inbox.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <button
              key={msg.id}
              type="button"
              onClick={() => onAskAboutEmail(msg)}
              className="w-full text-left px-4 py-3 hover:bg-white/[0.03] transition-colors cursor-pointer block"
              title="Ask Friday to summarize this email"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-200 truncate">
                  {msg.fromName}
                </span>
                <time className="text-slate-400 font-mono text-[11px] shrink-0">
                  {formatEmailDate(msg.date)}
                </time>
              </div>
              <div className="text-sm font-medium text-sky-200/95 mt-0.5 truncate">
                {msg.subject}
              </div>
              <p className="text-xs text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                {msg.snippet}
              </p>
            </button>
          ))
        )}
      </div>
    </aside>
  );
}
