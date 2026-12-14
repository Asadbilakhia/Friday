import type { ElevenLabsSettings } from '../types/friday.ts';

const SETTINGS_STORAGE_KEY = 'friday_elevenlabs_settings';

export const DEFAULT_ELEVENLABS_SETTINGS: ElevenLabsSettings = {
  apiKey: '',
  voiceId: '21m00Tcm4TlvDq8ikWAM', // Rachel default voice ID
  useBrowserFallback: false,
};

export function loadElevenLabsSettings(): ElevenLabsSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ELEVENLABS_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      voiceId:
        typeof parsed.voiceId === 'string' && parsed.voiceId.trim()
          ? parsed.voiceId
          : DEFAULT_ELEVENLABS_SETTINGS.voiceId,
      useBrowserFallback: Boolean(parsed.useBrowserFallback),
    };
  } catch {
    return { ...DEFAULT_ELEVENLABS_SETTINGS };
  }
}

export function saveElevenLabsSettings(settings: ElevenLabsSettings): void {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
}

let sharedAudioCtx: AudioContext | null = null;
let outputAnalyser: AnalyserNode | null = null;
let activeAudioEl: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let activeAbortController: AbortController | null = null;
let activeRejectOrResolve: (() => void) | null = null;
let isBrowserTtsSpeaking = false;
let browserTtsPhase = 0;

function getAudioContext(): AudioContext {
  if (!sharedAudioCtx) {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function playActivationChime(): void {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    const notes = [
      { freq: 587.33, start: 0, duration: 0.11 }, // D5
      { freq: 880.0, start: 0.085, duration: 0.18 }, // A5
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.11, now + note.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }
  } catch {
    // Ignore audio context errors if blocked before user gesture
  }
}

export function getOutputSpectrum(targetArray: Uint8Array<ArrayBuffer>): number {
  if (outputAnalyser && activeAudioEl && !activeAudioEl.paused) {
    outputAnalyser.getByteFrequencyData(targetArray);
    let sum = 0;
    for (let i = 0; i < targetArray.length; i++) {
      sum += targetArray[i];
    }
    return sum / (targetArray.length * 255);
  }

  if (isBrowserTtsSpeaking) {
    browserTtsPhase += 0.22;
    const envelope =
      0.32 +
      0.24 * Math.sin(browserTtsPhase * 1.3) +
      0.14 * Math.sin(browserTtsPhase * 3.1);
    for (let i = 0; i < targetArray.length; i++) {
      const band = Math.max(0, 1 - i / (targetArray.length * 0.75));
      const wave = 0.5 + 0.5 * Math.sin(browserTtsPhase * 2 + i * 0.45);
      targetArray[i] = Math.min(255, Math.floor(255 * envelope * band * wave));
    }
    return Math.min(1, Math.max(0.1, envelope));
  }

  targetArray.fill(0);
  return 0;
}

export function stopSpeaking(): void {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }

  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {
      // ignore
    }
    activeAudioEl = null;
  }

  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  isBrowserTtsSpeaking = false;

  if (activeRejectOrResolve) {
    const done = activeRejectOrResolve;
    activeRejectOrResolve = null;
    done();
  }
}

function speakWithBrowserSynthesis(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve();
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find(
        (v) =>
          v.lang.startsWith('en') &&
          /natural|samantha|aria|jenny|google us english|google uk english female/i.test(v.name)
      ) || voices.find((v) => v.lang.startsWith('en'));

    if (preferred) {
      utterance.voice = preferred;
    }
    utterance.rate = 1.02;
    utterance.pitch = 1.0;

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      isBrowserTtsSpeaking = false;
      activeRejectOrResolve = null;
      resolve();
    };

    activeRejectOrResolve = finish;
    utterance.onstart = () => {
      isBrowserTtsSpeaking = true;
    };
    utterance.onend = finish;
    utterance.onerror = finish;

    isBrowserTtsSpeaking = true;
    window.speechSynthesis.speak(utterance);
  });
}

