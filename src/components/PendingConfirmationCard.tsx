import { Calendar, Mail, Check, X } from 'lucide-react';
import type { PendingAction } from '../types/friday.ts';

interface PendingConfirmationCardProps {
  action: PendingAction;
  isBusy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function formatIsoTime(iso?: string): string {
  if (!iso) return 'Not specified';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function PendingConfirmationCard({
  action,
  isBusy,
  onConfirm,
  onCancel,
}: PendingConfirmationCardProps) {
  const isEmail = action.type === 'send_email';

  return (
    <div
      role="alertdialog"
      aria-labelledby="pending-action-title"
      className="rounded-xl border border-amber-400/35 bg-[#151A24] p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-amber-500/15 text-amber-300">
            {isEmail ? <Mail className="w-4 h-4" /> : <Calendar className="w-4 h-4" />}
          </div>
          <div>
            <h3 id="pending-action-title" className="text-sm font-semibold text-slate-100">
              {isEmail ? 'Confirm Outgoing Email' : 'Confirm Calendar Update'}
            </h3>
            <p className="text-xs text-slate-400">
              {isEmail
                ? 'Say "Yes, send it" or click Confirm below to send.'
                : 'Say "Confirm" or click Confirm below to apply this change.'}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-3 pt-3 border-t border-white/10 text-xs space-y-1.5 text-slate-300">
        {action.type === 'send_email' && (
          <>
            <div className="flex gap-2">
              <span className="text-slate-400 w-16 shrink-0">To</span>
              <span className="font-mono text-slate-100 break-all">{action.payload.to}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-slate-400 w-16 shrink-0">Subject</span>
              <span className="font-medium text-slate-100">{action.payload.subject}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-slate-400 w-16 shrink-0">Body</span>
              <p className="text-slate-300 whitespace-pre-wrap line-clamp-4">{action.payload.body}</p>
            </div>
          </>
        )}

        {action.type === 'create_calendar_event' && (
          <>
            <div className="flex gap-2">
              <span className="text-slate-400 w-16 shrink-0">Event</span>
              <span className="font-medium text-slate-100">{action.payload.summary}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-slate-400 w-16 shrink-0">Starts</span>
              <span className="font-mono text-slate-200">{formatIsoTime(action.payload.startIso)}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-slate-400 w-16 shrink-0">Ends</span>
              <span className="font-mono text-slate-200">{formatIsoTime(action.payload.endIso)}</span>
            </div>
            {action.payload.attendees && action.payload.attendees.length > 0 && (
              <div className="flex gap-2">
                <span className="text-slate-400 w-16 shrink-0">Guests</span>
                <span className="text-slate-200">{action.payload.attendees.join(', ')}</span>
              </div>
            )}
          </>
        )}

        {action.type === 'update_calendar_event' && (
          <>
            <div className="flex gap-2">
              <span className="text-slate-400 w-16 shrink-0">Event</span>
              <span className="font-medium text-slate-100">
                {action.payload.summary || action.payload.originalSummary || action.payload.eventId}
              </span>
            </div>
            {action.payload.startIso && (
              <div className="flex gap-2">
                <span className="text-slate-400 w-16 shrink-0">New Start</span>
                <span className="font-mono text-slate-200">{formatIsoTime(action.payload.startIso)}</span>
              </div>
            )}
            {action.payload.endIso && (
              <div className="flex gap-2">
                <span className="text-slate-400 w-16 shrink-0">New End</span>
                <span className="font-mono text-slate-200">{formatIsoTime(action.payload.endIso)}</span>
              </div>
            )}
          </>
        )}

        {action.type === 'delete_calendar_event' && (
          <div className="flex gap-2">
            <span className="text-slate-400 w-16 shrink-0">Cancel</span>
            <span className="font-medium text-rose-200">{action.payload.eventSummary}</span>
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center justify-end gap-2.5">
        <button
          type="button"
          disabled={isBusy}
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-white/12 bg-transparent text-xs font-medium text-slate-300 hover:bg-white/5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <X className="w-3.5 h-3.5" />
          Cancel
        </button>
        <button
          type="button"
          disabled={isBusy}
          onClick={onConfirm}
          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-amber-400 text-xs font-semibold text-slate-950 hover:bg-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <Check className="w-3.5 h-3.5" />
          {isEmail ? 'Confirm & Send' : 'Confirm'}
        </button>
      </div>
    </div>
  );
}
