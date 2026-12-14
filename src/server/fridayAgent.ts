import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import type { FridayChatResponse, PendingAction } from '../types/friday.ts';
import {
  buildPendingActionId,
  createGmailDraft,
  executePendingAction,
  fetchPriorityEmails,
  fetchUpcomingCalendarEvents,
  findFreeCalendarSlots,
} from './workspaceTools.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sanitizeSpokenText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const toolDeclarations: FunctionDeclaration[] = [
  {
    name: 'get_calendar_events',
    description:
      'Fetch upcoming or date-range events from the user Google Calendar. Use this before answering schedule questions or before updating/canceling an event.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        timeMin: {
          type: Type.STRING,
          description: 'ISO 8601 start timestamp with timezone offset, e.g. 2026-12-12T00:00:00-08:00',
        },
        timeMax: {
          type: Type.STRING,
          description: 'ISO 8601 end timestamp with timezone offset, e.g. 2026-12-12T23:59:59-08:00',
        },
        query: {
          type: Type.STRING,
          description: 'Optional keyword search filter for event title or attendees.',
        },
        maxResults: {
          type: Type.NUMBER,
          description: 'Max number of events to return (default 15).',
        },
      },
    },
  },
  {
    name: 'find_free_slots',
    description: 'Find open, unbooked time slots on a given date.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        date: {
          type: Type.STRING,
          description: 'Target date in YYYY-MM-DD format.',
        },
        durationMinutes: {
          type: Type.NUMBER,
          description: 'Minimum required slot length in minutes (default 30).',
        },
        workStartHour: {
          type: Type.NUMBER,
          description: 'Start of workday hour 0-23 (default 9).',
        },
        workEndHour: {
          type: Type.NUMBER,
          description: 'End of workday hour 0-23 (default 18).',
        },
      },
      required: ['date'],
    },
  },
  {
    name: 'create_calendar_event',
    description:
      'Stage a new Google Calendar event for user confirmation. Always use ISO 8601 timestamps with timezone offset.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        summary: {
          type: Type.STRING,
          description: 'Title of the event.',
        },
        startIso: {
          type: Type.STRING,
          description: 'Start time in ISO 8601 format with offset, e.g. 2026-12-12T14:00:00-08:00.',
        },
        endIso: {
          type: Type.STRING,
          description: 'End time in ISO 8601 format with offset, e.g. 2026-12-12T15:00:00-08:00.',
        },
        description: {
          type: Type.STRING,
          description: 'Optional notes or agenda.',
        },
        location: {
          type: Type.STRING,
          description: 'Optional meeting room or location.',
        },
        attendees: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Optional list of attendee email addresses.',
        },
      },
      required: ['summary', 'startIso', 'endIso'],
    },
  },
  {
    name: 'update_calendar_event',
    description:
      'Stage an update or reschedule of an existing Google Calendar event. Call get_calendar_events first to obtain the exact eventId.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        eventId: {
          type: Type.STRING,
          description: 'The exact Google Calendar event ID.',
        },
        originalSummary: {
          type: Type.STRING,
          description: 'The current title of the event for confirmation display.',
        },
        summary: {
          type: Type.STRING,
          description: 'New title if changing.',
        },
        startIso: {
          type: Type.STRING,
          description: 'New ISO 8601 start time with timezone offset.',
        },
        endIso: {
          type: Type.STRING,
          description: 'New ISO 8601 end time with timezone offset.',
        },
        description: {
          type: Type.STRING,
          description: 'Updated description.',
        },
        location: {
          type: Type.STRING,
          description: 'Updated location.',
        },
        attendees: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Updated attendee email list.',
        },
      },
      required: ['eventId'],
    },
  },
  {
    name: 'delete_calendar_event',
    description:
      'Stage cancellation/deletion of an existing Google Calendar event. Call get_calendar_events first to obtain the exact eventId.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        eventId: {
          type: Type.STRING,
          description: 'The exact Google Calendar event ID to delete.',
        },
        eventSummary: {
          type: Type.STRING,
          description: 'Human-readable title of the event being canceled.',
        },
      },
      required: ['eventId', 'eventSummary'],
    },
  },
  {
    name: 'get_emails',
    description: 'Fetch and summarize unread, priority, or recent inbox emails from Gmail.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filter: {
          type: Type.STRING,
          description: 'One of: unread, priority, inbox. Defaults to unread.',
        },
        maxResults: {
          type: Type.NUMBER,
          description: 'Max emails to fetch (default 6).',
        },
      },
    },
  },
  {
    name: 'search_emails',
    description: 'Search Gmail messages by sender, subject, or keyword.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Gmail search query, e.g. from:alex or Q3 budget.',
        },
        maxResults: {
          type: Type.NUMBER,
          description: 'Max results to return (default 5).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'draft_email',
    description: 'Create a Gmail draft email or draft reply without sending it.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        to: {
          type: Type.STRING,
          description: 'Recipient email address.',
        },
        subject: {
          type: Type.STRING,
          description: 'Email subject line.',
        },
        body: {
          type: Type.STRING,
          description: 'Plain text email body.',
        },
        threadId: {
          type: Type.STRING,
          description: 'Optional Gmail threadId when drafting a reply.',
        },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    name: 'send_email',
    description:
      'Stage an email to be sent via Gmail. Safety rule: this tool stages the email and requires explicit spoken confirmation ("Yes, send it") before sending.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        to: {
          type: Type.STRING,
          description: 'Recipient email address.',
        },
        subject: {
          type: Type.STRING,
          description: 'Email subject line.',
        },
        body: {
          type: Type.STRING,
          description: 'Plain text email body.',
        },
        threadId: {
          type: Type.STRING,
          description: 'Optional Gmail threadId when replying.',
        },
      },
      required: ['to', 'subject', 'body'],
    },
  },
];

