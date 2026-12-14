import crypto from 'node:crypto';
import type {
  CalendarEventItem,
  GmailMessageItem,
  PendingAction,
} from '../types/friday.ts';

const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';

function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function encodeEmailBase64Url(params: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string;
}): string {
  const safeTo = sanitizeHeader(params.to);
  const safeSubject = sanitizeHeader(params.subject);
  const encodedSubject = `=?UTF-8?B?${Buffer.from(safeSubject, 'utf-8').toString('base64')}?=`;

  const headers = [
    `To: ${safeTo}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
  ];

  if (params.inReplyTo) {
    headers.push(`In-Reply-To: ${sanitizeHeader(params.inReplyTo)}`);
    headers.push(`References: ${sanitizeHeader(params.inReplyTo)}`);
  }

  const raw = `${headers.join('\r\n')}\r\n\r\n${params.body}`;
  return Buffer.from(raw, 'utf-8').toString('base64url');
}

function decodeBase64Url(data?: string): string {
  if (!data) return '';
  try {
    const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(normalized, 'base64').toString('utf-8');
  } catch {
    return '';
  }
}

function extractPlainTextBody(payload: any): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
    }
    for (const part of payload.parts) {
      const nested = extractPlainTextBody(part);
      if (nested) return nested;
    }
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

function parseFromHeader(fromHeader: string): { from: string; fromName: string } {
  const match = fromHeader.match(/^(?:"?([^"<]+)"?\s*)?<?([^<>]+@[^<>]+)>?$/);
  if (match) {
    const name = (match[1] || match[2] || fromHeader).trim();
    const email = (match[2] || fromHeader).trim();
    return { from: email, fromName: name };
  }
  return { from: fromHeader, fromName: fromHeader };
}

async function googleFetch(url: string, accessToken: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (res.status === 204) {
    return { success: true };
  }

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const message = data?.error?.message || `Google API request failed (${res.status})`;
    const err: any = new Error(message);
    err.status = res.status;
    throw err;
  }

  return data;
}

export async function fetchUpcomingCalendarEvents(
  accessToken: string,
  options?: {
    timeMin?: string;
    timeMax?: string;
    query?: string;
    maxResults?: number;
  }
): Promise<CalendarEventItem[]> {
  const now = new Date();
  const timeMin = options?.timeMin || new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).toISOString();
  const defaultMax = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin,
    maxResults: String(options?.maxResults || 15),
  });
  if (options?.timeMax) {
    params.set('timeMax', options.timeMax);
  } else if (!options?.timeMin) {
    params.set('timeMax', defaultMax);
  }
  if (options?.query) {
    params.set('q', options.query);
  }

  const data = await googleFetch(`${CALENDAR_API}/calendars/primary/events?${params.toString()}`, accessToken);
  const items: any[] = data.items || [];

  return items.map((ev) => ({
    id: ev.id,
    summary: ev.summary || '(Untitled event)',
    start: ev.start?.dateTime || ev.start?.date || '',
    end: ev.end?.dateTime || ev.end?.date || '',
    isAllDay: Boolean(ev.start?.date && !ev.start?.dateTime),
    location: ev.location || undefined,
    attendees: Array.isArray(ev.attendees)
      ? ev.attendees.map((a: any) => a.displayName || a.email).filter(Boolean)
      : undefined,
    htmlLink: ev.htmlLink || undefined,
    status: ev.status || undefined,
  }));
}

export async function fetchPriorityEmails(
  accessToken: string,
  options?: {
    query?: string;
    maxResults?: number;
    includeBody?: boolean;
  }
): Promise<(GmailMessageItem & { bodyPreview?: string })[]> {
  const q = options?.query || 'is:unread in:inbox';
  const maxResults = options?.maxResults || 10;
  const listParams = new URLSearchParams({
    q,
    maxResults: String(maxResults),
  });

  const listData = await googleFetch(`${GMAIL_API}/messages?${listParams.toString()}`, accessToken);
  const messages: { id: string; threadId: string }[] = listData.messages || [];
  if (messages.length === 0) return [];

  const format = options?.includeBody ? 'full' : 'metadata';
  const metadataHeaders = ['From', 'Subject', 'Date'];

  const detailed = await Promise.all(
    messages.slice(0, maxResults).map(async (m) => {
      const msgParams = new URLSearchParams({ format });
      if (format === 'metadata') {
        for (const h of metadataHeaders) {
          msgParams.append('metadataHeaders', h);
        }
      }
      const msg = await googleFetch(`${GMAIL_API}/messages/${m.id}?${msgParams.toString()}`, accessToken);
      const headers: { name: string; value: string }[] = msg.payload?.headers || [];
      const getHeader = (name: string) =>
        headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

      const rawFrom = getHeader('From');
      const { from, fromName } = parseFromHeader(rawFrom);
      const labelIds: string[] = msg.labelIds || [];

      const item: GmailMessageItem & { bodyPreview?: string } = {
        id: msg.id,
        threadId: msg.threadId,
        from,
        fromName,
        subject: getHeader('Subject') || '(No subject)',
        snippet: (msg.snippet || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'),
        date: getHeader('Date') || '',
        isUnread: labelIds.includes('UNREAD'),
        isImportant: labelIds.includes('IMPORTANT'),
      };

      if (options?.includeBody) {
        const plain = extractPlainTextBody(msg.payload);
        item.bodyPreview = plain ? plain.slice(0, 1200) : item.snippet;
      }

      return item;
    })
  );

  return detailed;
}

export async function findFreeCalendarSlots(
  accessToken: string,
  params: {
    date: string; // YYYY-MM-DD
    durationMinutes?: number;
    workStartHour?: number;
    workEndHour?: number;
    timeZoneOffset?: string;
  }
): Promise<{ date: string; durationMinutes: number; freeSlots: { start: string; end: string }[] }> {
  const durationMinutes = Math.max(15, params.durationMinutes || 30);
  const workStartHour = params.workStartHour ?? 9;
  const workEndHour = params.workEndHour ?? 18;
  const tzOffset = params.timeZoneOffset || 'Z';

  const dayStart = new Date(`${params.date}T00:00:00${tzOffset}`);
  const dayEnd = new Date(`${params.date}T23:59:59${tzOffset}`);

  if (Number.isNaN(dayStart.getTime())) {
    throw new Error(`Invalid date format "${params.date}". Expected YYYY-MM-DD.`);
  }

  const events = await fetchUpcomingCalendarEvents(accessToken, {
    timeMin: dayStart.toISOString(),
    timeMax: dayEnd.toISOString(),
    maxResults: 50,
  });

  const windowStartMs = new Date(
    `${params.date}T${String(workStartHour).padStart(2, '0')}:00:00${tzOffset}`
  ).getTime();
  const windowEndMs = new Date(
    `${params.date}T${String(workEndHour).padStart(2, '0')}:00:00${tzOffset}`
  ).getTime();

  const busyIntervals = events
    .filter((e) => !e.isAllDay && e.start && e.end)
    .map((e) => ({
      start: new Date(e.start).getTime(),
      end: new Date(e.end).getTime(),
    }))
    .filter((b) => !Number.isNaN(b.start) && !Number.isNaN(b.end))
    .sort((a, b) => a.start - b.start);

  const freeSlots: { start: string; end: string }[] = [];
  let cursor = windowStartMs;
  const durationMs = durationMinutes * 60 * 1000;

  for (const busy of busyIntervals) {
    if (busy.end <= cursor) continue;
    if (busy.start > cursor) {
      const gapEnd = Math.min(busy.start, windowEndMs);
      if (gapEnd - cursor >= durationMs) {
        freeSlots.push({
          start: new Date(cursor).toISOString(),
          end: new Date(gapEnd).toISOString(),
        });
      }
    }
    cursor = Math.max(cursor, busy.end);
    if (cursor >= windowEndMs) break;
  }

  if (cursor < windowEndMs && windowEndMs - cursor >= durationMs) {
    freeSlots.push({
      start: new Date(cursor).toISOString(),
      end: new Date(windowEndMs).toISOString(),
    });
  }

  return { date: params.date, durationMinutes, freeSlots };
}

export async function createGmailDraft(
  accessToken: string,
  params: { to: string; subject: string; body: string; threadId?: string }
) {
  const raw = encodeEmailBase64Url({
    to: params.to,
    subject: params.subject,
    body: params.body,
  });

  const payload: any = { message: { raw } };
  if (params.threadId) {
    payload.message.threadId = params.threadId;
  }

  const res = await googleFetch(`${GMAIL_API}/drafts`, accessToken, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  return {
    success: true,
    draftId: res.id,
    to: params.to,
    subject: params.subject,
  };
}

export async function executePendingAction(
  accessToken: string,
  action: PendingAction
): Promise<{ success: boolean; message: string; details?: any }> {
  switch (action.type) {
    case 'send_email': {
      const { to, subject, body, threadId } = action.payload;
      const raw = encodeEmailBase64Url({ to, subject, body });
      const payload: any = { raw };
      if (threadId) payload.threadId = threadId;

      const sent = await googleFetch(`${GMAIL_API}/messages/send`, accessToken, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      return {
        success: true,
        message: `Email sent to ${to} with subject ${subject}.`,
        details: { messageId: sent.id },
      };
    }

    case 'create_calendar_event': {
      const { summary, startIso, endIso, description, location, attendees, timeZone } = action.payload;
      const eventBody: any = {
        summary,
        start: { dateTime: startIso, ...(timeZone ? { timeZone } : {}) },
        end: { dateTime: endIso, ...(timeZone ? { timeZone } : {}) },
      };
      if (description) eventBody.description = description;
      if (location) eventBody.location = location;
      if (attendees && attendees.length > 0) {
        eventBody.attendees = attendees.map((email) => ({ email }));
      }

      const created = await googleFetch(`${CALENDAR_API}/calendars/primary/events`, accessToken, {
        method: 'POST',
        body: JSON.stringify(eventBody),
      });

      return {
        success: true,
        message: `Scheduled ${created.summary} on your calendar.`,
        details: { eventId: created.id },
      };
    }

    case 'update_calendar_event': {
      const { eventId, summary, startIso, endIso, description, location, attendees, timeZone } = action.payload;
      const patchBody: any = {};
      if (summary !== undefined) patchBody.summary = summary;
      if (description !== undefined) patchBody.description = description;
      if (location !== undefined) patchBody.location = location;
      if (startIso !== undefined) patchBody.start = { dateTime: startIso, ...(timeZone ? { timeZone } : {}) };
      if (endIso !== undefined) patchBody.end = { dateTime: endIso, ...(timeZone ? { timeZone } : {}) };
      if (attendees !== undefined) {
        patchBody.attendees = attendees.map((email) => ({ email }));
      }

      const updated = await googleFetch(
        `${CALENDAR_API}/calendars/primary/events/${encodeURIComponent(eventId)}`,
        accessToken,
        {
          method: 'PATCH',
          body: JSON.stringify(patchBody),
        }
      );

      return {
        success: true,
        message: `Updated ${updated.summary} on your calendar.`,
        details: { eventId: updated.id },
      };
    }

    case 'delete_calendar_event': {
      const { eventId, eventSummary } = action.payload;
      await googleFetch(
        `${CALENDAR_API}/calendars/primary/events/${encodeURIComponent(eventId)}`,
        accessToken,
        {
          method: 'DELETE',
        }
      );

      return {
        success: true,
        message: `Removed ${eventSummary} from your calendar.`,
      };
    }
  }
}

export function buildPendingActionId(): string {
  return crypto.randomUUID();
}
