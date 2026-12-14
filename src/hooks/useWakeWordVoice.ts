import { useCallback, useEffect, useRef, useState } from 'react';
import { playActivationChime } from '../services/ttsService.ts';
import type { AssistantStatus } from '../types/friday.ts';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type RecognitionMode = 'idle' | 'passive' | 'command';

interface UseWakeWordVoiceOptions {
  onCommandCaptured: (command: string) => Promise<void>;
}

const WAKE_WORD_REGEX = /\b(?:hey[\s,]+)?friday\b/i;
const COMMAND_WINDOW_MS = 6000;
const SILENCE_SUBMIT_DEBOUNCE_MS = 950;

export function useWakeWordVoice({ onCommandCaptured }: UseWakeWordVoiceOptions) {
  const [alwaysOnWakeWord, setAlwaysOnWakeWord] = useState(false);
  const [status, setStatus] = useState<AssistantStatus>('Idle');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [micError, setMicError] = useState<string | null>(null);

  const SpeechRecognitionCtor =
    typeof window !== 'undefined'
      ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
      : null;
  const speechSupported = Boolean(SpeechRecognitionCtor);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const isRecognizingRef = useRef(false);
  const modeRef = useRef<RecognitionMode>('idle');
  const statusRef = useRef<AssistantStatus>('Idle');
  const alwaysOnRef = useRef(false);
  const isProcessingRef = useRef(false);

  // Result tracking to avoid re-processing prior phrases
  const sessionOffsetRef = useRef(0);
  const wakeCharOffsetRef = useRef(0);
  const commandStartIndexRef = useRef(0);
  const bufferedCommandRef = useRef('');

  // Timers
  const commandMaxTimerRef = useRef<number | null>(null);
  const silenceDebounceTimerRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);

  // Mic Audio Analyser for central visualizer ring
  const micStreamRef = useRef<MediaStream | null>(null);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);

  const updateStatus = useCallback((next: AssistantStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const clearCommandTimers = useCallback(() => {
    if (commandMaxTimerRef.current !== null) {
      window.clearTimeout(commandMaxTimerRef.current);
      commandMaxTimerRef.current = null;
    }
    if (silenceDebounceTimerRef.current !== null) {
      window.clearTimeout(silenceDebounceTimerRef.current);
      silenceDebounceTimerRef.current = null;
    }
  }, []);

  const stopMicAnalyser = useCallback(() => {
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    if (micAudioCtxRef.current) {
      micAudioCtxRef.current.close().catch(() => {});
      micAudioCtxRef.current = null;
    }
    micAnalyserRef.current = null;
  }, []);

  const ensureMicAnalyser = useCallback(async () => {
    if (micAnalyserRef.current && micStreamRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(analyser);
      micAudioCtxRef.current = ctx;
      micAnalyserRef.current = analyser;
    } catch {
      // SpeechRecognition can still operate even if WebAudio analyser is unavailable
    }
  }, []);

  const getInputSpectrum = useCallback((targetArray: Uint8Array<ArrayBuffer>): number => {
    if (!micAnalyserRef.current) {
      targetArray.fill(0);
      return 0;
    }
    micAnalyserRef.current.getByteFrequencyData(targetArray);
    let sum = 0;
    for (let i = 0; i < targetArray.length; i++) {
      sum += targetArray[i];
    }
    return sum / (targetArray.length * 255);
  }, []);

  const pauseRecognition = useCallback(() => {
    clearCommandTimers();
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (recognitionRef.current && isRecognizingRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      isRecognizingRef.current = false;
    }
  }, [clearCommandTimers]);

  const startRecognitionInstance = useCallback(() => {
    if (!SpeechRecognitionCtor) return;
    if (isRecognizingRef.current) return;
    if (statusRef.current === 'Speaking...' || statusRef.current === 'Thinking...') return;

    if (!recognitionRef.current) {
      const rec: SpeechRecognitionLike = new SpeechRecognitionCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      recognitionRef.current = rec;
    }

    const rec = recognitionRef.current;
    sessionOffsetRef.current = 0;
    wakeCharOffsetRef.current = 0;
    commandStartIndexRef.current = 0;
    bufferedCommandRef.current = '';

    rec.onstart = () => {
      isRecognizingRef.current = true;
      setMicError(null);
    };

    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setMicError('Microphone permission denied. Allow microphone access in browser settings.');
        alwaysOnRef.current = false;
        setAlwaysOnWakeWord(false);
        modeRef.current = 'idle';
        updateStatus('Idle');
        stopMicAnalyser();
      } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
        setMicError(`Speech recognition issue: ${event.error}`);
      }
    };

    rec.onresult = (event) => {
      if (statusRef.current === 'Speaking...' || statusRef.current === 'Thinking...') {
        return;
      }

      if (modeRef.current === 'passive') {
        let combined = '';
        for (let i = sessionOffsetRef.current; i < event.results.length; i++) {
          combined += event.results[i][0].transcript + ' ';
        }
        const match = WAKE_WORD_REGEX.exec(combined);
        if (match) {
          playActivationChime();
          modeRef.current = 'command';
          updateStatus('Active - Listening to Command...');
          commandStartIndexRef.current = sessionOffsetRef.current;
          wakeCharOffsetRef.current = match.index + match[0].length;

          const remainder = combined.slice(wakeCharOffsetRef.current).replace(/^[\s,.:;!?-]+/, '').trim();
          bufferedCommandRef.current = remainder;
          setLiveTranscript(remainder);

          clearCommandTimers();
          commandMaxTimerRef.current = window.setTimeout(() => {
            const cmd = bufferedCommandRef.current.trim();
            if (cmd) {
              dispatchCapturedCommand(cmd);
            } else {
              // 6 seconds elapsed with no command spoken after wake word
              sessionOffsetRef.current = event.results.length;
              modeRef.current = alwaysOnRef.current ? 'passive' : 'idle';
              setLiveTranscript('');
              updateStatus(alwaysOnRef.current ? 'Listening for "Hey Friday"...' : 'Idle');
            }
          }, COMMAND_WINDOW_MS);

          if (remainder && event.results[event.results.length - 1]?.isFinal) {
            silenceDebounceTimerRef.current = window.setTimeout(() => {
              const cmd = bufferedCommandRef.current.trim();
              if (cmd) dispatchCapturedCommand(cmd);
            }, SILENCE_SUBMIT_DEBOUNCE_MS);
          }
        } else {
          // Trim old finalized segments so passive window doesn't grow indefinitely
          let allFinalUpTo = sessionOffsetRef.current;
          for (let i = sessionOffsetRef.current; i < event.results.length - 1; i++) {
            if (event.results[i].isFinal) {
              allFinalUpTo = i + 1;
            } else {
              break;
            }
          }
          sessionOffsetRef.current = allFinalUpTo;
        }
        return;
      }

      if (modeRef.current === 'command') {
        let combined = '';
        for (let i = commandStartIndexRef.current; i < event.results.length; i++) {
          combined += event.results[i][0].transcript + ' ';
        }
        const commandText = combined
          .slice(wakeCharOffsetRef.current)
          .replace(/^[\s,.:;!?-]+/, '')
          .trim();

        bufferedCommandRef.current = commandText;
        setLiveTranscript(commandText);

        const lastResult = event.results[event.results.length - 1];
        if (silenceDebounceTimerRef.current !== null) {
          window.clearTimeout(silenceDebounceTimerRef.current);
          silenceDebounceTimerRef.current = null;
        }

        if (commandText && lastResult?.isFinal) {
          silenceDebounceTimerRef.current = window.setTimeout(() => {
            const finalCmd = bufferedCommandRef.current.trim();
            if (finalCmd) {
              dispatchCapturedCommand(finalCmd);
            }
          }, SILENCE_SUBMIT_DEBOUNCE_MS);
        }
      }
    };

    rec.onend = () => {
      isRecognizingRef.current = false;

      // Never restart while Friday is thinking or speaking
      if (isProcessingRef.current || statusRef.current === 'Speaking...' || statusRef.current === 'Thinking...') {
        return;
      }

      // If browser timed out during command capture with buffered text, dispatch it
      if (modeRef.current === 'command' && bufferedCommandRef.current.trim()) {
        const cmd = bufferedCommandRef.current.trim();
        dispatchCapturedCommand(cmd);
        return;
      }

      // Automatic onend restart handler for seamless always-on wake word recovery
      if (alwaysOnRef.current) {
        modeRef.current = 'passive';
        updateStatus('Listening for "Hey Friday"...');
        restartTimerRef.current = window.setTimeout(() => {
          if (alwaysOnRef.current && !isRecognizingRef.current && !isProcessingRef.current) {
            startRecognitionInstance();
          }
        }, 220);
      } else {
        modeRef.current = 'idle';
        updateStatus('Idle');
      }
    };

    try {
      rec.start();
      isRecognizingRef.current = true;
    } catch {
      isRecognizingRef.current = false;
    }
  }, [SpeechRecognitionCtor, clearCommandTimers, stopMicAnalyser, updateStatus]);

  const dispatchCapturedCommand = useCallback(
    async (commandText: string) => {
      const cleanedCommand = commandText.trim();
      if (!cleanedCommand) {
        clearCommandTimers();
        bufferedCommandRef.current = '';
        setLiveTranscript('');
        if (alwaysOnRef.current) {
          modeRef.current = 'passive';
          updateStatus('Listening for "Hey Friday"...');
        } else {
          modeRef.current = 'idle';
          updateStatus('Idle');
        }
        return;
      }

      if (isProcessingRef.current) return;
      isProcessingRef.current = true;
      clearCommandTimers();
      bufferedCommandRef.current = '';
      setLiveTranscript('');
      modeRef.current = 'idle';

      // Pause SpeechRecognition immediately so Friday cannot trigger itself
      pauseRecognition();
      updateStatus('Thinking...');

      try {
        await onCommandCaptured(cleanedCommand);
      } finally {
        isProcessingRef.current = false;
      }
    },
    [clearCommandTimers, onCommandCaptured, pauseRecognition, updateStatus]
  );

  // Called by App when TTS starts and finishes
  const notifySpeakingStarted = useCallback(() => {
    pauseRecognition();
    updateStatus('Speaking...');
  }, [pauseRecognition, updateStatus]);

  const notifySpeakingFinished = useCallback(() => {
    isProcessingRef.current = false;
    if (alwaysOnRef.current) {
      modeRef.current = 'passive';
      updateStatus('Listening for "Hey Friday"...');
      restartTimerRef.current = window.setTimeout(() => {
        if (alwaysOnRef.current && !isRecognizingRef.current && !isProcessingRef.current) {
          ensureMicAnalyser().then(() => {
            startRecognitionInstance();
          });
        }
      }, 260);
    } else {
      modeRef.current = 'idle';
      updateStatus('Idle');
      stopMicAnalyser();
    }
  }, [ensureMicAnalyser, startRecognitionInstance, stopMicAnalyser, updateStatus]);

  const toggleAlwaysOnWakeWord = useCallback(
    async (enabled: boolean) => {
      alwaysOnRef.current = enabled;
      setAlwaysOnWakeWord(enabled);
      setMicError(null);

      if (!SpeechRecognitionCtor) {
        if (enabled) {
          setMicError('SpeechRecognition is not supported in this browser. Try Chrome or Edge.');
          alwaysOnRef.current = false;
          setAlwaysOnWakeWord(false);
        }
        return;
      }

      if (enabled) {
        await ensureMicAnalyser();
        if (statusRef.current !== 'Thinking...' && statusRef.current !== 'Speaking...') {
          modeRef.current = 'passive';
          updateStatus('Listening for "Hey Friday"...');
          startRecognitionInstance();
        }
      } else {
        pauseRecognition();
        modeRef.current = 'idle';
        setLiveTranscript('');
        if (statusRef.current !== 'Thinking...' && statusRef.current !== 'Speaking...') {
          updateStatus('Idle');
        }
        stopMicAnalyser();
      }
    },
    [SpeechRecognitionCtor, ensureMicAnalyser, pauseRecognition, startRecognitionInstance, stopMicAnalyser, updateStatus]
  );

  const triggerPushToTalk = useCallback(async () => {
    setMicError(null);
    if (!SpeechRecognitionCtor) {
      setMicError('SpeechRecognition is not supported in this browser. Use the text prompt below.');
      return;
    }

    // If currently listening to PTT command and user clicks again, submit immediately or cancel
    if (modeRef.current === 'command' && statusRef.current === 'Active - Listening to Command...') {
      const cmd = bufferedCommandRef.current.trim();
      if (cmd) {
        await dispatchCapturedCommand(cmd);
      } else {
        clearCommandTimers();
        if (alwaysOnRef.current) {
          modeRef.current = 'passive';
          updateStatus('Listening for "Hey Friday"...');
        } else {
          pauseRecognition();
          modeRef.current = 'idle';
          updateStatus('Idle');
          stopMicAnalyser();
        }
      }
      return;
    }

    await ensureMicAnalyser();
    playActivationChime();
    clearCommandTimers();

    // Restart clean session so index 0 starts fresh for PTT
    pauseRecognition();
    modeRef.current = 'command';
    updateStatus('Active - Listening to Command...');
    setLiveTranscript('');
    bufferedCommandRef.current = '';

    window.setTimeout(() => {
      startRecognitionInstance();
      commandMaxTimerRef.current = window.setTimeout(() => {
        const cmd = bufferedCommandRef.current.trim();
        if (cmd) {
          dispatchCapturedCommand(cmd);
        } else {
          if (alwaysOnRef.current) {
            modeRef.current = 'passive';
            updateStatus('Listening for "Hey Friday"...');
          } else {
            pauseRecognition();
            modeRef.current = 'idle';
            updateStatus('Idle');
            stopMicAnalyser();
          }
        }
      }, 8000);
    }, 120);
  }, [
    SpeechRecognitionCtor,
    clearCommandTimers,
    dispatchCapturedCommand,
    ensureMicAnalyser,
    pauseRecognition,
    startRecognitionInstance,
    stopMicAnalyser,
    updateStatus,
  ]);

  useEffect(() => {
    return () => {
      alwaysOnRef.current = false;
      pauseRecognition();
      stopMicAnalyser();
    };
  }, [pauseRecognition, stopMicAnalyser]);

  return {
    alwaysOnWakeWord,
    toggleAlwaysOnWakeWord,
    triggerPushToTalk,
    status,
    setStatus: updateStatus,
    liveTranscript,
    micError,
    speechSupported,
    getInputSpectrum,
    notifySpeakingStarted,
    notifySpeakingFinished,
  };
}
