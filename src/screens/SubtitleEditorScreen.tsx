import React, { useEffect, useState } from 'react';
import { ArrowRight, Captions, RefreshCw } from 'lucide-react';
import type { RecapProject, SubtitleCue, SubtitleStyle } from '../types.ts';
import { formatTime, generateSubtitlesFromSegments } from '../utils/timelineSync.ts';
import { loadMediaBlob } from '../utils/storage.ts';

interface SubtitleEditorScreenProps {
  project: RecapProject;
  onUpdateProject: (updated: RecapProject) => void;
  onProceedToPreview: () => void;
  onGoToScript: () => void;
}

export const SubtitleEditorScreen: React.FC<SubtitleEditorScreenProps> = ({
  project,
  onUpdateProject,
  onProceedToPreview,
  onGoToScript,
}) => {
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [selectedCueId, setSelectedCueId] = useState<string | null>(
    project.subtitles[0]?.id || null
  );

  useEffect(() => {
    let url: string | null = null;
    loadMediaBlob(`video_${project.id}`).then((blob) => {
      if (blob) {
        url = URL.createObjectURL(blob);
        setVideoUrl(url);
      }
    });
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [project.id]);

  const style = project.subtitleStyle;
  const activeCue =
    project.subtitles.find((c) => c.id === selectedCueId) || project.subtitles[0] || null;

  function updateStyle(patch: Partial<SubtitleStyle>) {
    onUpdateProject({
      ...project,
      subtitleStyle: { ...style, ...patch },
      updatedAt: Date.now(),
    });
  }

  function updateCue(cueId: string, patch: Partial<SubtitleCue>) {
    onUpdateProject({
      ...project,
      subtitles: project.subtitles.map((c) => (c.id === cueId ? { ...c, ...patch } : c)),
      updatedAt: Date.now(),
    });
  }

  function regenerateFromVoiceTiming() {
    const fresh = generateSubtitlesFromSegments(project.segments);
    onUpdateProject({
      ...project,
      subtitles: fresh,
      updatedAt: Date.now(),
    });
    if (fresh[0]) setSelectedCueId(fresh[0].id);
  }

  if (project.segments.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
        <p className="text-base font-semibold text-slate-900 myanmar-text">
          စာတန်းထိုးရန် Recap Script မရှိသေးပါ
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

  const positionClass =
    style.position === 'top'
      ? 'top-5'
      : style.position === 'middle'
      ? 'top-1/2 -translate-y-1/2'
      : 'bottom-5';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Myanmar Unicode Subtitle Editor
          </h1>
          <p className="text-sm text-slate-600 myanmar-text mt-1">
            Noto Sans Myanmar Font ဖြင့် စာတန်းထိုးပုံစံ၊ အရွယ်အစားနှင့် အချိန်ကိုက်ညီမှုကို တိုက်ရိုက်ချိန်ညှိပါ။
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={regenerateFromVoiceTiming}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs sm:text-sm font-semibold cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Auto-Sync with Voiceover</span>
          </button>

          <button
            type="button"
            onClick={onProceedToPreview}
            className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
          >
            <span>Video Preview Studio</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Live Video + Noto Sans Myanmar Subtitle Preview */}
        <div className="lg:col-span-7 space-y-4">
          <div className="relative bg-slate-950 rounded-2xl overflow-hidden aspect-video flex items-center justify-center">
            {videoUrl ? (
              <video
                src={videoUrl}
                muted
                playsInline
                controls
                className="w-full h-full object-contain"
              />
            ) : project.video?.thumbnailDataUrl ? (
              <img
                src={project.video.thumbnailDataUrl}
                alt="Preview frame"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            ) : (
              <Captions className="w-10 h-10 text-slate-600" />
            )}

            {activeCue && (
              <div
                className={`pointer-events-none absolute left-4 right-4 flex justify-center ${positionClass}`}
              >
                <div
                  className="myanmar-text text-center px-3.5 py-1.5 rounded-lg max-w-[90%]"
                  style={{
                    fontSize: `${Math.max(13, Math.round(style.fontSize * 0.78))}px`,
                    fontWeight: style.fontWeight === 'bold' ? 700 : 400,
                    color: style.textColor,
                    backgroundColor: `rgba(15, 23, 42, ${style.bgOpacity / 100})`,
                    textShadow:
                      style.outlineWidth > 0
                        ? `0 1px ${style.outlineWidth * 2}px rgba(0,0,0,0.95)`
                        : 'none',
                  }}
                >
                  {activeCue.textMm}
                </div>
              </div>
            )}
          </div>

          {/* Subtitle Appearance Controls */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-600">Position</p>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl">
                {(['top', 'middle', 'bottom'] as const).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => updateStyle({ position: pos })}
                    className={`py-2 min-h-[38px] rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                      style.position === pos ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    {pos}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-600">Text Style & Color</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updateStyle({ fontWeight: style.fontWeight === 'bold' ? 'normal' : 'bold' })
                  }
                  className={`px-3.5 py-2 min-h-[40px] rounded-xl border text-xs font-semibold cursor-pointer ${
                    style.fontWeight === 'bold'
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  Bold
                </button>
                {['#FFFFFF', '#FDE047', '#38BDF8'].map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Color ${hex}`}
                    onClick={() => updateStyle({ textColor: hex })}
                    className={`w-9 h-9 rounded-xl border-2 cursor-pointer ${
                      style.textColor === hex ? 'border-blue-600 scale-105' : 'border-slate-300'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-medium text-slate-700">
                <span>Font Size (Noto Sans Myanmar)</span>
                <span className="font-mono tabular-nums">{style.fontSize}px</span>
              </div>
              <input
                type="range"
                min={16}
                max={34}
                step={1}
                value={style.fontSize}
                onChange={(e) => updateStyle({ fontSize: parseInt(e.target.value, 10) })}
                className="w-full accent-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-medium text-slate-700">
                <span>Background Box Opacity</span>
                <span className="font-mono tabular-nums">{style.bgOpacity}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={90}
                step={5}
                value={style.bgOpacity}
                onChange={(e) => updateStyle({ bgOpacity: parseInt(e.target.value, 10) })}
                className="w-full accent-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-medium text-slate-700">
                <span>Text Shadow / Outline</span>
                <span className="font-mono tabular-nums">{style.outlineWidth}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={4}
                step={1}
                value={style.outlineWidth}
                onChange={(e) => updateStyle({ outlineWidth: parseInt(e.target.value, 10) })}
                className="w-full accent-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-medium text-slate-700">
                <span>Edge Margin</span>
                <span className="font-mono tabular-nums">{style.marginPx}px</span>
              </div>
              <input
                type="range"
                min={16}
                max={120}
                step={4}
                value={style.marginPx}
                onChange={(e) => updateStyle({ marginPx: parseInt(e.target.value, 10) })}
                className="w-full accent-blue-600"
              />
            </div>
          </div>
        </div>

        {/* Subtitle Cue List */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Myanmar Subtitle Cues ({project.subtitles.length})
            </h2>
            <span className="text-xs text-slate-500">Unicode · Noto Sans Myanmar</span>
          </div>

          <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-100">
            {project.subtitles.map((cue) => {
              const selected = cue.id === activeCue?.id;
              return (
                <div
                  key={cue.id}
                  onClick={() => setSelectedCueId(cue.id)}
                  className={`p-3.5 space-y-2 transition-colors cursor-pointer ${
                    selected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
                    <span>#{cue.index}</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        value={cue.startTime}
                        onChange={(e) =>
                          updateCue(cue.id, { startTime: Math.max(0, parseFloat(e.target.value) || 0) })
                        }
                        className="w-16 px-1.5 py-1 rounded border border-slate-200 bg-white text-right text-xs"
                      />
                      <span>→</span>
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        value={cue.endTime}
                        onChange={(e) =>
                          updateCue(cue.id, { endTime: Math.max(cue.startTime + 0.2, parseFloat(e.target.value) || 0) })
                        }
                        className="w-16 px-1.5 py-1 rounded border border-slate-200 bg-white text-right text-xs"
                      />
                      <span className="text-slate-400">({formatTime(cue.startTime, true)})</span>
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    value={cue.textMm}
                    onChange={(e) => updateCue(cue.id, { textMm: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 myanmar-text focus:border-blue-500 focus:outline-none"
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
