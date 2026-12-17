import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Mic,
  Play,
  Square,
  Volume2,
} from 'lucide-react';
import type { AppSettings, RecapProject, RecapSegment, SystemCapabilities, VoiceSettings } from '../types.ts';
import { formatTime, generateSubtitlesFromSegments, recalculateTimeline } from '../utils/timelineSync.ts';
import { saveMediaBlob } from '../utils/storage.ts';
import { measureBrowserAudioDuration } from '../utils/videoProbe.ts';

interface VoiceoverStudioScreenProps {
  project: RecapProject;
  appSettings: AppSettings;
  capabilities: SystemCapabilities | null;
  onUpdateProject: (updated: RecapProject, incrementUsage?: { type: 'tts'; chars: number }) => void;
  onProceedToSubtitles: () => void;
  onGoToScript: () => void;
  onGoToSettings: () => void;
}

const NARA_VOICE_OPTIONS: Array<{
  voiceName: string;
  gender: 'male' | 'female';
  label: string;
  desc: string;
}> = [
  { voiceName: 'ko-banyar', gender: 'male', label: 'Ko Banyar (Nara Male)', desc: 'Nara Mini V1 အမျိုးသား ဇာတ်လမ်းပြောအသံ' },
  { voiceName: 'htet-myat', gender: 'male', label: 'Htet Myat (Nara Male)', desc: 'Nara Mini V1 ကြည်လင်သည့် အမျိုးသားအသံ' },
  { voiceName: 'shoon', gender: 'female', label: 'Shoon (Nara Female)', desc: 'Nara Mini V1 သဘာဝကျသည့် အမျိုးသမီးအသံ' },
  { voiceName: 'thazin', gender: 'female', label: 'Thazin (Nara Female)', desc: 'Nara Mini V1 နွေးထွေးသည့် အမျိုးသမီးအသံ' },
];

const GEMINI_VOICE_OPTIONS: Array<{
  voiceName: string;
  gender: 'male' | 'female';
  label: string;
  desc: string;
}> = [
  { voiceName: 'Charon', gender: 'male', label: 'Charon (Male · Deep)', desc: 'လေးနက်ပြီး ဇာတ်လမ်းပြောကောင်းသည့် အမျိုးသားအသံ' },
  { voiceName: 'Fenrir', gender: 'male', label: 'Fenrir (Male · Dynamic)', desc: 'အရှိန်အဟုန်နှင့် Action ခန်းများအတွက် အမျိုးသားအသံ' },
  { voiceName: 'Puck', gender: 'male', label: 'Puck (Male · Natural)', desc: 'နေ့စဉ်စကားပြော ပေါ့ပါးသည့် အမျိုးသားအသံ' },
  { voiceName: 'Kore', gender: 'female', label: 'Kore (Female · Clear)', desc: 'ကြည်လင်ပြတ်သားပြီး နွေးထွေးသည့် အမျိုးသမီးအသံ' },
  { voiceName: 'Zephyr', gender: 'female', label: 'Zephyr (Female · Expressive)', desc: 'ခံစားချက်ပေါ်လွင်သည့် အမျိုးသမီးအသံ' },
];

