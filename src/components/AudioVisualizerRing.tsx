import { useEffect, useRef } from 'react';
import { Mic, MicOff, Square } from 'lucide-react';
import { getOutputSpectrum } from '../services/ttsService.ts';
import type { AssistantStatus } from '../types/friday.ts';

interface AudioVisualizerRingProps {
  status: AssistantStatus;
  getInputSpectrum: (target: Uint8Array<ArrayBuffer>) => number;
  onPushToTalk: () => void;
  onStopSpeaking: () => void;
}

export function AudioVisualizerRing({
  status,
  getInputSpectrum,
  onPushToTalk,
  onStopSpeaking,
}: AudioVisualizerRingProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const statusRef = useRef<AssistantStatus>(status);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const spectrum = new Uint8Array(new ArrayBuffer(64));
    let animationId = 0;
    let phase = 0;
    let smoothedLevel = 0;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const size = 240;
      if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
        canvas.width = size * dpr;
        canvas.height = size * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const currentStatus = statusRef.current;

      let rawLevel = 0;
      if (currentStatus === 'Speaking...') {
        rawLevel = getOutputSpectrum(spectrum);
      } else if (
        currentStatus === 'Active - Listening to Command...' ||
        currentStatus === 'Listening for "Hey Friday"...'
      ) {
        rawLevel = getInputSpectrum(spectrum);
      } else {
        spectrum.fill(0);
      }

      smoothedLevel = smoothedLevel * 0.8 + rawLevel * 0.2;
      phase += prefersReducedMotion ? 0.004 : currentStatus === 'Thinking...' ? 0.055 : 0.022;

      // Palette tuned to state without harsh neon bloom
      let strokeRgb = '148, 163, 184'; // Idle slate
      if (currentStatus === 'Listening for "Hey Friday"...') {
        strokeRgb = '125, 211, 252'; // Passive steel sky
      } else if (currentStatus === 'Active - Listening to Command...') {
        strokeRgb = '245, 158, 11'; // Active tactical amber
      } else if (currentStatus === 'Thinking...') {
        strokeRgb = '167, 139, 250'; // Processing violet-slate
      } else if (currentStatus === 'Speaking...') {
        strokeRgb = '56, 189, 248'; // Voice output sky
      }

      const baseRadius = 68;

      // Outer subtle reference ring
      ctx.beginPath();
      ctx.arc(cx, cy, baseRadius + 24, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${strokeRgb}, 0.12)`;
      ctx.lineWidth = 1;
      ctx.stroke();

      // Harmonic reactive ring
      const barCount = 56;
      for (let i = 0; i < barCount; i++) {
        const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
        const binIndex = Math.floor((i / barCount) * 32);
        const freqNorm = spectrum[binIndex] / 255;

        let wave = 0;
        if (currentStatus === 'Thinking...') {
          wave = 0.25 + 0.25 * Math.sin(angle * 3 - phase * 2);
        } else if (currentStatus === 'Idle') {
          wave = 0.04 + 0.03 * Math.sin(phase + angle * 2);
        } else {
          wave = freqNorm * 0.9 + smoothedLevel * 0.35 + 0.06 * Math.sin(phase * 1.5 + i * 0.3);
        }

        const innerR = baseRadius + 4;
        const outerR = innerR + (prefersReducedMotion ? 4 : Math.max(3, wave * 28));

        const x1 = cx + Math.cos(angle) * innerR;
        const y1 = cy + Math.sin(angle) * innerR;
        const x2 = cx + Math.cos(angle) * outerR;
        const y2 = cy + Math.sin(angle) * outerR;

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = `rgba(${strokeRgb}, ${Math.min(0.95, 0.28 + wave * 0.7)})`;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      // Inner precision bezel
      ctx.beginPath();
      ctx.arc(cx, cy, baseRadius - 2, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${strokeRgb}, ${0.25 + smoothedLevel * 0.4})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.restore();
      animationId = window.requestAnimationFrame(render);
    };

    animationId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(animationId);
  }, [getInputSpectrum]);

  const isListeningCommand = status === 'Active - Listening to Command...';
  const isPassive = status === 'Listening for "Hey Friday"...';
  const isSpeaking = status === 'Speaking...';
  const isThinking = status === 'Thinking...';

  return (
    <div className="relative flex flex-col items-center justify-center">
      <div className="relative w-[240px] h-[240px] flex items-center justify-center">
        <canvas
          ref={canvasRef}
          className="w-[240px] h-[240px] pointer-events-none"
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={isSpeaking ? onStopSpeaking : onPushToTalk}
          disabled={isThinking}
          title={
            isSpeaking
              ? 'Stop Speaking'
              : isListeningCommand
                ? 'Submit voice command'
                : 'Push to Talk'
          }
          className={`absolute w-24 h-24 rounded-full flex flex-col items-center justify-center gap-1 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0F17] ${
            isSpeaking
              ? 'bg-rose-500/15 border border-rose-400/50 text-rose-200 hover:bg-rose-500/25 cursor-pointer'
              : isListeningCommand
                ? 'bg-amber-500/20 border border-amber-400/60 text-amber-200 hover:bg-amber-500/30 cursor-pointer'
                : isThinking
                  ? 'bg-[#151D2B] border border-white/10 text-slate-400 cursor-wait'
                  : isPassive
                    ? 'bg-sky-500/10 border border-sky-400/40 text-sky-200 hover:bg-sky-500/20 cursor-pointer'
                    : 'bg-[#151D2B] border border-white/15 text-slate-200 hover:border-sky-400/50 hover:bg-[#192334] cursor-pointer'
          }`}
        >
          {isSpeaking ? (
            <>
              <Square className="w-5 h-5 fill-current" />
              <span className="text-[11px] font-medium tracking-wide">Stop</span>
            </>
          ) : isListeningCommand ? (
            <>
              <Mic className="w-6 h-6 text-amber-300" />
              <span className="text-[11px] font-medium tracking-wide">Listening</span>
            </>
          ) : isPassive ? (
            <>
              <Mic className="w-6 h-6 text-sky-300" />
              <span className="text-[11px] font-medium tracking-wide">Talk</span>
            </>
          ) : (
            <>
              {isThinking ? (
                <MicOff className="w-5 h-5 text-slate-400" />
              ) : (
                <Mic className="w-6 h-6 text-slate-200" />
              )}
              <span className="text-[11px] font-medium tracking-wide">
                {isThinking ? 'Thinking' : 'Talk'}
              </span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
