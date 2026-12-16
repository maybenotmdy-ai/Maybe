import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Film, Loader2, Play } from 'lucide-react';
import type { RecapProject, RenderSettings } from '../types.ts';
import { loadMediaBlob } from '../utils/storage.ts';
import { recalculateTimeline } from '../utils/timelineSync.ts';

interface RenderProgressScreenProps {
  project: RecapProject;
  onUpdateProject: (updated: RecapProject, incrementUsage?: 'render') => void;
  onProceedToExport: () => void;
  onGoToImport: () => void;
}

const ASPECT_RATIOS: Array<{ id: RenderSettings['aspectRatio']; label: string; desc: string }> = [
  { id: '16:9', label: '16:9', desc: 'YouTube Landscape' },
  { id: '9:16', label: '9:16', desc: 'TikTok / Reels' },
  { id: '1:1', label: '1:1', desc: 'Square Feed' },
  { id: '4:5', label: '4:5', desc: 'Social Portrait' },
];

const RESOLUTIONS: Array<{ id: RenderSettings['resolution']; label: string }> = [
  { id: '480p', label: '480p (Fast)' },
  { id: '720p', label: '720p (HD)' },
  { id: '1080p', label: '1080p (Full HD)' },
];

export const RenderProgressScreen: React.FC<RenderProgressScreenProps> = ({
  project,
  onUpdateProject,
  onProceedToExport,
  onGoToImport,
}) => {
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);

  const rs = project.renderSettings;

  function updateRenderSettings(patch: Partial<RenderSettings>) {
    onUpdateProject({
      ...project,
      renderSettings: { ...rs, ...patch },
      updatedAt: Date.now(),
    });
  }

  useEffect(() => {
    if (!jobId || !rendering) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/render/status/${encodeURIComponent(jobId)}`);
        if (!res.ok) return;
        const job = await res.json();
        setProgress(job.progress || 0);
        setStage(job.stage || 'Rendering...');

        if (job.status === 'completed') {
          clearInterval(timer);
          setRendering(false);
          onUpdateProject(
            {
              ...project,
              status: 'rendered',
              renderOutput: {
                jobId: job.jobId,
                renderId: job.renderId,
                downloadUrl: job.downloadUrl,
                fileSizeBytes: job.fileSizeBytes || 0,
                durationSec: job.durationSec || 0,
                renderedAt: Date.now(),
                width: job.width || 1280,
                height: job.height || 720,
              },
              updatedAt: Date.now(),
            },
            'render'
          );
        } else if (job.status === 'failed') {
          clearInterval(timer);
          setRendering(false);
          setError(job.error || 'Video rendering failed.');
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 800);

    return () => clearInterval(timer);
  }, [jobId, rendering]);

  async function ensureAssetsSyncedOnServer(): Promise<string> {
    if (!project.video) {
      throw new Error('Source video is missing.');
    }
    let serverVideoId = project.video.serverVideoId;
    let videoExists = false;

    if (serverVideoId) {
      const check = await fetch(`/api/videos/${encodeURIComponent(serverVideoId)}/exists`);
      if (check.ok) {
        const j = await check.json();
        videoExists = Boolean(j.exists);
      }
    }

    if (!videoExists) {
      setStage('Uploading local video file to FFmpeg render workspace...');
      const blob = await loadMediaBlob(`video_${project.id}`);
      if (!blob) {
        throw new Error('Local video file not found. Please re-import the video.');
      }
      const form = new FormData();
      form.append('video', blob, project.video.fileName);
      const up = await fetch('/api/videos/upload', { method: 'POST', body: form });
      if (!up.ok) throw new Error('Failed to sync video to server.');
      const upData = await up.json();
      serverVideoId = upData.serverVideoId;
    }

    // Rehydrate any audio blobs stored locally in IndexedDB
    for (const seg of project.segments) {
      if (seg.keep && seg.audioId && seg.audioUrl) {
        const ping = await fetch(seg.audioUrl, { method: 'HEAD' }).catch(() => null);
        if (!ping || !ping.ok) {
          const audioBlob = await loadMediaBlob(`audio_${seg.audioId}`);
          if (audioBlob) {
            const form = new FormData();
            form.append('audioId', seg.audioId);
            form.append('audio', audioBlob, `${seg.audioId}.wav`);
            await fetch('/api/audio/rehydrate', { method: 'POST', body: form });
          }
        }
      }
    }

    return serverVideoId!;
  }

  async function handleStartRender() {
    setError(null);
    setRendering(true);
    setProgress(4);
    setStage('Verifying source video and voiceover tracks...');

    try {
      const serverVideoId = await ensureAssetsSyncedOnServer();
      const syncedSegments = recalculateTimeline(project.segments);

      setStage('Starting FFmpeg MP4 render job...');
      const res = await fetch('/api/render/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverVideoId,
          segments: syncedSegments,
          subtitles: project.subtitles,
          subtitleStyle: project.subtitleStyle,
          renderSettings: rs,
          voiceVolume: project.voiceSettings.volume,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not start render job.');
      }
      setJobId(data.jobId);
      setProgress(data.progress || 8);
      setStage(data.stage || 'Rendering MP4...');
    } catch (err) {
      setRendering(false);
      setError(err instanceof Error ? err.message : 'Render initialization failed.');
    }
  }

  if (!project.video || project.segments.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
        <p className="text-base font-semibold text-slate-900 myanmar-text">
          Render ပြုလုပ်ရန် Video နှင့် Script အဆင်သင့်မဖြစ်သေးပါ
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

  const keptCount = project.segments.filter((s) => s.keep).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Professional MP4 Video Rendering
          </h1>
          <p className="text-sm text-slate-600 myanmar-text mt-1">
            မူရင်း Video အသံကို ဖျောက်ပြီး AI Voiceover နှင့် Noto Sans Myanmar Subtitle များကို MP4 အဖြစ် ပေါင်းစပ်ထုတ်ယူပါ။
          </p>
        </div>

        {project.renderOutput && !rendering && (
          <button
            type="button"
            onClick={onProceedToExport}
            className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer"
          >
            <span>Preview & Download MP4</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Render Configuration */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-6">
        <div className="space-y-2.5">
          <p className="text-xs font-semibold text-slate-600">Video Aspect Ratio</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {ASPECT_RATIOS.map((ar) => (
              <button
                key={ar.id}
                type="button"
                disabled={rendering}
                onClick={() => updateRenderSettings({ aspectRatio: ar.id })}
                className={`p-3.5 min-h-[44px] rounded-xl border text-left transition-colors cursor-pointer ${
                  rs.aspectRatio === ar.id
                    ? 'bg-blue-50 border-blue-500 text-blue-950'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
                }`}
              >
                <p className="text-sm font-bold font-mono">{ar.label}</p>
                <p className="text-xs text-slate-500 mt-0.5">{ar.desc}</p>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2 border-t border-slate-100">
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-slate-600">Output Resolution</p>
            <div className="grid grid-cols-3 gap-2">
              {RESOLUTIONS.map((resOpt) => (
                <button
                  key={resOpt.id}
                  type="button"
                  disabled={rendering}
                  onClick={() => updateRenderSettings({ resolution: resOpt.id })}
                  className={`px-3 py-2.5 min-h-[44px] rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    rs.resolution === resOpt.id
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
                  }`}
                >
                  {resOpt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-600">Audio & Subtitle Pipeline</p>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-700 space-y-1 myanmar-text">
              <p>· မူရင်း Video အသံ: Muted (0%)</p>
              <p>· AI Voiceover Mix: {keptCount} scenes · {project.voiceSettings.volume}% volume</p>
              <p>· Subtitle Burn-in: {project.subtitles.length} cues · Noto Sans Myanmar</p>
            </div>
          </div>
        </div>

        <div className="pt-2">
          <button
            type="button"
            disabled={rendering}
            onClick={() => void handleStartRender()}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            {rendering ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            <span>{rendering ? 'MP4 Render လုပ်နေပါသည်...' : 'Final MP4 Render စတင်ရန်'}</span>
          </button>
        </div>
      </div>

      {/* Real FFmpeg Progress Card */}
      {(rendering || (progress === 100 && project.renderOutput)) && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              {rendering ? (
                <Loader2 className="w-5 h-5 text-blue-600 animate-spin" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              )}
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {rendering ? 'Rendering MP4 Video' : 'MP4 Render Complete'}
                </p>
                <p className="text-xs text-slate-500">{stage}</p>
              </div>
            </div>
            <span className="font-mono text-base font-bold text-blue-700 tabular-nums">
              {progress}%
            </span>
          </div>

          <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                progress === 100 ? 'bg-emerald-600' : 'bg-blue-600'
              }`}
              style={{ width: `${progress}%` }}
            />
          </div>

          {!rendering && project.renderOutput && (
            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-600 font-mono tabular-nums">
                {project.renderOutput.width}×{project.renderOutput.height} ·{' '}
                {project.renderOutput.durationSec}s · MP4 Ready
              </span>
              <button
                type="button"
                onClick={onProceedToExport}
                className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer"
              >
                <Film className="w-4 h-4" />
                <span>Preview & Save MP4</span>
              </button>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-1 text-sm text-red-800">
            <p className="font-semibold">Render Error</p>
            <p className="myanmar-text text-xs">{error}</p>
          </div>
        </div>
      )}
    </div>
  );
};