async function playAudioElement(audio: HTMLAudioElement, objectUrl: string): Promise<void> {
  return new Promise((resolve) => {
    activeAudioEl = audio;
    activeObjectUrl = objectUrl;

    try {
      const ctx = getAudioContext();
      outputAnalyser = ctx.createAnalyser();
      outputAnalyser.fftSize = 128;
      outputAnalyser.smoothingTimeConstant = 0.78;
      const source = ctx.createMediaElementSource(audio);
      source.connect(outputAnalyser);
      outputAnalyser.connect(ctx.destination);
    } catch {
      outputAnalyser = null;
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (activeObjectUrl === objectUrl) {
        URL.revokeObjectURL(objectUrl);
        activeObjectUrl = null;
      }
      if (activeAudioEl === audio) {
        activeAudioEl = null;
      }
      outputAnalyser = null;
      activeRejectOrResolve = null;
      resolve();
    };

    activeRejectOrResolve = finish;
    audio.onended = finish;
    audio.onerror = finish;

    audio.play().catch(() => {
      finish();
    });
  });
}

async function speakWithElevenLabsStream(
  text: string,
  apiKey: string,
  voiceId: string
): Promise<void> {
  const controller = new AbortController();
  activeAbortController = controller;

  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream`;
  const response = await fetch(url, {
    method: 'POST',
    signal: controller.signal,
    headers: {
      'Content-Type': 'application/json',
      'xi-api-key': apiKey,
      Accept: 'audio/mpeg',
    },
    body: JSON.stringify({
      text,
      model_id: 'eleven_flash_v2_5',
      voice_settings: {
        stability: 0.5,
        similarity_boost: 0.78,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`ElevenLabs error (${response.status}): ${errText || 'Failed to synthesize voice'}`);
  }

  // Stream via MediaSource when supported for minimal latency; otherwise play streamed blob.
  const canStreamMse =
    typeof window !== 'undefined' &&
    'MediaSource' in window &&
    MediaSource.isTypeSupported('audio/mpeg') &&
    response.body !== null;

  if (canStreamMse && response.body) {
    const mediaSource = new MediaSource();
    const objectUrl = URL.createObjectURL(mediaSource);
    const audio = new Audio(objectUrl);

    const playbackPromise = playAudioElement(audio, objectUrl);

    mediaSource.addEventListener(
      'sourceopen',
      async () => {
        try {
          const sourceBuffer = mediaSource.addSourceBuffer('audio/mpeg');
          const reader = response.body!.getReader();

          const appendChunk = (chunk: Uint8Array<ArrayBuffer>): Promise<void> =>
            new Promise((res, rej) => {
              if (mediaSource.readyState !== 'open') {
                res();
                return;
              }
              const onEnd = () => {
                sourceBuffer.removeEventListener('updateend', onEnd);
                sourceBuffer.removeEventListener('error', onErr);
                res();
              };
              const onErr = (e: Event) => {
                sourceBuffer.removeEventListener('updateend', onEnd);
                sourceBuffer.removeEventListener('error', onErr);
                rej(e);
              };
              sourceBuffer.addEventListener('updateend', onEnd);
              sourceBuffer.addEventListener('error', onErr);
              sourceBuffer.appendBuffer(chunk);
            });

          while (true) {
            if (controller.signal.aborted) break;
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              await appendChunk(new Uint8Array(value));
            }
          }

          if (mediaSource.readyState === 'open' && !sourceBuffer.updating) {
            mediaSource.endOfStream();
          }
        } catch {
          if (mediaSource.readyState === 'open') {
            try {
              mediaSource.endOfStream();
            } catch {
              // ignore
            }
          }
        }
      },
      { once: true }
    );

    await playbackPromise;
    return;
  }

  const blob = await response.blob();
  if (controller.signal.aborted) return;
  const objectUrl = URL.createObjectURL(blob);
  const audio = new Audio(objectUrl);
  await playAudioElement(audio, objectUrl);
}

export async function speakWithFriday(
  text: string,
  settings: ElevenLabsSettings
): Promise<{ usedFallback: boolean; errorMessage?: string }> {
  stopSpeaking();
  if (!text.trim()) return { usedFallback: false };

  const hasElevenLabsKey = Boolean(settings.apiKey.trim()) && Boolean(settings.voiceId.trim());

  if (!settings.useBrowserFallback && hasElevenLabsKey) {
    try {
      await speakWithElevenLabsStream(text, settings.apiKey.trim(), settings.voiceId.trim());
      return { usedFallback: false };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { usedFallback: false };
      }
      // Automatically fall back to browser speech synthesis if ElevenLabs fails or credits run out
      await speakWithBrowserSynthesis(text);
      return {
        usedFallback: true,
        errorMessage: err?.message || 'ElevenLabs playback unavailable; used browser voice.',
      };
    } finally {
      activeAbortController = null;
    }
  }

  await speakWithBrowserSynthesis(text);
  return { usedFallback: true };
}
