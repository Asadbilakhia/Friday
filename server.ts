import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runFridayConversation } from './src/server/fridayAgent.ts';
import {
  executePendingAction,
  fetchPriorityEmails,
  fetchUpcomingCalendarEvents,
} from './src/server/workspaceTools.ts';
import type { PendingAction } from './src/types/friday.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token || null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/workspace/calendar', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authorization Bearer token required' });
      return;
    }

    try {
      const timeMin = typeof req.query.timeMin === 'string' ? req.query.timeMin : undefined;
      const timeMax = typeof req.query.timeMax === 'string' ? req.query.timeMax : undefined;
      const events = await fetchUpcomingCalendarEvents(token, {
        timeMin,
        timeMax,
        maxResults: 12,
      });
      res.json({ events });
    } catch (err: any) {
      const status = err?.status === 401 ? 401 : 500;
      res.status(status).json({ error: err?.message || 'Failed to fetch calendar events' });
    }
  });

  app.get('/api/workspace/gmail', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authorization Bearer token required' });
      return;
    }

    try {
      const messages = await fetchPriorityEmails(token, {
        query: 'is:unread in:inbox',
        maxResults: 10,
        includeBody: false,
      });
      res.json({ messages });
    } catch (err: any) {
      const status = err?.status === 401 ? 401 : 500;
      res.status(status).json({ error: err?.message || 'Failed to fetch unread emails' });
    }
  });

  app.post('/api/workspace/confirm', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authorization Bearer token required' });
      return;
    }

    const { action, decision } = req.body as {
      action?: PendingAction;
      decision?: 'confirm' | 'cancel';
    };

    if (!action || !action.type || !action.payload) {
      res.status(400).json({ error: 'Invalid pending action payload' });
      return;
    }

    if (decision === 'cancel') {
      res.json({
        success: true,
        canceled: true,
        message: 'Action canceled.',
      });
      return;
    }

    try {
      const result = await executePendingAction(token, action);
      res.json(result);
    } catch (err: any) {
      const status = err?.status === 401 ? 401 : 500;
      res.status(status).json({ error: err?.message || 'Failed to execute Workspace action' });
    }
  });

  app.post('/api/friday/chat', async (req: Request, res: Response) => {
    try {
      const accessToken = extractBearerToken(req);
      const {
        message,
        history = [],
        userTimeZone = 'America/Los_Angeles',
        localTimeIso = new Date().toISOString(),
        pendingAction = null,
      } = req.body as {
        message?: string;
        history?: { role: 'user' | 'assistant'; text: string }[];
        userTimeZone?: string;
        localTimeIso?: string;
        pendingAction?: PendingAction | null;
      };

      const trimmedMessage =
        typeof message === 'string' && message.trim()
          ? message.trim()
          : Array.isArray(history) &&
              history.length > 0 &&
              history[history.length - 1]?.role === 'user' &&
              typeof history[history.length - 1]?.text === 'string'
            ? history[history.length - 1].text.trim()
            : '';

      if (!trimmedMessage) {
        res.status(400).json({ error: 'Non-empty user message is required' });
        return;
      }

      const result = await runFridayConversation({
        message: typeof message === 'string' ? message : undefined,
        history: Array.isArray(history) ? history : [],
        accessToken,
        userTimeZone,
        localTimeIso,
        pendingAction,
      });

      res.json(result);
    } catch (err: any) {
      console.error('Friday chat error:', err);
      const status = err?.status || 500;
      res.status(status).json({
        error: err?.message || 'Friday encountered an unexpected error.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Friday command server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