export const VoiceoverStudioScreen: React.FC<VoiceoverStudioScreenProps> = ({
  project,
  appSettings,
  capabilities,
  onUpdateProject,
  onProceedToSubtitles,
  onGoToScript,
  onGoToSettings,
}) => {
  const [generatingAll, setGeneratingAll] = useState(false);
  const [generatingSegId, setGeneratingSegId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [autoFitTiming, setAutoFitTiming] = useState(true);
  const [differentiateSpeakers, setDifferentiateSpeakers] = useState(true);
  const [progressInfo, setProgressInfo] = useState({ done: 0, total: 0 });
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const vs = project.voiceSettings;
  const schemaVoices = capabilities?.naraSchema?.voices || [];
  const dynamicNaraVoices =
    schemaVoices.length > 0
      ? schemaVoices.map((voiceName) => {
          const known = NARA_VOICE_OPTIONS.find((v) => v.voiceName === voiceName);
          if (known) return known;
          return {
            voiceName,
            gender: 'female' as const,
            label: `${voiceName} (Nara Schema)`,
            desc: 'Hugging Face Nara Mini V1 API Schema Voice',
          };
        })
      : NARA_VOICE_OPTIONS;

  const naraEndpointConfigured = Boolean(
    capabilities?.naraConfigured ||
      (appSettings.naraEndpointUrl && appSettings.naraEndpointUrl.trim().startsWith('https://'))
  );

  function resolveVoiceForSegment(seg: RecapSegment): string {
    if (!differentiateSpeakers || !seg.speakerId || seg.speakerId === 'unknown') {
      return vs.voiceName;
    }

    const distinctSpeakers: string[] = [];
    for (const s of project.segments) {
      if (s.keep && s.speakerId && s.speakerId !== 'unknown' && !distinctSpeakers.includes(s.speakerId)) {
        distinctSpeakers.push(s.speakerId);
      }
    }

    if (distinctSpeakers.length <= 1) {
      return vs.voiceName;
    }

    const activePool = (vs.engine === 'nara-mini-v1' ? dynamicNaraVoices : GEMINI_VOICE_OPTIONS).map(
      (v) => v.voiceName
    );
    const orderedPool = [
      vs.voiceName,
      ...activePool.filter((name) => name !== vs.voiceName),
    ];
    const speakerPos = distinctSpeakers.indexOf(seg.speakerId);
    if (speakerPos <= 0) return vs.voiceName;
    return orderedPool[speakerPos % orderedPool.length] || vs.voiceName;
  }

  function updateVoiceSettings(patch: Partial<VoiceSettings>) {
    onUpdateProject({
      ...project,
      voiceSettings: { ...vs, ...patch },
      updatedAt: Date.now(),
    });
  }

  function stopPlayback() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingAudioId(null);
  }

  function playAudioUrl(url: string, id: string) {
    stopPlayback();
    const audio = new Audio(url);
    audio.volume = Math.max(0, Math.min(1, vs.volume / 100));
    audio.onended = () => setPlayingAudioId(null);
    audio.onerror = () => {
      setPlayingAudioId(null);
      setError('Could not play generated audio file.');
    };
    audioRef.current = audio;
    setPlayingAudioId(id);
    void audio.play();
  }

  async function previewSelectedVoice() {
    setError(null);
    setPreviewLoading(true);
    try {
      const sampleText =
        'မင်္ဂလာပါ၊ ဒီဇာတ်လမ်းထဲမှာတော့ အဓိကဇာတ်ကောင်ရဲ့ စိတ်လှုပ်ရှားစရာ အဖြစ်အပျက်တွေကို အတူတူ ကြည့်ရှုကြရအောင်ပါ။';
      const res = await fetch('/api/voiceover/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: sampleText,
          engine: vs.engine,
          model: vs.model,
          voiceName: vs.voiceName,
          style: vs.style,
          speed: vs.speed,
          naraEndpointUrl: appSettings.naraEndpointUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Voice preview failed.');
      }
      playAudioUrl(data.audioUrl, 'voice_preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setPreviewLoading(false);
    }
  }

  async function synthesizeSingleSegment(seg: RecapSegment): Promise<RecapSegment> {
    const targetDurationSec = Number(Math.max(0.5, seg.sourceEnd - seg.sourceStart).toFixed(2));
    const voiceForSeg = resolveVoiceForSegment(seg);

    const res = await fetch('/api/voiceover/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: seg.narrationMm,
        engine: vs.engine,
        model: vs.model,
        voiceName: voiceForSeg,
        style: vs.style,
        speed: vs.speed,
        targetDurationSec,
        autoFitTiming,
        naraEndpointUrl: appSettings.naraEndpointUrl,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'TTS generation failed.');
    }

    // Fetch WAV blob to store locally in IndexedDB and verify exact audio duration in browser too
    const wavRes = await fetch(data.audioUrl);
    const wavBlob = await wavRes.blob();
    await saveMediaBlob(`audio_${data.audioId}`, wavBlob);
    const browserDur = await measureBrowserAudioDuration(wavBlob);
    const measuredAudioDurationSec =
      data.measuredDurationSec && data.measuredDurationSec > 0
        ? data.measuredDurationSec
        : browserDur;

    return {
      ...seg,
      audioId: data.audioId,
      audioUrl: data.audioUrl,
      measuredAudioDurationSec,
      appliedSpeed: typeof data.appliedSpeed === 'number' ? data.appliedSpeed : vs.speed,
      timingStatus: data.timingStatus,
      timingWarning: data.timingWarning,
    };
  }

  async function generateOneSegment(seg: RecapSegment) {
    setError(null);
    setGeneratingSegId(seg.id);
    try {
      const updatedSeg = await synthesizeSingleSegment(seg);
      const nextSegments = recalculateTimeline(
        project.segments.map((s) => (s.id === seg.id ? updatedSeg : s))
      );
      const nextSubtitles = generateSubtitlesFromSegments(nextSegments);
      onUpdateProject(
        {
          ...project,
          segments: nextSegments,
          subtitles: nextSubtitles,
          status: 'voiced',
          updatedAt: Date.now(),
        },
        { type: 'tts', chars: seg.narrationMm.length }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate segment audio.');
    } finally {
      setGeneratingSegId(null);
    }
  }

  async function generateAllVoiceovers() {
    const targets = project.segments.filter((s) => s.keep && s.narrationMm.trim().length > 0);
    if (targets.length === 0) return;

    setError(null);
    setGeneratingAll(true);
    setProgressInfo({ done: 0, total: targets.length });

    let workingSegments = [...project.segments];

    try {
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        setGeneratingSegId(target.id);
        const updatedSeg = await synthesizeSingleSegment(target);
        workingSegments = recalculateTimeline(
          workingSegments.map((s) => (s.id === target.id ? updatedSeg : s))
        );
        const nextSubtitles = generateSubtitlesFromSegments(workingSegments);
        setProgressInfo({ done: i + 1, total: targets.length });

        onUpdateProject(
          {
            ...project,
            segments: workingSegments,
            subtitles: nextSubtitles,
            status: 'voiced',
            updatedAt: Date.now(),
          },
          { type: 'tts', chars: target.narrationMm.length }
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice generation interrupted.');
    } finally {
      setGeneratingAll(false);
      setGeneratingSegId(null);
    }
  }

  if (project.segments.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
        <p className="text-base font-semibold text-slate-900 myanmar-text">
          Recap Script မရှိသေးပါ
        </p>
        <button
          type="button"
          onClick={onGoToScript}
          className="px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 text-white text-sm font-semibold cursor-pointer"
        >
          Recap Script စာမျက်နှာသို့ သွားရန်
        </button>
      </div>
    );
  }

  const keptSegments = project.segments.filter((s) => s.keep);
  const voicedCount = keptSegments.filter((s) => Boolean(s.audioId)).length;
  const activeVoicePool = vs.engine === 'nara-mini-v1' ? dynamicNaraVoices : GEMINI_VOICE_OPTIONS;
  const filteredVoices = activeVoicePool.filter((v) => v.gender === vs.gender);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Myanmar AI Voiceover Studio
          </h1>
          <p className="text-sm text-slate-600 myanmar-text mt-1">
            အသံအမျိုးအစား၊ အမြန်နှုန်းနှင့် ဟန်ပန်ကို ရွေးချယ်ပြီး တကယ့်အသံကြာချိန်အတိုင်း Video နှင့် ချိတ်ဆက်ပါ။
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={generatingAll}
            onClick={() => void generateAllVoiceovers()}
            className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            {generatingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
            <span>
              {generatingAll
                ? `Generating (${progressInfo.done}/${progressInfo.total})...`
                : 'အသံအားလုံး ထုတ်ယူရန်'}
            </span>
          </button>

          {voicedCount > 0 && (
            <button
              type="button"
              onClick={onProceedToSubtitles}
              className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <span>Subtitle Editor သို့ ({voicedCount}/{keptSegments.length})</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Engine Selection & Honest Nara Mini V1 Status */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-500">Voice Engine</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                const match = dynamicNaraVoices.find((v) => v.gender === vs.gender);
                updateVoiceSettings({
                  engine: 'nara-mini-v1',
                  voiceName: match ? match.voiceName : dynamicNaraVoices[0]?.voiceName || 'shoon',
                });
              }}
              className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                vs.engine === 'nara-mini-v1'
                  ? 'bg-blue-50 border-blue-500 text-blue-950'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">Nara Mini V1 (Selected TTS)</span>
                <span
                  className={`text-xs font-semibold ${
                    naraEndpointConfigured ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {naraEndpointConfigured ? 'HF Space Ready' : 'Checking Space'}
                </span>
              </div>
              <p className="text-xs text-slate-600 myanmar-text mt-1">
                Hugging Face Nara Mini V1 TTS Space (<span className="font-mono">/generate</span>) မှတစ်ဆင့် မြန်မာအသံ WAV ထုတ်ပေးသည့် Primary TTS Engine ဖြစ်ပါသည်။
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                const match = GEMINI_VOICE_OPTIONS.find((v) => v.gender === vs.gender);
                updateVoiceSettings({
                  engine: 'gemini-tts',
                  voiceName: match ? match.voiceName : 'Charon',
                });
              }}
              className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                vs.engine === 'gemini-tts'
                  ? 'bg-blue-50 border-blue-500 text-blue-950'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">Gemini Neural TTS</span>
                <span className="text-xs font-medium text-emerald-700">
                  {capabilities?.geminiConfigured ? 'Connected' : 'Check Key'}
                </span>
              </div>
              <p className="text-xs text-slate-600 myanmar-text mt-1">
                မြန်မာ Unicode စကားပြောအသံထွက်ကို Server မှတစ်ဆင့် တိုက်ရိုက် Real WAV ထုတ်ပေးသည့် Optional Engine ဖြစ်ပါသည်။
              </p>
            </button>
          </div>
        </div>

        {vs.engine === 'nara-mini-v1' && !naraEndpointConfigured && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 myanmar-text space-y-1">
                <p className="font-semibold">Nara Mini V1 — NOT CONNECTED</p>
                <p>
                  Public Nara Mini V1 Server မချိတ်ဆက်ရသေးပါ (localhost, 127.0.0.1 နှင့် Private IP များကို AI Studio Security မှ ပိတ်ထားပါသည်)။ Google Cloud Run၊ TLS ပါသော VPS သို့မဟုတ် Cloudflare Tunnel HTTPS ဖြင့် Host လုပ်ပြီး <span className="font-mono font-semibold">NARA_MINI_URL</span> (<span className="font-mono">https://...</span>) ကို Settings တွင် ထည့်သွင်းပါ။
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onGoToSettings}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-amber-900 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Settings တွင် ထည့်ရန်
            </button>
          </div>
        )}

        {/* Voice Gender, Model & Voice Selection */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2 border-t border-slate-100">
          <div className="lg:col-span-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
                {(['male', 'female'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      const firstMatch = activeVoicePool.find((v) => v.gender === g);
                      updateVoiceSettings({
                        gender: g,
                        voiceName: firstMatch ? firstMatch.voiceName : vs.voiceName,
                      });
                    }}
                    className={`px-4 py-2 min-h-[40px] rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer ${
                      vs.gender === g
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {g === 'male' ? 'Male Voice' : 'Female Voice'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={previewLoading}
                onClick={() => void previewSelectedVoice()}
                className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold transition-colors cursor-pointer"
              >
                {previewLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : playingAudioId === 'voice_preview' ? (
                  <Square className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
                <span>Voice Preview</span>
              </button>
            </div>

            <div className="space-y-2">
              {filteredVoices.map((voice) => (
                <button
                  key={voice.voiceName}
                  type="button"
                  onClick={() => updateVoiceSettings({ voiceName: voice.voiceName })}
                  className={`w-full text-left px-4 py-3 rounded-xl border transition-colors cursor-pointer ${
                    vs.voiceName === voice.voiceName
                      ? 'bg-blue-50 border-blue-500 text-blue-950'
                      : 'bg-white border-slate-200 hover:border-blue-200 text-slate-800'
                  }`}
                >
                  <p className="text-xs font-semibold">{voice.label}</p>
                  <p className="text-[11px] text-slate-500 myanmar-text mt-0.5">{voice.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Speed, Volume, Style Controls */}
          <div className="lg:col-span-6 space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                <span>Speaking Speed</span>
                <span className="font-mono tabular-nums">{vs.speed.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.35}
                step={0.05}
                value={vs.speed}
                onChange={(e) => updateVoiceSettings({ speed: parseFloat(e.target.value) })}
                className="w-full accent-blue-600"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                <span>Voice Volume</span>
                <span className="font-mono tabular-nums">{vs.volume}%</span>
              </div>
              <input
                type="range"
                min={30}
                max={150}
                step={5}
                value={vs.volume}
                onChange={(e) => updateVoiceSettings({ volume: parseInt(e.target.value, 10) })}
                className="w-full accent-blue-600"
              />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-700">Voice Style</p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'natural', label: 'Natural Storyteller' },
                    { id: 'suspense', label: 'Suspense / Tense' },
                    { id: 'calm', label: 'Calm Documentary' },
                    { id: 'energetic', label: 'Energetic Recap' },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => updateVoiceSettings({ style: st.id })}
                    className={`px-3 py-2.5 min-h-[42px] rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      vs.style === st.id
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setAutoFitTiming((prev) => !prev)}
                className={`text-left px-3.5 py-2.5 rounded-xl border text-xs transition-colors cursor-pointer ${
                  autoFitTiming
                    ? 'bg-blue-50 border-blue-400 text-blue-950'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>Auto-Fit Dialogue Timing</span>
                  <span>{autoFitTiming ? 'ON' : 'OFF'}</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  မူရင်းအချိန်နှင့်ကိုက်ညီအောင် Max 1.25x အထိ သဘာဝကျကျ ချိန်ညှိပေးမည်
                </p>
              </button>

              <button
                type="button"
                onClick={() => setDifferentiateSpeakers((prev) => !prev)}
                className={`text-left px-3.5 py-2.5 rounded-xl border text-xs transition-colors cursor-pointer ${
                  differentiateSpeakers
                    ? 'bg-blue-50 border-blue-400 text-blue-950'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>Character Voice Mix</span>
                  <span>{differentiateSpeakers ? 'ON' : 'OFF'}</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  ဇာတ်ကောင်မတူလျှင် Nara / Neural အသံ ခွဲခြားထုတ်ပေးမည်
                </p>
              </button>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-sm text-red-800 myanmar-text">
          {error}
        </div>
      )}

      {/* Measured Audio Duration & Timeline Sync Track */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Voiceover & Video Timeline Sync
            </h2>
            <p className="text-xs text-slate-500 myanmar-text">
              ထုတ်လုပ်ပြီးသော အသံဖိုင်များ၏ တကယ့်ကြာချိန် (Actual Measured WAV Duration) ကို တိုင်းတာပြီး Video Clip များနှင့် ထပ်မနေအောင် စနစ်တကျ ချိန်ညှိပေးထားပါသည်။
            </p>
          </div>
          <span className="text-xs font-mono font-medium text-slate-600 tabular-nums">
            {voicedCount} / {keptSegments.length} voiced
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {keptSegments.map((seg) => {
            const clipDur = Math.max(0.5, seg.sourceEnd - seg.sourceStart);
            const audioDur = seg.measuredAudioDurationSec || 0;
            const slotDur =
              seg.timelineStart !== undefined && seg.timelineEnd !== undefined
                ? seg.timelineEnd - seg.timelineStart
                : clipDur;
            const isBusy = generatingSegId === seg.id;
            const isPlaying = playingAudioId === seg.id;
            const timingLabel =
              seg.timingStatus === 'fit'
                ? 'Fit'
                : seg.timingStatus === 'adjusted'
                  ? `Speed ${(seg.appliedSpeed || vs.speed).toFixed(2)}x`
                  : seg.timingStatus === 'overflow'
                    ? 'Overflow'
                    : null;

            return (
              <div key={seg.id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                    <span className="font-semibold text-slate-900">
                      {seg.originalDialogue ? `Dialogue ${seg.index}` : `Scene ${seg.index}`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Original: {clipDur.toFixed(2)}s</span>
                    {audioDur > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-700 font-semibold">
                          Voiceover: {audioDur.toFixed(2)}s
                        </span>
                        {timingLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-semibold ${
                                seg.timingStatus === 'overflow'
                                  ? 'text-amber-700'
                                  : seg.timingStatus === 'adjusted'
                                    ? 'text-blue-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {timingLabel}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-blue-700">
                          Timeline: {formatTime(seg.timelineStart || 0, true)} –{' '}
                          {formatTime(seg.timelineEnd || slotDur, true)}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {seg.audioUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          isPlaying ? stopPlayback() : playAudioUrl(seg.audioUrl!, seg.id)
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer"
                      >
                        {isPlaying ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        <span>{isPlaying ? 'Stop' : 'Play'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy || generatingAll}
                      onClick={() => void generateOneSegment(seg)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl border border-slate-200 hover:border-blue-400 bg-white text-xs font-semibold text-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      ) : seg.audioId ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Mic className="w-3.5 h-3.5 text-blue-600" />
                      )}
                      <span>{seg.audioId ? 'Regenerate' : 'Generate Voice'}</span>
                    </button>
                  </div>
                </div>

                {seg.originalDialogue && (
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {seg.originalDialogue}
                  </p>
                )}

                <p className="text-sm text-slate-800 myanmar-text">{seg.narrationMm}</p>

                {seg.timingWarning && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 myanmar-text">
                    {seg.timingWarning}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