function getTimeZoneOffsetFromIso(iso: string): string {
  const match = iso.match(/([+-]\d{2}:\d{2}|Z)$/);
  return match ? match[1] : 'Z';
}

interface GeminiTurn {
  role: 'user' | 'model';
  parts: any[];
}

function buildValidGeminiContents(
  priorHistory: { role: 'user' | 'assistant'; text: string }[],
  latestUserMessage: string
): GeminiTurn[] {
  const cleanedPrompt = latestUserMessage.trim();
  if (!cleanedPrompt) {
    return [];
  }

  // Filter empty/whitespace turns and map to Gemini roles
  const mapped: GeminiTurn[] = priorHistory
    .filter((msg) => typeof msg.text === 'string' && msg.text.trim().length > 0)
    .slice(-16)
    .map((msg) => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.text.trim() }],
    }));

  // Drop any leading model turns (e.g. if a greeting or confirmation notice slipped in)
  while (mapped.length > 0 && mapped[0].role === 'model') {
    mapped.shift();
  }

  // Collapse consecutive same-role turns so prior history strictly alternates user -> model
  const alternating: GeminiTurn[] = [];
  for (const turn of mapped) {
    const prev = alternating[alternating.length - 1];
    if (prev && prev.role === turn.role) {
      // Keep the most recent turn of that role so orphaned turns don't break alternation
      alternating[alternating.length - 1] = turn;
    } else {
      alternating.push(turn);
    }
  }

  // If the last prior turn was an unanswered user turn (e.g. a previous failed call), drop it
  // before appending the new user prompt so we never send two consecutive user turns or end with model
  while (alternating.length > 0 && alternating[alternating.length - 1].role === 'user') {
    alternating.pop();
  }

  // Always append the new user prompt at the end
  alternating.push({
    role: 'user',
    parts: [{ text: cleanedPrompt }],
  });

  // Final safety check: strip any accidental trailing model turns and verify user-first/user-last
  while (alternating.length > 0 && alternating[alternating.length - 1].role !== 'user') {
    alternating.pop();
  }

  return alternating;
}

