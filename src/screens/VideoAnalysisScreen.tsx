import React, { useState } from 'react';
import {
  ArrowRight,
  CheckSquare,
  Loader2,
  Sparkles,
  Square,
  Users,
} from 'lucide-react';
import type { AnalyzedScene, MovieAnalysis, RecapProject } from '../types.ts';
import { formatTime } from '../utils/timelineSync.ts';
import { loadMediaBlob } from '../utils/storage.ts';

interface VideoAnalysisScreenProps {
  project: RecapProject;
  onUpdateProject: (updated: RecapProject, incrementUsage?: 'analysis') => void;
  onProceedToScript: () => void;
  onGoToImport: () => void;
}

export const VideoAnalysisScreen: React.FC<VideoAnalysisScreenProps> = ({
  project,
  onUpdateProject,
  onProceedToScript,
  onGoToImport,
}) => {
  const [analyzing, setAnalyzing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function ensureVideoUploaded(): Promise<string> {
    if (!project.video) {
      throw new Error('Please import a video first.');
    }
    if (project.video.serverVideoId) {
      const check = await fetch(`/api/videos/${encodeURIComponent(project.video.serverVideoId)}/exists`);
      if (check.ok) {
        const data = await check.json();
        if (data.exists) return project.video.serverVideoId;
      }
    }
    // Rehydrate from local IndexedDB if server workspace was cleared
    const blob = await loadMediaBlob(`video_${project.id}`);
    if (!blob) {
      throw new Error('Local video file not found. Please re-import the video.');
    }
    setStatusMessage('Re-syncing local video to processing workspace...');
    const form = new FormData();
    form.append('video', blob, project.video.fileName);
    const up = await fetch('/api/videos/upload', { method: 'POST', body: form });
    if (!up.ok) {
      throw new Error('Failed to sync local video to server.');
    }
    const upJson = await up.json();
    return upJson.serverVideoId;
  }

  async function runAnalysis() {
    if (!project.video) return;
    setError(null);
    setAnalyzing(true);
    setStatusMessage('Preparing video timeline & audio track for AI understanding...');

    try {
      const serverVideoId = await ensureVideoUploaded();
      setStatusMessage('AI is analyzing story sequence, characters, speakers, dialogue & key action scenes...');

      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverVideoId,
          mimeType: project.video.mimeType,
          durationSec: project.video.durationSec,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Video analysis failed.');
      }

      const analysis: MovieAnalysis = {
        ...data.analysis,
        analyzedAt: Date.now(),
      };

      onUpdateProject(
        {
          ...project,
          video: { ...project.video, serverVideoId },
          analysis,
          status: 'analyzed',
          updatedAt: Date.now(),
        },
        'analysis'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed.');
    } finally {
      setAnalyzing(false);
      setStatusMessage('');
    }
  }

  function toggleSceneKeep(sceneId: string) {
    if (!project.analysis) return;
    const updatedScenes: AnalyzedScene[] = project.analysis.scenes.map((s) =>
      s.id === sceneId ? { ...s, keep: !s.keep } : s
    );
    onUpdateProject({
      ...project,
      analysis: { ...project.analysis, scenes: updatedScenes },
      updatedAt: Date.now(),
    });
  }

  if (!project.video) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
        <p className="text-base font-semibold text-slate-900 myanmar-text">
          Video ဖိုင် ထည့်သွင်းထားခြင်း မရှိသေးပါ
        </p>
        <button
          type="button"
          onClick={onGoToImport}
          className="px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 text-white text-sm font-semibold cursor-pointer"
        >
          Video Import စာမျက်နှာသို့ သွားရန်
        </button>
      </div>
    );
  }

  const keptCount = project.analysis?.scenes.filter((s) => s.keep).length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">AI Movie Understanding</h1>
          <p className="text-sm text-slate-600 myanmar-text mt-1">
            ဇာတ်လမ်းအစဉ်လိုက်၊ ဇာတ်ကောင်များ၊ Dialogue နှင့် အရေးကြီး Action Scene များကို AI ဖြင့် ခွဲခြမ်းစိတ်ဖြာပါ။
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={analyzing}
            onClick={() => void runAnalysis()}
            className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{project.analysis ? 'ပြန်လည်သုံးသပ်ရန်' : 'AI Video Analysis စတင်ရန်'}</span>
          </button>

          {project.analysis && keptCount > 0 && (
            <button
              type="button"
              onClick={onProceedToScript}
              className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <span>Recap Script ဖန်တီးရန် ({keptCount})</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {analyzing && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-5 flex items-center gap-4">
          <Loader2 className="w-5 h-5 text-blue-600 animate-spin shrink-0" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-blue-900">AI Movie Analysis in Progress</p>
            <p className="text-xs text-blue-700 myanmar-text">{statusMessage}</p>
          </div>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-sm text-red-800 myanmar-text">
          {error}
        </div>
      )}

      {project.analysis && (
        <div className="space-y-6">
          {/* Story Summary & Characters */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span>Story Understanding</span>
                <span>
                  {project.analysis.genre} · {project.analysis.tone}
                </span>
              </div>
              <p className="text-sm sm:text-base text-slate-900 myanmar-text leading-relaxed">
                {project.analysis.storySummaryMm}
              </p>
              <p className="text-xs text-slate-500 leading-relaxed pt-2 border-t border-slate-100">
                {project.analysis.storySummaryEn}
              </p>
            </div>

            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Users className="w-4 h-4 text-blue-600" />
                <span>Main Characters ({project.analysis.characters.length})</span>
              </div>
              <div className="divide-y divide-slate-100">
                {project.analysis.characters.map((ch) => (
                  <div key={ch.id} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 myanmar-text">{ch.name}</span>
                      <span className="text-xs text-blue-700 font-medium">{ch.role}</span>
                    </div>
                    <p className="text-xs text-slate-600 myanmar-text mt-0.5">{ch.description}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Chronological Scene Selector */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Analyzed Scenes & Dialogue Timeline
                </h2>
                <p className="text-xs text-slate-500 myanmar-text">
                  အရေးကြီး Action Scene နှင့် Dialogue များကို ရွေးချယ်ထားပြီး မလိုအပ်သော Filler Scene များကို ဖယ်ရှားနိုင်ပါသည်။
                </p>
              </div>
              <span className="text-xs font-medium text-slate-600 tabular-nums">
                Selected {keptCount} of {project.analysis.scenes.length} scenes
              </span>
            </div>

            <div className="divide-y divide-slate-100">
              {project.analysis.scenes.map((scene) => (
                <div
                  key={scene.id}
                  onClick={() => toggleSceneKeep(scene.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleSceneKeep(scene.id);
                    }
                  }}
                  className={`p-4 sm:p-5 flex items-start gap-4 transition-colors cursor-pointer ${
                    scene.keep ? 'bg-white hover:bg-blue-50/40' : 'bg-slate-50/80 opacity-65 hover:opacity-90'
                  }`}
                >
                  <div className="pt-0.5 text-blue-600 shrink-0">
                    {scene.keep ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5 text-slate-400" />}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                          {formatTime(scene.startTime, true)} – {formatTime(scene.endTime, true)}
                        </span>
                        <span className="text-xs text-slate-400">·</span>
                        <h3 className="text-sm font-semibold text-slate-900 myanmar-text truncate">
                          {scene.index}. {scene.title}
                        </h3>
                      </div>
                      <span className="text-xs text-slate-500 capitalize">
                        {scene.importance} · {scene.emotion}
                      </span>
                    </div>

                    <p className="text-xs sm:text-sm text-slate-700 myanmar-text">{scene.visualSummary}</p>

                    {scene.originalDialogue && (
                      <p className="text-xs text-slate-600 myanmar-text">
                        <span className="font-semibold text-slate-800">{scene.speaker || 'Dialogue'}:</span>{' '}
                        {scene.originalDialogue}
                      </p>
                    )}

                    <p className="text-xs text-slate-400 myanmar-text">{scene.reason}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
