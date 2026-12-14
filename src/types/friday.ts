export type AssistantStatus =
  | 'Idle'
  | 'Listening for "Hey Friday"...'
  | 'Active - Listening to Command...'
  | 'Thinking...'
  | 'Speaking...';

export interface TranscriptMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: string;
  toolUsed?: string[];
  uiOnly?: boolean;
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  start: string;
  end: string;
  isAllDay: boolean;
  location?: string;
  attendees?: string[];
  htmlLink?: string;
  status?: string;
}

export interface GmailMessageItem {
  id: string;
  threadId: string;
  from: string;
  fromName: string;
  subject: string;
  snippet: string;
  date: string;
  isUnread: boolean;
  isImportant: boolean;
}

export type PendingAction =
  | {
      id: string;
      type: 'send_email';
      summary: string;
      payload: {
        to: string;
        subject: string;
        body: string;
        threadId?: string;
      };
    }
  | {
      id: string;
      type: 'create_calendar_event';
      summary: string;
      payload: {
        summary: string;
        startIso: string;
        endIso: string;
        description?: string;
        location?: string;
        attendees?: string[];
        timeZone?: string;
      };
    }
  | {
      id: string;
      type: 'update_calendar_event';
      summary: string;
      payload: {
        eventId: string;
        originalSummary?: string;
        summary?: string;
        startIso?: string;
        endIso?: string;
        description?: string;
        location?: string;
        attendees?: string[];
        timeZone?: string;
      };
    }
  | {
      id: string;
      type: 'delete_calendar_event';
      summary: string;
      payload: {
        eventId: string;
        eventSummary: string;
        startTime?: string;
      };
    };

export interface FridayChatResponse {
  reply: string;
  pendingAction: PendingAction | null;
  workspaceMutated: boolean;
  toolsExecuted: string[];
  needsAuth?: boolean;
}

export interface ElevenLabsSettings {
  apiKey: string;
  voiceId: string;
  useBrowserFallback: boolean;
}