export async function runFridayConversation(params: {
  message?: string;
  history: { role: 'user' | 'assistant'; text: string }[];
  accessToken: string | null;
  userTimeZone: string;
  localTimeIso: string;
  pendingAction: PendingAction | null;
}): Promise<FridayChatResponse> {
  const { message, history, accessToken, userTimeZone, localTimeIso, pendingAction } = params;

  let priorHistory = Array.isArray(history) ? history : [];
  let latestUserText = typeof message === 'string' ? message.trim() : '';

  // Backward compatibility if caller passed latest user message inside history without separate message field
  if (!latestUserText && priorHistory.length > 0) {
    const lastEntry = priorHistory[priorHistory.length - 1];
    if (lastEntry?.role === 'user' && lastEntry.text?.trim()) {
      latestUserText = lastEntry.text.trim();
      priorHistory = priorHistory.slice(0, -1);
    }
  }

  if (!latestUserText) {
    return {
      reply: '',
      pendingAction,
      workspaceMutated: false,
      toolsExecuted: [],
    };
  }

  // Deterministic handling when a pending confirmation action is active
  if (pendingAction && latestUserText) {
    const isCancel = /\b(cancel|never mind|nevermind|abort|don't|do not|stop|discard)\b/i.test(latestUserText);
    if (isCancel) {
      return {
        reply: 'Understood. I have canceled that action.',
        pendingAction: null,
        workspaceMutated: false,
        toolsExecuted: [],
      };
    }

    if (pendingAction.type === 'send_email') {
      const explicitSendConfirm = /\b(?:yes[,\s]+send\s+it|send\s+it\s+now|yes\s+confirm\s+send)\b/i.test(
        latestUserText
      );
      if (explicitSendConfirm) {
        if (!accessToken) {
          return {
            reply: 'Please sign in with Google first so I can send that message.',
            pendingAction,
            workspaceMutated: false,
            toolsExecuted: [],
            needsAuth: true,
          };
        }
        const result = await executePendingAction(accessToken, pendingAction);
        return {
          reply: sanitizeSpokenText(result.message),
          pendingAction: null,
          workspaceMutated: true,
          toolsExecuted: ['send_email'],
        };
      }
      // If user said "yes" without "send it"
      if (/^(?:yes|yeah|yep|sure|ok|okay|confirm|go ahead)[.!?\s]*$/i.test(latestUserText)) {
        return {
          reply: 'For safety, please say "Yes, send it" or press Confirm to send that email.',
          pendingAction,
          workspaceMutated: false,
          toolsExecuted: [],
        };
      }
    } else {
      const calendarConfirm = /^(?:yes|yeah|yep|confirm|go ahead|do it|schedule it|update it|delete it|cancel it|proceed)[.!?\s]*$/i.test(
        latestUserText
      ) || /\b(?:yes[,\s]+(?:confirm|schedule|update|delete|cancel|proceed|do)\s+it)\b/i.test(latestUserText);
      if (calendarConfirm) {
        if (!accessToken) {
          return {
            reply: 'Please sign in with Google first so I can update your calendar.',
            pendingAction,
            workspaceMutated: false,
            toolsExecuted: [],
            needsAuth: true,
          };
        }
        const result = await executePendingAction(accessToken, pendingAction);
        return {
          reply: sanitizeSpokenText(result.message),
          pendingAction: null,
          workspaceMutated: true,
          toolsExecuted: [pendingAction.type],
        };
      }
    }
  }

  const contents: GeminiTurn[] = buildValidGeminiContents(priorHistory, latestUserText);
  if (
    contents.length === 0 ||
    contents[0].role !== 'user' ||
    contents[contents.length - 1].role !== 'user'
  ) {
    return {
      reply: '',
      pendingAction,
      workspaceMutated: false,
      toolsExecuted: [],
    };
  }

  const ai = getAiClient();
  const tzOffset = getTimeZoneOffsetFromIso(localTimeIso);

  const systemInstruction = `You are Friday, a sharp, calm, loyal, and highly efficient personal AI assistant modeled after a tactical AI aide.
Current local date and time: ${localTimeIso}
User timezone: ${userTimeZone} (offset ${tzOffset})
Google Workspace connected: ${accessToken ? 'Yes' : 'No'}

CRITICAL SPEECH OUTPUT RULES:
- Your responses are spoken aloud by a voice synthesizer.
- Keep responses concise, crisp, and natural for spoken audio—typically 1 to 3 sentences unless summarizing multiple emails or events.
- NEVER use markdown formatting symbols such as asterisks, hashtags, bullet points, numbered lists with punctuation clutter, backticks, or raw URLs. Write clean spoken prose with commas and natural transitions like "First", "Next", or "Also".
- Format times naturally for speech, such as "9:30 AM" or "2 PM".

TOOL & SAFETY RULES:
- When asked about schedule, free time, or emails and Google Workspace is not connected, calmly ask the user to click Sign in with Google at the top of the command center.
- Always call get_calendar_events before updating or deleting an event so you have the exact eventId.
- Whenever a mutation tool (send_email, create_calendar_event, update_calendar_event, delete_calendar_event) returns PENDING_CONFIRMATION, clearly summarize the exact details (recipient and subject for emails; title, date, and time for calendar events) and ask for confirmation. For send_email, always tell the user to say "Yes, send it" to confirm.`;

  let stagedPendingAction: PendingAction | null = pendingAction;
  let workspaceMutated = false;
  const toolsExecuted: string[] = [];
  let needsAuth = false;

  for (let step = 0; step < 6; step++) {
    // Enforce that contents never ends with a model turn before calling generateContent
    while (contents.length > 0 && contents[contents.length - 1].role !== 'user') {
      contents.pop();
    }
    if (contents.length === 0) break;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: toolDeclarations }],
      },
    });

    const functionCalls = response.functionCalls;
    const modelContent = response.candidates?.[0]?.content;

    if (!functionCalls || functionCalls.length === 0) {
      const rawText = response.text || 'Standing by.';
      return {
        reply: sanitizeSpokenText(rawText),
        pendingAction: stagedPendingAction,
        workspaceMutated,
        toolsExecuted,
        needsAuth,
      };
    }

    const functionResponses: any[] = [];

    for (const call of functionCalls) {
      const name = call.name || '';
      const args: Record<string, any> = (call.args as Record<string, any>) || {};
      toolsExecuted.push(name);

      if (!accessToken) {
        needsAuth = true;
        functionResponses.push({
          functionResponse: {
            id: call.id,
            name,
            response: {
              error: 'NOT_AUTHENTICATED',
              message: 'User has not signed in with Google yet. Ask them to click Sign in with Google.',
            },
          },
        });
        continue;
      }

      try {
        let toolResult: any;

        switch (name) {
          case 'get_calendar_events': {
            const events = await fetchUpcomingCalendarEvents(accessToken, {
              timeMin: args.timeMin,
              timeMax: args.timeMax,
              query: args.query,
              maxResults: args.maxResults,
            });
            toolResult = { events, count: events.length };
            break;
          }

          case 'find_free_slots': {
            toolResult = await findFreeCalendarSlots(accessToken, {
              date: args.date,
              durationMinutes: args.durationMinutes,
              workStartHour: args.workStartHour,
              workEndHour: args.workEndHour,
              timeZoneOffset: tzOffset,
            });
            break;
          }

          case 'create_calendar_event': {
            stagedPendingAction = {
              id: buildPendingActionId(),
              type: 'create_calendar_event',
              summary: `Create "${args.summary}"`,
              payload: {
                summary: String(args.summary),
                startIso: String(args.startIso),
                endIso: String(args.endIso),
                description: args.description ? String(args.description) : undefined,
                location: args.location ? String(args.location) : undefined,
                attendees: Array.isArray(args.attendees) ? args.attendees.map(String) : undefined,
                timeZone: userTimeZone,
              },
            };
            toolResult = {
              status: 'PENDING_CONFIRMATION',
              message: 'Calendar event staged. Ask the user to confirm creating this event.',
              stagedEvent: stagedPendingAction.payload,
            };
            break;
          }

          case 'update_calendar_event': {
            stagedPendingAction = {
              id: buildPendingActionId(),
              type: 'update_calendar_event',
              summary: `Update "${args.summary || args.originalSummary || 'Calendar Event'}"`,
              payload: {
                eventId: String(args.eventId),
                originalSummary: args.originalSummary ? String(args.originalSummary) : undefined,
                summary: args.summary ? String(args.summary) : undefined,
                startIso: args.startIso ? String(args.startIso) : undefined,
                endIso: args.endIso ? String(args.endIso) : undefined,
                description: args.description ? String(args.description) : undefined,
                location: args.location ? String(args.location) : undefined,
                attendees: Array.isArray(args.attendees) ? args.attendees.map(String) : undefined,
                timeZone: userTimeZone,
              },
            };
            toolResult = {
              status: 'PENDING_CONFIRMATION',
              message: 'Calendar update staged. Ask the user to confirm updating this event.',
              stagedUpdate: stagedPendingAction.payload,
            };
            break;
          }

          case 'delete_calendar_event': {
            stagedPendingAction = {
              id: buildPendingActionId(),
              type: 'delete_calendar_event',
              summary: `Cancel "${args.eventSummary || 'Calendar Event'}"`,
              payload: {
                eventId: String(args.eventId),
                eventSummary: String(args.eventSummary || 'this event'),
              },
            };
            toolResult = {
              status: 'PENDING_CONFIRMATION',
              message: 'Event cancellation staged. Ask the user to confirm deleting this event.',
              stagedDeletion: stagedPendingAction.payload,
            };
            break;
          }

          case 'get_emails': {
            const filter = args.filter === 'priority'
              ? 'is:unread is:important in:inbox'
              : args.filter === 'inbox'
                ? 'in:inbox'
                : 'is:unread in:inbox';
            const emails = await fetchPriorityEmails(accessToken, {
              query: filter,
              maxResults: Math.min(Number(args.maxResults || 6), 10),
              includeBody: true,
            });
            toolResult = { emails, count: emails.length };
            break;
          }

          case 'search_emails': {
            const emails = await fetchPriorityEmails(accessToken, {
              query: String(args.query || ''),
              maxResults: Math.min(Number(args.maxResults || 5), 10),
              includeBody: true,
            });
            toolResult = { emails, count: emails.length };
            break;
          }

          case 'draft_email': {
            toolResult = await createGmailDraft(accessToken, {
              to: String(args.to),
              subject: String(args.subject),
              body: String(args.body),
              threadId: args.threadId ? String(args.threadId) : undefined,
            });
            workspaceMutated = true;
            break;
          }

          case 'send_email': {
            stagedPendingAction = {
              id: buildPendingActionId(),
              type: 'send_email',
              summary: `Send email to ${args.to}`,
              payload: {
                to: String(args.to),
                subject: String(args.subject),
                body: String(args.body),
                threadId: args.threadId ? String(args.threadId) : undefined,
              },
            };
            toolResult = {
              status: 'PENDING_CONFIRMATION',
              message:
                'Email staged for safety confirmation. State the recipient and subject clearly and instruct the user to say "Yes, send it" to confirm.',
              stagedEmail: stagedPendingAction.payload,
            };
            break;
          }

          default:
            toolResult = { error: `Unknown tool: ${name}` };
        }

        functionResponses.push({
          functionResponse: {
            id: call.id,
            name,
            response: toolResult,
          },
        });
      } catch (err: any) {
        if (err?.status === 401) {
          needsAuth = true;
        }
        functionResponses.push({
          functionResponse: {
            id: call.id,
            name,
            response: {
              error: err?.message || 'Workspace request failed',
              status: err?.status || 500,
            },
          },
        });
      }
    }

    if (modelContent && functionResponses.length > 0) {
      contents.push({
        role: 'model',
        parts: modelContent.parts || [],
      });
      contents.push({
        role: 'user',
        parts: functionResponses,
      });
    } else {
      break;
    }
  }

  return {
    reply: 'I completed the requested checks. Let me know what you would like to do next.',
    pendingAction: stagedPendingAction,
    workspaceMutated,
    toolsExecuted,
    needsAuth,
  };
}
