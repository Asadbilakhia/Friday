import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Ear,
  Loader2,
  LogOut,
  Mic,
  Send,
  Settings,
  Square,
  Volume2,
} from 'lucide-react';
import { AudioVisualizerRing } from './components/AudioVisualizerRing.tsx';
import { InboxCard } from './components/InboxCard.tsx';
import { PendingConfirmationCard } from './components/PendingConfirmationCard.tsx';
import { ScheduleCard } from './components/ScheduleCard.tsx';
import { TranscriptLog } from './components/TranscriptLog.tsx';
import { VoiceSettingsPanel } from './components/VoiceSettingsPanel.tsx';
import { useWakeWordVoice } from './hooks/useWakeWordVoice.ts';
import {
  clearAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './services/googleAuth.ts';
import {
  loadElevenLabsSettings,
  saveElevenLabsSettings,
  speakWithFriday,
  stopSpeaking,
} from './services/ttsService.ts';
import {
  confirmWorkspaceAction,
  fetchInboxMessages,
  fetchScheduleEvents,
  sendFridayMessage,
} from './services/workspaceClient.ts';
import type {
  AssistantStatus,
  CalendarEventItem,
  ElevenLabsSettings,
  GmailMessageItem,
  PendingAction,
  TranscriptMessage,
} from './types/friday.ts';

function formatNowTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function StatusIcon({ status }: { status: AssistantStatus }) {
  if (status === 'Listening for "Hey Friday"...') {
    return <Ear className="w-3.5 h-3.5 text-sky-300 shrink-0" />;
  }
  if (status === 'Active - Listening to Command...') {
    return <Mic className="w-3.5 h-3.5 text-amber-300 shrink-0" />;
  }
  if (status === 'Thinking...') {
    return <Loader2 className="w-3.5 h-3.5 text-violet-300 animate-spin shrink-0" />;
  }
  if (status === 'Speaking...') {
    return <Volume2 className="w-3.5 h-3.5 text-sky-300 shrink-0" />;
  }
  return <span className="w-2 h-2 rounded-full bg-slate-500 shrink-0" aria-hidden="true" />;
}

export default function App() {
  // Auth & Workspace state
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Dashboard state
  const [scheduleEvents, setScheduleEvents] = useState<CalendarEventItem[]>([]);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  const [inboxMessages, setInboxMessages] = useState<GmailMessageItem[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);

  // Conversation & Voice Settings state
  const [messages, setMessages] = useState<TranscriptMessage[]>([]);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);
  const [textInput, setTextInput] = useState('');

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [voiceSettings, setVoiceSettings] = useState<ElevenLabsSettings>(() =>
    loadElevenLabsSettings()
  );

  // Keep refs in sync so async voice handlers always read current state
  const accessTokenRef = useRef<string | null>(accessToken);
  const messagesRef = useRef<TranscriptMessage[]>(messages);
  const pendingActionRef = useRef<PendingAction | null>(pendingAction);
  const voiceSettingsRef = useRef<ElevenLabsSettings>(voiceSettings);

  useEffect(() => {
    accessTokenRef.current = accessToken;
  }, [accessToken]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    pendingActionRef.current = pendingAction;
  }, [pendingAction]);

  useEffect(() => {
    voiceSettingsRef.current = voiceSettings;
  }, [voiceSettings]);

  const appendMessage = useCallback(
    (
      role: TranscriptMessage['role'],
      text: string,
      toolUsed?: string[],
      uiOnly = false
    ): string => {
      const id = makeId();
      const nextMsg: TranscriptMessage = {
        id,
        role,
        text,
        timestamp: formatNowTime(),
        toolUsed,
        uiOnly,
      };
      setMessages((prev) => {
        const updated = [...prev, nextMsg];
        messagesRef.current = updated;
        return updated;
      });
      return id;
    },
    []
  );

  const handleAuthExpired = useCallback(() => {
    clearAccessToken();
    setAccessToken(null);
    setAuthError('Google Workspace session expired. Please sign in again.');
  }, []);

  const refreshSchedule = useCallback(
    async (tokenOverride?: string | null) => {
      const token = tokenOverride ?? accessTokenRef.current;
      if (!token) return;
      setScheduleLoading(true);
      setScheduleError(null);
      try {
        const events = await fetchScheduleEvents(token);
        setScheduleEvents(events);
      } catch (err: any) {
        if (err?.status === 401) {
          handleAuthExpired();
        } else {
          setScheduleError(err?.message || 'Unable to load schedule.');
        }
      } finally {
        setScheduleLoading(false);
      }
    },
    [handleAuthExpired]
  );

  const refreshInbox = useCallback(
    async (tokenOverride?: string | null) => {
      const token = tokenOverride ?? accessTokenRef.current;
      if (!token) return;
      setInboxLoading(true);
      setInboxError(null);
      try {
        const msgs = await fetchInboxMessages(token);
        setInboxMessages(msgs);
      } catch (err: any) {
        if (err?.status === 401) {
          handleAuthExpired();
        } else {
          setInboxError(err?.message || 'Unable to load inbox.');
        }
      } finally {
        setInboxLoading(false);
      }
    },
    [handleAuthExpired]
  );

  const refreshAllWorkspace = useCallback(
    async (tokenOverride?: string | null) => {
      await Promise.all([refreshSchedule(tokenOverride), refreshInbox(tokenOverride)]);
    },
    [refreshInbox, refreshSchedule]
  );

  useEffect(() => {
    const unsubscribe = initAuth(
      (authedUser, token) => {
        setUser(authedUser);
        setAccessToken(token);
        setAuthError(null);
        refreshAllWorkspace(token);
      },
      (firebaseUser) => {
        setUser(firebaseUser);
        setAccessToken(null);
      }
    );
    return unsubscribe;
  }, [refreshAllWorkspace]);

  const handleLogin = useCallback(async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setAccessToken(result.accessToken);
      accessTokenRef.current = result.accessToken;
      await refreshAllWorkspace(result.accessToken);
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        setAuthError(err?.message || 'Google sign-in failed.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  }, [refreshAllWorkspace]);

  const handleLogout = useCallback(async () => {
    await logout();
    setUser(null);
    setAccessToken(null);
    setScheduleEvents([]);
    setInboxMessages([]);
    setPendingAction(null);
  }, []);

  // Voice hook references are resolved cleanly via refs for speak/finish lifecycle
  const notifySpeakingStartedRef = useRef<() => void>(() => {});
  const notifySpeakingFinishedRef = useRef<() => void>(() => {});
  const setStatusRef = useRef<(s: AssistantStatus) => void>(() => {});

  const speakReply = useCallback(async (replyText: string) => {
    notifySpeakingStartedRef.current();
    try {
      const res = await speakWithFriday(replyText, voiceSettingsRef.current);
      if (res.errorMessage) {
        appendMessage('system', res.errorMessage);
      }
    } finally {
      notifySpeakingFinishedRef.current();
    }
  }, [appendMessage]);

  const processUserCommand = useCallback(
    async (commandText: string) => {
      const trimmed = commandText.trim();
      if (!trimmed) {
        notifySpeakingFinishedRef.current();
        return;
      }

      setStatusRef.current('Thinking...');

      // Build clean alternating prior history excluding UI-only greetings/notices and empty messages
      const priorHistory = messagesRef.current
        .filter(
          (m): m is TranscriptMessage & { role: 'user' | 'assistant' } =>
            !m.uiOnly &&
            (m.role === 'user' || m.role === 'assistant') &&
            m.text.trim().length > 0
        )
        .map((m) => ({ role: m.role, text: m.text.trim() }));

      const userMsgId = appendMessage('user', trimmed);

      try {
        const response = await sendFridayMessage({
          message: trimmed,
          history: priorHistory,
          accessToken: accessTokenRef.current,
          pendingAction: pendingActionRef.current,
        });

        setPendingAction(response.pendingAction);
        pendingActionRef.current = response.pendingAction;

        const replyText = response.reply.trim();
        if (replyText) {
          appendMessage(
            'assistant',
            replyText,
            response.toolsExecuted.length > 0 ? response.toolsExecuted : undefined
          );
        } else {
          // Mark unanswered user turn UI-only so it does not linger in model history
          setMessages((prev) => {
            const updated = prev.map((m) => (m.id === userMsgId ? { ...m, uiOnly: true } : m));
            messagesRef.current = updated;
            return updated;
          });
        }

        if (response.needsAuth && accessTokenRef.current) {
          handleAuthExpired();
        }

        if (response.workspaceMutated && accessTokenRef.current) {
          refreshAllWorkspace(accessTokenRef.current);
        }

        if (replyText) {
          await speakReply(replyText);
        } else {
          notifySpeakingFinishedRef.current();
        }
      } catch (err: any) {
        // Mark the failed turn as UI-only so subsequent requests never inherit an unanswered turn
        setMessages((prev) => {
          const updated = prev.map((m) => (m.id === userMsgId ? { ...m, uiOnly: true } : m));
          messagesRef.current = updated;
          return updated;
        });
        const errorText = err?.message || 'I encountered an issue processing that request.';
        appendMessage('system', errorText, undefined, true);
        await speakReply('I ran into an issue processing that request. Please try again.');
      }
    },
    [appendMessage, handleAuthExpired, refreshAllWorkspace, speakReply]
  );

  const {
    alwaysOnWakeWord,
    toggleAlwaysOnWakeWord,
    triggerPushToTalk,
    status,
    setStatus,
    liveTranscript,
    micError,
    speechSupported,
    getInputSpectrum,
    notifySpeakingStarted,
    notifySpeakingFinished,
  } = useWakeWordVoice({
    onCommandCaptured: processUserCommand,
  });

  useEffect(() => {
    notifySpeakingStartedRef.current = notifySpeakingStarted;
    notifySpeakingFinishedRef.current = notifySpeakingFinished;
    setStatusRef.current = setStatus;
  }, [notifySpeakingFinished, notifySpeakingStarted, setStatus]);

  const handleStopSpeaking = useCallback(() => {
    stopSpeaking();
    notifySpeakingFinished();
  }, [notifySpeakingFinished]);

  const handleTextSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = textInput.trim();
    if (!cmd || status === 'Thinking...') return;
    setTextInput('');
    if (status === 'Speaking...') {
      stopSpeaking();
    }
    await processUserCommand(cmd);
  };

  const handlePendingDecision = async (decision: 'confirm' | 'cancel') => {
    const action = pendingActionRef.current;
    if (!action) return;

    if (decision === 'cancel') {
      setPendingAction(null);
      pendingActionRef.current = null;
      const cancelMsg = 'Action canceled.';
      appendMessage('assistant', cancelMsg, undefined, true);
      await speakReply(cancelMsg);
      return;
    }

    const token = accessTokenRef.current;
    if (!token) {
      setAuthError('Please sign in with Google to confirm this action.');
      return;
    }

    setIsConfirmBusy(true);
    try {
      const res = await confirmWorkspaceAction(token, action, 'confirm');
      setPendingAction(null);
      pendingActionRef.current = null;
      appendMessage('assistant', res.message, [action.type], true);
      await refreshAllWorkspace(token);
      await speakReply(res.message);
    } catch (err: any) {
      if (err?.status === 401) {
        handleAuthExpired();
      } else {
        appendMessage('system', err?.message || 'Failed to complete confirmed action.', undefined, true);
      }
    } finally {
      setIsConfirmBusy(false);
    }
  };

  const handleSaveSettings = (next: ElevenLabsSettings) => {
    saveElevenLabsSettings(next);
    setVoiceSettings(next);
  };

  const handleTestVoice = async (draft: ElevenLabsSettings) => {
    saveElevenLabsSettings(draft);
    setVoiceSettings(draft);
    voiceSettingsRef.current = draft;
    await speakReply('Friday online. Voice calibration is ready.');
  };

  const handleAskAboutEmail = (email: GmailMessageItem) => {
    if (status === 'Thinking...') return;
    processUserCommand(`Summarize the email from ${email.fromName} about "${email.subject}".`);
  };

  const isAuthenticated = Boolean(user && accessToken);

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0F17] text-slate-100">
      {/* Top Bar (3-zone layout) */}
      <header className="border-b border-white/10 bg-[#0D121C] px-6 py-3.5">
        <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-8">
          <div className="text-lg font-semibold tracking-tight text-slate-50 whitespace-nowrap shrink-0 font-display">
            Friday
          </div>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-300">
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              Voice &amp; API Settings
            </button>
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => refreshAllWorkspace()}
                className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sync Workspace
              </button>
            )}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className="md:hidden p-2 rounded-lg border border-white/12 text-slate-300 hover:text-white cursor-pointer"
              aria-label="Voice & API Settings"
            >
              <Settings className="w-4 h-4" />
            </button>

            {isAuthenticated ? (
              <div className="flex items-center gap-3">
                <span className="hidden sm:inline text-xs text-slate-300 truncate max-w-[180px]">
                  {user?.email || user?.displayName}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-white/14 bg-[#131924] text-xs font-medium text-slate-200 hover:bg-[#1B2333] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleLogin}
                disabled={isLoggingIn}
                className="gsi-material-button shrink-0"
              >
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      style={{ display: 'block' }}
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </div>
                  <span className="gsi-material-button-contents">
                    {isLoggingIn ? 'Signing in...' : 'Sign in with Google'}
                  </span>
                </div>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Collapsible Voice & API Settings Panel */}
      <VoiceSettingsPanel
        isOpen={settingsOpen}
        settings={voiceSettings}
        onSave={handleSaveSettings}
        onTestVoice={handleTestVoice}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Voice Control Bar: Always-On Wake Word Toggle, Push-to-Talk, Stop Speaking, Live Status */}
      <div className="border-b border-white/8 bg-[#0E1420] px-6 py-3">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-3">
              <button
                id="wake-word-toggle"
                type="button"
                role="switch"
                aria-checked={alwaysOnWakeWord}
                onClick={() => toggleAlwaysOnWakeWord(!alwaysOnWakeWord)}
                disabled={!speechSupported}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${
                  alwaysOnWakeWord
                    ? 'bg-sky-500 border-sky-400'
                    : 'bg-slate-800 border-white/15'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white transition-transform duration-150 ${
                    alwaysOnWakeWord ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
              <label
                htmlFor="wake-word-toggle"
                className="text-xs font-medium text-slate-200 cursor-pointer select-none whitespace-nowrap"
              >
                Always-On Wake Word (Hey Friday)
              </label>
            </div>

            <span aria-hidden="true" className="hidden sm:inline text-slate-700">
              |
            </span>

            <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
              <StatusIcon status={status} />
              <span aria-live="polite">{status}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={triggerPushToTalk}
              disabled={!speechSupported || status === 'Thinking...'}
              className={`inline-flex items-center gap-2 h-9 px-4 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                status === 'Active - Listening to Command...'
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-[#151D2B] border-white/14 text-slate-100 hover:bg-[#1B2538]'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              {status === 'Active - Listening to Command...'
                ? 'Submit Command'
                : 'Push-to-Talk'}
            </button>

            <button
              type="button"
              onClick={handleStopSpeaking}
              disabled={status !== 'Speaking...'}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-rose-400/35 bg-rose-500/12 text-xs font-medium text-rose-200 hover:bg-rose-500/22 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <Square className="w-3 h-3 fill-current" />
              Stop Speaking
            </button>
          </div>
        </div>
      </div>

      {/* Inline alerts if auth or microphone reports an error */}
      {(authError || micError) && (
        <div className="px-6 pt-3 max-w-[1440px] w-full mx-auto">
          <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-4">
            <span>{authError || micError}</span>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              className="text-rose-200/80 hover:text-white underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* 3-Column Command Center Main Grid */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Dashboard: Today's Schedule */}
        <div className="lg:col-span-3 min-h-[340px] lg:max-h-[calc(100vh-170px)]">
          <ScheduleCard
            events={scheduleEvents}
            isAuthenticated={isAuthenticated}
            isLoading={scheduleLoading}
            error={scheduleError}
            onRefresh={() => refreshSchedule()}
            onSignIn={handleLogin}
          />
        </div>

        {/* Center Command Hub: Visualizer Ring + Confirmation + Transcript + Prompt */}
        <section className="lg:col-span-6 flex flex-col gap-4 lg:max-h-[calc(100vh-170px)]">
          <div className="rounded-xl border border-white/10 bg-[#111723] py-5 px-4 flex flex-col items-center justify-center">
            <AudioVisualizerRing
              status={status}
              getInputSpectrum={getInputSpectrum}
              onPushToTalk={triggerPushToTalk}
              onStopSpeaking={handleStopSpeaking}
            />
            <p className="mt-2 text-xs text-slate-400 text-center">
              {status === 'Listening for "Hey Friday"...'
                ? 'Say "Hey Friday" followed by your request.'
                : status === 'Active - Listening to Command...'
                  ? 'Listening — speak your command clearly.'
                  : status === 'Speaking...'
                    ? 'Click Stop Speaking to interrupt at any time.'
                    : 'Use Push-to-Talk, say "Hey Friday", or type below.'}
            </p>
          </div>

          {pendingAction && (
            <PendingConfirmationCard
              action={pendingAction}
              isBusy={isConfirmBusy}
              onConfirm={() => handlePendingDecision('confirm')}
              onCancel={() => handlePendingDecision('cancel')}
            />
          )}

          <TranscriptLog messages={messages} liveTranscript={liveTranscript} />

          <form onSubmit={handleTextSubmit} className="flex items-center gap-2.5">
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder='Ask Friday anything, e.g. "Check my unread emails" or "What is free tomorrow?"'
              disabled={status === 'Thinking...'}
              className="flex-1 h-11 rounded-xl bg-[#121824] border border-white/12 px-4 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!textInput.trim() || status === 'Thinking...'}
              className="inline-flex items-center justify-center gap-1.5 h-11 px-4 rounded-xl bg-sky-500 text-xs font-semibold text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          </form>
        </section>

        {/* Right Dashboard: Priority Inbox */}
        <div className="lg:col-span-3 min-h-[340px] lg:max-h-[calc(100vh-170px)]">
          <InboxCard
            messages={inboxMessages}
            isAuthenticated={isAuthenticated}
            isLoading={inboxLoading}
            error={inboxError}
            onRefresh={() => refreshInbox()}
            onSignIn={handleLogin}
            onAskAboutEmail={handleAskAboutEmail}
          />
        </div>
      </main>
    </div>
  );
}
