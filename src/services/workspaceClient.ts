import type {
  CalendarEventItem,
  FridayChatResponse,
  GmailMessageItem,
  PendingAction,
} from '../types/friday.ts';

function getLocalTimeIsoWithOffset(): string {
  const now = new Date();
  const offsetMin = -now.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const hh = String(Math.floor(absMin / 60)).padStart(2, '0');
  const mm = String(absMin % 60).padStart(2, '0');
  const pad = (n: number) => String(n).padStart(2, '0');

  return (
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}${sign}${hh}:${mm}`
  );
}

export async function fetchScheduleEvents(accessToken: string): Promise<CalendarEventItem[]> {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
  const endWindow = new Date(startOfDay.getTime() + 3 * 24 * 60 * 60 * 1000);

  const params = new URLSearchParams({
    timeMin: startOfDay.toISOString(),
    timeMax: endWindow.toISOString(),
  });

  const res = await fetch(`/api/workspace/calendar?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401) {
    const err: any = new Error('Google session expired. Please sign in again.');
    err.status = 401;
    throw err;
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load calendar events.');
  }
  return data.events || [];
}

export async function fetchInboxMessages(accessToken: string): Promise<GmailMessageItem[]> {
  const res = await fetch('/api/workspace/gmail', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401) {
    const err: any = new Error('Google session expired. Please sign in again.');
    err.status = 401;
    throw err;
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to load unread emails.');
  }
  return data.messages || [];
}

export async function confirmWorkspaceAction(
  accessToken: string,
  action: PendingAction,
  decision: 'confirm' | 'cancel'
): Promise<{ success: boolean; message: string; canceled?: boolean }> {
  const res = await fetch('/api/workspace/confirm', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ action, decision }),
  });

  const data = await res.json();
  if (!res.ok) {
    const err: any = new Error(data.error || 'Failed to process action.');
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function sendFridayMessage(params: {
  message: string;
  history: { role: 'user' | 'assistant'; text: string }[];
  accessToken: string | null;
  pendingAction: PendingAction | null;
}): Promise<FridayChatResponse> {
  const trimmedMessage = params.message.trim();
  if (!trimmedMessage) {
    throw new Error('Cannot send an empty message.');
  }

  const userTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles';
  const localTimeIso = getLocalTimeIsoWithOffset();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.accessToken) {
    headers.Authorization = `Bearer ${params.accessToken}`;
  }

  const res = await fetch('/api/friday/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: trimmedMessage,
      history: params.history,
      userTimeZone,
      localTimeIso,
      pendingAction: params.pendingAction,
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to reach Friday.');
  }
  return data;
}
