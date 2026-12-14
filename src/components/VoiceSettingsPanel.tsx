import { useState } from 'react';
import { Eye, EyeOff, Check, Volume2, X } from 'lucide-react';
import type { ElevenLabsSettings } from '../types/friday.ts';

interface VoiceSettingsPanelProps {
  isOpen: boolean;
  settings: ElevenLabsSettings;
  onSave: (next: ElevenLabsSettings) => void;
  onTestVoice: (settings: ElevenLabsSettings) => void;
  onClose: () => void;
}

const VOICE_PRESETS = [
  { id: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel (Calm, Crisp)' },
  { id: 'EXAVITQu4vr4xnSDxMaL', label: 'Bella (Warm, Natural)' },
  { id: 'pNInz6obpgDQGcFmaJgB', label: 'Adam (Deep, Clear)' },
  { id: 'ErXwobaYiN019PkySvjV', label: 'Antoni (Well-Rounded)' },
];

export function VoiceSettingsPanel({
  isOpen,
  settings,
  onSave,
  onTestVoice,
  onClose,
}: VoiceSettingsPanelProps) {
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [voiceId, setVoiceId] = useState(settings.voiceId);
  const [useBrowserFallback, setUseBrowserFallback] = useState(settings.useBrowserFallback);
  const [showKey, setShowKey] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  if (!isOpen) return null;

  const currentDraft: ElevenLabsSettings = {
    apiKey: apiKey.trim(),
    voiceId: voiceId.trim() || '21m00Tcm4TlvDq8ikWAM',
    useBrowserFallback,
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(currentDraft);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2200);
  };

  return (
    <section
      aria-label="Voice & API Settings"
      className="border-b border-white/10 bg-[#101622] px-6 py-5"
    >
      <div className="max-w-[1400px] mx-auto">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Voice &amp; API Settings</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Stored locally in your browser for ElevenLabs <span className="font-mono">eleven_flash_v2_5</span> streaming playback.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors cursor-pointer"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-4">
            <label htmlFor="elevenlabs-key" className="block text-xs font-medium text-slate-300 mb-1.5">
              ElevenLabs API Key
            </label>
            <div className="relative">
              <input
                id="elevenlabs-key"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="xi-api-key (optional)"
                autoComplete="off"
                className="w-full h-10 rounded-lg bg-[#0B0F17] border border-white/12 px-3 pr-10 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="elevenlabs-voice" className="block text-xs font-medium text-slate-300 mb-1.5">
              ElevenLabs Voice ID
            </label>
            <input
              id="elevenlabs-voice"
              type="text"
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value)}
              placeholder="21m00Tcm4TlvDq8ikWAM"
              className="w-full h-10 rounded-lg bg-[#0B0F17] border border-white/12 px-3 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="voice-preset" className="block text-xs font-medium text-slate-300 mb-1.5">
              Quick Preset
            </label>
            <select
              id="voice-preset"
              value={VOICE_PRESETS.some((p) => p.id === voiceId) ? voiceId : ''}
              onChange={(e) => {
                if (e.target.value) setVoiceId(e.target.value);
              }}
              className="w-full h-10 rounded-lg bg-[#0B0F17] border border-white/12 px-2.5 text-xs text-slate-200 focus:outline-none focus:border-sky-400/60"
            >
              <option value="">Custom Voice ID</option>
              {VOICE_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 flex items-center justify-between gap-3 h-10 px-3 rounded-lg bg-[#0B0F17] border border-white/10">
            <span className="text-xs font-medium text-slate-300 whitespace-nowrap">
              Fallback Browser Voice
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={useBrowserFallback}
              onClick={() => setUseBrowserFallback((v) => !v)}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border transition-colors duration-150 ${
                useBrowserFallback
                  ? 'bg-sky-500/80 border-sky-400'
                  : 'bg-slate-700 border-white/10'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-150 ${
                  useBrowserFallback ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-slate-400">
              {useBrowserFallback || !apiKey.trim()
                ? 'Active voice engine: Browser speech synthesis fallback'
                : 'Active voice engine: ElevenLabs streaming (eleven_flash_v2_5)'}
            </span>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => onTestVoice(currentDraft)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-white/12 bg-[#161E2E] text-xs font-medium text-slate-200 hover:bg-[#1D273B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                Test Voice
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-sky-500 text-xs font-semibold text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {savedNotice ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Saved
                  </>
                ) : (
                  'Save Settings'
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}
