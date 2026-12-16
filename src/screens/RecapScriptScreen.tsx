import React, { useState } from 'react';
import { ArrowRight, Loader2, Sparkles, ToggleLeft, ToggleRight } from 'lucide-react';
import type { RecapProject, RecapSegment } from '../types.ts';
import { formatTime, generateSubtitlesFromSegments, recalculateTimeline } from '../utils/timelineSync.ts';

interface RecapScriptScreenProps {
  project: RecapProject;
  onUpdateProject: (updated: RecapProject, incrementUsage?: 'script') => void;
  onProceedToVoiceover: () => void;
  onGoToAnalyze: () => void;
}

const SCRIPT_STYLES: Array<{
  id: RecapProject['scriptStyle'];
  label: string;
  desc: string;
}> = [
  { id: 'natural', label: 'သဘာဝစကားပြော (Natural)', desc: 'နေ့စဉ်သုံး သူငယ်ချင်းပြောသလို' },
  { id: 'suspense', label: 'စိတ်လှုပ်ရှားဖွယ် (Suspense)', desc: 'သည်းဖို လျှို့ဝှက်ဟန်' },
  { id: 'dramatic', label: 'ခံစားချက်ပြင်း (Dramatic)', desc: 'ဇာတ်ရှိန်မြင့် စိတ်ခံစားမှု' },
  { id: 'light', label: 'ပေါ့ပေါ့ပါးပါး (Light)', desc: 'ဖော်ရွေပျော်ရွှင်ဟန်' },
];

