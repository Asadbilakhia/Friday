import { Calendar, RefreshCw, MapPin, Users } from 'lucide-react';
import type { CalendarEventItem } from '../types/friday.ts';

interface ScheduleCardProps {
  events: CalendarEventItem[];
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSignIn: () => void;
}

function formatEventTimeRange(ev: CalendarEventItem): string {
  if (ev.isAllDay) return 'All day';
  const start = new Date(ev.start);
  const end = new Date(ev.end);
  if (Number.isNaN(start.getTime())) return ev.start;

  const today = new Date();
  const isToday =
    start.getFullYear() === today.getFullYear() &&
    start.getMonth() === today.getMonth() &&
    start.getDate() === today.getDate();

  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const isTomorrow =
    start.getFullYear() === tomorrow.getFullYear() &&
    start.getMonth() === tomorrow.getMonth() &&
    start.getDate() === tomorrow.getDate();

  const dayPrefix = isToday
    ? ''
    : isTomorrow
      ? 'Tomorrow · '
      : `${start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · `;

  const startStr = start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const endStr = !Number.isNaN(end.getTime())
    ? end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : '';

  return endStr ? `${dayPrefix}${startStr} – ${endStr}` : `${dayPrefix}${startStr}`;
}

export function ScheduleCard({
  events,
  isAuthenticated,
  isLoading,
  error,
  onRefresh,
  onSignIn,
}: ScheduleCardProps) {
  return (
    <aside className="flex flex-col h-full rounded-xl border border-white/10 bg-[#121824] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/8">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-sky-400" />
          <h2 className="text-sm font-semibold text-slate-100">Today&apos;s Schedule</h2>
        </div>
        {isAuthenticated && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-40"
            aria-label="Refresh schedule"
            title="Refresh schedule"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-white/8">
        {!isAuthenticated ? (
          <div className="p-5 text-center flex flex-col items-center justify-center h-full min-h-[220px]">
            <p className="text-sm font-medium text-slate-200">Calendar not connected</p>
            <p className="text-xs text-slate-400 mt-1 mb-4 max-w-[240px] leading-relaxed">
              Sign in with Google to view your upcoming meetings and manage your schedule by voice.
            </p>
            <button
              type="button"
              onClick={onSignIn}
              className="h-9 px-4 rounded-lg bg-white/10 border border-white/12 text-xs font-medium text-slate-100 hover:bg-white/15 transition-colors cursor-pointer"
            >
              Connect Google Calendar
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
        ) : isLoading && events.length === 0 ? (
          <div className="p-4 space-y-3">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="space-y-1.5 animate-pulse">
                <div className="h-3 w-28 bg-white/8 rounded" />
                <div className="h-4 w-44 bg-white/10 rounded" />
              </div>
            ))}
          </div>
        ) : events.length === 0 ? (
          <div className="p-6 text-center flex flex-col items-center justify-center h-full min-h-[220px]">
            <p className="text-sm font-medium text-slate-200">Schedule clear</p>
            <p className="text-xs text-slate-400 mt-1">
              No upcoming events in the next 72 hours.
            </p>
          </div>
        ) : (
          events.map((ev) => (
            <div key={ev.id} className="px-4 py-3 hover:bg-white/[0.025] transition-colors">
              <div className="text-xs font-mono text-sky-300/90 tabular-nums">
                {formatEventTimeRange(ev)}
              </div>
              <div className="text-sm font-medium text-slate-100 mt-0.5 leading-snug">
                {ev.summary}
              </div>
              {(ev.location || (ev.attendees && ev.attendees.length > 0)) && (
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                  {ev.location && (
                    <span className="inline-flex items-center gap-1 truncate max-w-[200px]">
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span className="truncate">{ev.location}</span>
                    </span>
                  )}
                  {ev.attendees && ev.attendees.length > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3 h-3 shrink-0" />
                      <span>{ev.attendees.length}</span>
                    </span>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
