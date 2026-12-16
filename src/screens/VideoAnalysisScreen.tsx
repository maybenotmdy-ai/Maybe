import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckSquare,
  Loader2,
  MessageSquareText,
  RotateCcw,
  Sparkles,
  Square,
  Users,
  XCircle,
} from 'lucide-react';
import type { AnalyzedScene, MovieAnalysis, PipelineJobStatus, RecapProject } from '../types.ts';
import {
  formatTime,
  generateSubtitlesFromSegments,
  recalculateTimeline,
} from '../utils/timelineSync.ts';
import { loadMediaBlob } from '../utils/storage.ts';

interface VideoAnalysisScreenProps {
  project: RecapProject;
  onUpdateProject: (updated: RecapProject, incrementUsage?: 'analysis') => void;
  onProceedToScript: () => void;
  onGoToImport: () => void;
}

const PIPELINE_STEPS = [
  'Video Format & Codec Check',
  'FFmpeg Audio Extraction',
  'AssemblyAI Transcription',
  'Story & Scene Understanding',
  'Groq Myanmar Recap Script',
];

export const VideoAnalysisScreen: React.FC<VideoAnalysisScreenProps> = ({
  project,
  onUpdateProject,
  onProceedToScript,
  onGoToImport,
}) => {
  const [analyzing, setAnalyzing] = useState(false);
  const [jobState, setJobState] = useState<PipelineJobStatus | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const pollTimerRef = useRef<number | null>(null);
  const activeJobIdRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  function stopPolling() {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }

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
    const upJson = await up.json();
    if (!up.ok) {
      throw new Error(upJson.error || 'Failed to sync local video to server.');
    }
    return upJson.serverVideoId;
  }

  async function cancelProcessing() {
    const jobId = activeJobIdRef.current;
    stopPolling();
    activeJobIdRef.current = null;
    if (jobId) {
      try {
        await fetch(`/api/pipeline/cancel/${encodeURIComponent(jobId)}`, { method: 'POST' });
      } catch {
        // ignore cancel request error
      }
    }
    setAnalyzing(false);
    setJobState(null);
    setStatusMessage('');
    setError('Processing ကို ရပ်ဆိုင်းလိုက်ပါသည်။ Retry နှိပ်ပြီး ပြန်လည်စတင်နိုင်ပါသည်။');
  }

  async function runAnalysis() {
    if (!project.video) return;
    stopPolling();
    setError(null);
    setAnalyzing(true);
    setJobState(null);
    setStatusMessage('Preparing video workspace & starting Step 3 AI Processing Pipeline...');

    try {
      const serverVideoId = await ensureVideoUploaded();
      const startRes = await fetch('/api/pipeline/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverVideoId,
          originalName: project.video.fileName,
          scriptStyle: project.scriptStyle || 'natural',
        }),
      });

      const started = (await startRes.json()) as PipelineJobStatus & { error?: string };
      if (!startRes.ok) {
        throw new Error(started.error || 'Failed to start Step 3 AI processing pipeline.');
      }

      activeJobIdRef.current = started.jobId;
      setJobState(started);
      setStatusMessage(started.message);

      await new Promise<void>((resolve, reject) => {
        pollTimerRef.current = window.setInterval(async () => {
          const currentId = activeJobIdRef.current;
          if (!currentId) {
            stopPolling();
            resolve();
            return;
          }

          try {
            const stRes = await fetch(`/api/pipeline/status/${encodeURIComponent(currentId)}`);
            const stJson = (await stRes.json()) as PipelineJobStatus & { error?: string };
            if (!stRes.ok) {
              stopPolling();
              reject(new Error(stJson.error || 'Failed to check pipeline status.'));
              return;
            }

            setJobState(stJson);
            setStatusMessage(stJson.message);

            if (stJson.status === 'completed' && stJson.result) {
              stopPolling();
              activeJobIdRef.current = null;

              const analysis: MovieAnalysis = {
                ...stJson.result.analysis,
                analyzedAt: Date.now(),
              };
              const syncedSegments = recalculateTimeline(stJson.result.segments || []);
              const syncedSubtitles = generateSubtitlesFromSegments(syncedSegments);

              onUpdateProject(
                {
                  ...project,
                  video: {
                    ...project.video!,
                    serverVideoId,
                    videoCodec: stJson.result.videoInfo.videoCodec,
                    audioCodec: stJson.result.videoInfo.audioCodec,
                    hasAudio: stJson.result.videoInfo.hasAudio,
                  },
                  analysis,
                  segments: syncedSegments,
                  subtitles: syncedSubtitles,
                  status: syncedSegments.length > 0 ? 'scripted' : 'analyzed',
                  updatedAt: Date.now(),
                },
                'analysis'
              );
              resolve();
            } else if (stJson.status === 'failed') {
              stopPolling();
              activeJobIdRef.current = null;
              reject(new Error(stJson.error || stJson.message || 'AI Processing failed.'));
            } else if (stJson.status === 'cancelled') {
              stopPolling();
              activeJobIdRef.current = null;
              resolve();
            }
          } catch (pollErr) {
            stopPolling();
            activeJobIdRef.current = null;
            reject(pollErr instanceof Error ? pollErr : new Error('Pipeline polling failed.'));
          }
        }, 1000);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed.');
    } finally {
      stopPolling();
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
            FFmpeg Audio Extraction → AssemblyAI Transcription → Story Understanding &amp; Groq Myanmar Script Engine
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {analyzing ? (
            <button
              type="button"
              onClick={() => void cancelProcessing()}
              className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-sm font-semibold transition-colors cursor-pointer"
            >
              <XCircle className="w-4 h-4" />
              <span>Cancel Processing</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void runAnalysis()}
              className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>{project.analysis ? 'ပြန်လည်သုံးသပ်ရန်' : 'AI Video Analysis စတင်ရန်'}</span>
            </button>
          )}

          {project.analysis && keptCount > 0 && !analyzing && (
            <button
              type="button"
              onClick={onProceedToScript}
              className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <span>Recap Script ကြည့်ရှုရန် ({keptCount})</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {analyzing && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Loader2 className="w-5 h-5 text-blue-600 animate-spin shrink-0" />
              <div>
                <p className="text-sm font-semibold text-blue-950">
                  Step {jobState?.stepIndex || 1} of {jobState?.totalSteps || 5} — Processing Pipeline
                </p>
                <p className="text-xs text-blue-800 myanmar-text">{statusMessage}</p>
              </div>
            </div>
            <span className="font-mono text-sm font-bold text-blue-700 tabular-nums">
              {jobState?.progress ?? 5}%
            </span>
          </div>

          <div className="h-2.5 bg-blue-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-all duration-300"
              style={{ width: `${jobState?.progress ?? 5}%` }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-[11px]">
            {PIPELINE_STEPS.map((label, idx) => {
              const stepNum = idx + 1;
              const current = jobState?.stepIndex || 1;
              const done = current > stepNum || jobState?.status === 'completed';
              const active = current === stepNum;
              return (
                <div
                  key={label}
                  className={`px-2.5 py-1.5 rounded-lg border font-medium truncate ${
                    done
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : active
                      ? 'bg-white border-blue-400 text-blue-800'
                      : 'bg-blue-50/50 border-blue-100 text-slate-500'
                  }`}
                >
                  {stepNum}. {label}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-red-800 myanmar-text">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void runAnalysis()}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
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

          {/* AssemblyAI Timestamp & Speaker Utterances Summary */}
          {project.analysis.transcript && project.analysis.transcript.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowTranscript((v) => !v)}
                className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-slate-50 cursor-pointer"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <MessageSquareText className="w-4 h-4 text-blue-600" />
                  <span>
                    AssemblyAI Transcript &amp; Speaker Timestamps ({project.analysis.transcript.length} utterances)
                  </span>
                </div>
                <span className="text-xs font-semibold text-blue-600">
                  {showTranscript ? 'Hide' : 'Show'}
                </span>
              </button>
              {showTranscript && (
                <div className="px-5 pb-4 max-h-64 overflow-y-auto divide-y divide-slate-100 border-t border-slate-100">
                  {project.analysis.transcript.map((utt, idx) => (
                    <div key={`${utt.startSec}_${idx}`} className="py-2.5 text-xs space-y-1">
                      <div className="flex items-center gap-2 text-slate-500 font-mono tabular-nums">
                        <span className="font-semibold text-blue-700">
                          {formatTime(utt.startSec, true)} – {formatTime(utt.endSec, true)}
                        </span>
                        <span>·</span>
                        <span className="font-sans font-semibold text-slate-700">Speaker {utt.speaker}</span>
                      </div>
                      <p className="text-slate-800">{utt.text}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Chronological Scene Selector */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Analyzed Scenes &amp; Dialogue Timeline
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