export const RecapScriptScreen: React.FC<RecapScriptScreenProps> = ({
  project,
  onUpdateProject,
  onProceedToVoiceover,
  onGoToAnalyze,
}) => {
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generateScript(styleOverride?: RecapProject['scriptStyle']) {
    if (!project.analysis) return;
    const activeStyle = styleOverride || project.scriptStyle || 'natural';
    const selectedScenes = project.analysis.scenes.filter((s) => s.keep);
    if (selectedScenes.length === 0) {
      setError('Please select at least one scene in Video Analysis first.');
      return;
    }

    setError(null);
    setGenerating(true);

    try {
      const res = await fetch('/api/script/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storySummaryMm: project.analysis.storySummaryMm,
          characters: project.analysis.characters,
          scenes: selectedScenes,
          scriptStyle: activeStyle,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate Myanmar script.');
      }

      const byScene = new Map<string, { narrationMm: string; emotionStyle: string }>();
      for (const item of data.segments || []) {
        byScene.set(item.sceneId, {
          narrationMm: item.narrationMm,
          emotionStyle: item.emotionStyle,
        });
      }

      const rawSegments: RecapSegment[] = selectedScenes.map((scene, idx) => {
        const gen = byScene.get(scene.id);
        return {
          id: `seg_${scene.id}`,
          sceneId: scene.id,
          index: idx + 1,
          sourceStart: scene.startTime,
          sourceEnd: scene.endTime,
          keep: true,
          narrationMm: gen?.narrationMm || scene.visualSummary,
          emotionStyle: gen?.emotionStyle || scene.emotion,
          syncMode: 'fit-video',
        };
      });

      const synced = recalculateTimeline(rawSegments);
      const subtitles = generateSubtitlesFromSegments(synced);

      onUpdateProject(
        {
          ...project,
          scriptStyle: activeStyle,
          segments: synced,
          subtitles,
          status: 'scripted',
          updatedAt: Date.now(),
        },
        'script'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Script generation failed.');
    } finally {
      setGenerating(false);
    }
  }

  function updateSegmentText(segId: string, narrationMm: string) {
    const nextSegments = recalculateTimeline(
      project.segments.map((s) => (s.id === segId ? { ...s, narrationMm } : s))
    );
    const nextSubtitles = generateSubtitlesFromSegments(nextSegments);
    onUpdateProject({
      ...project,
      segments: nextSegments,
      subtitles: nextSubtitles,
      updatedAt: Date.now(),
    });
  }

  function toggleSegmentKeep(segId: string) {
    const nextSegments = recalculateTimeline(
      project.segments.map((s) => (s.id === segId ? { ...s, keep: !s.keep } : s))
    );
    const nextSubtitles = generateSubtitlesFromSegments(nextSegments);
    onUpdateProject({
      ...project,
      segments: nextSegments,
      subtitles: nextSubtitles,
      updatedAt: Date.now(),
    });
  }

  if (!project.analysis) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
        <p className="text-base font-semibold text-slate-900 myanmar-text">
          ဇာတ်လမ်းသုံးသပ်ချက် (Video Analysis) မရှိသေးပါ
        </p>
        <button
          type="button"
          onClick={onGoToAnalyze}
          className="px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 text-white text-sm font-semibold cursor-pointer"
        >
          Video Analysis စာမျက်နှာသို့ သွားရန်
        </button>
      </div>
    );
  }

  const activeSegments = project.segments.filter((s) => s.keep);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Natural Myanmar Recap Script
          </h1>
          <p className="text-sm text-slate-600 myanmar-text mt-1">
            စာအုပ်ဆန်မှုမရှိဘဲ သဘာဝကျသော နေ့စဉ်သုံး မြန်မာစကားပြော Recap Script ကို ဖန်တီးတည်းဖြတ်ပါ။
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={generating}
            onClick={() => void generateScript()}
            className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{project.segments.length > 0 ? 'Script အသစ်ပြန်ထုတ်ရန်' : 'Myanmar Script ဖန်တီးရန်'}</span>
          </button>

          {activeSegments.length > 0 && (
            <button
              type="button"
              onClick={onProceedToVoiceover}
              className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <span>Voiceover Studio သို့သွားရန်</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Storytelling Style Selector */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <p className="text-xs font-semibold text-slate-500">Storytelling Style</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {SCRIPT_STYLES.map((st) => {
            const active = project.scriptStyle === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() =>
                  onUpdateProject({ ...project, scriptStyle: st.id, updatedAt: Date.now() })
                }
                className={`text-left px-4 py-3 min-h-[44px] rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-50 border-blue-500 text-blue-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
                }`}
              >
                <p className="text-xs font-semibold myanmar-text">{st.label}</p>
                <p className="text-[11px] text-slate-500 myanmar-text mt-0.5">{st.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-sm text-red-800 myanmar-text">
          {error}
        </div>
      )}

      {project.segments.length === 0 && !generating ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-900 myanmar-text">
            Recap Script ထုတ်ယူရန် အဆင်သင့်ဖြစ်ပါပြီ
          </p>
          <p className="text-xs text-slate-500 myanmar-text max-w-lg mx-auto">
            Speaker A/B Label များမပါဝင်ဘဲ မူရင်းဇာတ်လမ်းအတိုင်း သဘာဝကျသည့် မြန်မာ Unicode စကားပြော Script ကို Scene တစ်ခုချင်းစီအတွက် ဖန်တီးပေးပါမည်။
          </p>
          <button
            type="button"
            onClick={() => void generateScript()}
            className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 text-white text-sm font-semibold cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Myanmar Script ဖန်တီးရန်</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {project.segments.map((seg) => {
            const clipDur = Math.max(0.5, seg.sourceEnd - seg.sourceStart);
            return (
              <div
                key={seg.id}
                className={`bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 transition-opacity ${
                  seg.keep ? 'opacity-100' : 'opacity-55'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                    <span className="font-semibold text-slate-900">Scene {seg.index}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-blue-700">
                      {formatTime(seg.sourceStart, true)} – {formatTime(seg.sourceEnd, true)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{clipDur.toFixed(1)}s clip</span>
                    <span aria-hidden="true">·</span>
                    <span>{seg.emotionStyle}</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleSegmentKeep(seg.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-blue-600 min-h-[36px] cursor-pointer"
                  >
                    {seg.keep ? (
                      <>
                        <ToggleRight className="w-5 h-5 text-blue-600" />
                        <span>Included</span>
                      </>
                    ) : (
                      <>
                        <ToggleLeft className="w-5 h-5 text-slate-400" />
                        <span>Skipped</span>
                      </>
                    )}
                  </button>
                </div>

                <textarea
                  value={seg.narrationMm}
                  onChange={(e) => updateSegmentText(seg.id, e.target.value)}
                  rows={3}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 focus:outline-none text-sm sm:text-base text-slate-900 myanmar-text leading-relaxed"
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
