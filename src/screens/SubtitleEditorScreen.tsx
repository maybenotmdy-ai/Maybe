import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Captions,
  Plus,
  RefreshCw,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { RecapProject, SubtitleCue, SubtitleStyle } from '../types.ts';
import {
  fixSubtitleCueOverlaps,
  formatTime,
  generateSubtitlesFromSegments,
  recalculateTimeline,
  validateSubtitleCues,
} from '../utils/timelineSync.ts';
import { loadMediaBlob } from '../utils/storage.ts';

interface SubtitleEditorScreenProps {
  project: RecapProject;
  onUpdateProject: (updated: RecapProject) => void;
  onProceedToPreview: () => void;
  onGoToScript: () => void;
}

function buildOutlineTextShadow(outlineWidth: number): string {
  if (!outlineWidth || outlineWidth <= 0) return 'none';
  const w = Math.min(4, outlineWidth);
  return [
    `-${w}px -${w}px 0 rgba(0,0,0,0.95)`,
    `${w}px -${w}px 0 rgba(0,0,0,0.95)`,
    `-${w}px ${w}px 0 rgba(0,0,0,0.95)`,
    `${w}px ${w}px 0 rgba(0,0,0,0.95)`,
    `0 ${w + 1}px ${w * 2}px rgba(0,0,0,0.9)`,
  ].join(', ');
}

export const SubtitleEditorScreen: React.FC<SubtitleEditorScreenProps> = ({
  project,
  onUpdateProject,
  onProceedToPreview,
  onGoToScript,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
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

  const syncedSegments = useMemo(
    () => recalculateTimeline(project.segments).filter((s) => s.keep),
    [project.segments]
  );
  const totalTimelineDuration = useMemo(() => {
    const last = syncedSegments[syncedSegments.length - 1];
    return last?.timelineEnd || 0;
  }, [syncedSegments]);

  const validation = useMemo(
    () => validateSubtitleCues(project.subtitles, totalTimelineDuration),
    [project.subtitles, totalTimelineDuration]
  );

  const style = project.subtitleStyle;
  const activeCue =
    project.subtitles.find((c) => c.id === selectedCueId) || project.subtitles[0] || null;

  function seekVideoToTimelineCue(cue: SubtitleCue) {
    const v = videoRef.current;
    if (!v || syncedSegments.length === 0) return;
    const seg =
      syncedSegments.find(
        (s) =>
          s.timelineStart !== undefined &&
          s.timelineEnd !== undefined &&
          cue.startTime >= s.timelineStart &&
          cue.startTime <= s.timelineEnd
      ) || syncedSegments[0];
    if (!seg || seg.timelineStart === undefined || seg.timelineEnd === undefined) return;
    const slotDur = Math.max(0.5, seg.timelineEnd - seg.timelineStart);
    const srcDur = Math.max(0.5, seg.sourceEnd - seg.sourceStart);
    const ratio = Math.max(0, Math.min(1, (cue.startTime - seg.timelineStart) / slotDur));
    const srcTime = seg.sourceStart + ratio * srcDur;
    if (Number.isFinite(srcTime)) {
      v.currentTime = srcTime;
    }
  }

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

  function addNewCue() {
    const sorted = [...project.subtitles].sort((a, b) => a.startTime - b.startTime);
    const lastEnd = sorted.length > 0 ? sorted[sorted.length - 1].endTime : 0;
    const start = Number(lastEnd.toFixed(2));
    const end = Number((start + 2.0).toFixed(2));
    const newId = `sub_manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newCue: SubtitleCue = {
      id: newId,
      segmentId: syncedSegments[syncedSegments.length - 1]?.id || 'manual',
      index: project.subtitles.length + 1,
      startTime: start,
      endTime: end,
      textMm: 'စာတန်းအသစ်...',
    };
    const next = [...project.subtitles, newCue].map((c, idx) => ({ ...c, index: idx + 1 }));
    onUpdateProject({
      ...project,
      subtitles: next,
      updatedAt: Date.now(),
    });
    setSelectedCueId(newId);
  }

  function deleteCue(cueId: string) {
    const remaining = project.subtitles
      .filter((c) => c.id !== cueId)
      .map((c, idx) => ({ ...c, index: idx + 1 }));
    onUpdateProject({
      ...project,
      subtitles: remaining,
      updatedAt: Date.now(),
    });
    if (selectedCueId === cueId) {
      setSelectedCueId(remaining[0]?.id || null);
    }
  }

  function handleFixOverlaps() {
    const fixed = fixSubtitleCueOverlaps(project.subtitles);
    onUpdateProject({
      ...project,
      subtitles: fixed,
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

  const safeOffsetPx = Math.max(18, Math.round(style.marginPx * 0.34));
  const subPositionStyle: React.CSSProperties =
    style.position === 'top'
      ? { top: `${safeOffsetPx}px` }
      : style.position === 'middle'
        ? { top: '50%', transform: 'translateY(-50%)' }
        : { bottom: `${safeOffsetPx}px` };

  const hasBgBox = style.bgOpacity > 5;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Myanmar Unicode Subtitle Editor
          </h1>
          <p className="text-sm text-slate-600 myanmar-text mt-1">
            Noto Sans Myanmar Font ဖြင့် 9:16 Vertical Preview ပေါ်တွင် စာတန်းထိုးပုံစံ၊ အချိန်နှင့် စာသားများကို တိုက်ရိုက်ချိန်ညှိပါ။
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={regenerateFromVoiceTiming}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs sm:text-sm font-semibold cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Auto-Sync Voiceover</span>
          </button>

          <button
            type="button"
            onClick={addNewCue}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-white hover:border-blue-400 text-slate-800 text-xs sm:text-sm font-semibold cursor-pointer"
          >
            <Plus className="w-4 h-4 text-blue-600" />
            <span>Add Subtitle</span>
          </button>

          <button
            type="button"
            onClick={onProceedToPreview}
            className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
          >
            <span>Preview Studio</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Sticky 9:16 Live Preview + Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Sticky 9:16 Preview Container — stays visible at top while scrolling settings or cues */}
        <div className="lg:col-span-5 sticky top-14 lg:top-20 z-20 bg-slate-50/95 lg:bg-transparent backdrop-blur-sm py-2 lg:py-0">
          <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-2.5 shadow-sm">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
              <span>9:16 Live Subtitle Preview (720×1280)</span>
              <span className="font-mono text-blue-700">
                {activeCue ? `#${activeCue.index} · ${formatTime(activeCue.startTime, true)}` : 'Noto Sans Myanmar'}
              </span>
            </div>

            <div className="relative w-full max-w-[205px] sm:max-w-[235px] lg:max-w-[270px] mx-auto aspect-[9/16] bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center">
              {videoUrl ? (
                <video
                  ref={videoRef}
                  src={videoUrl}
                  muted
                  playsInline
                  controls
                  className="w-full h-full object-cover"
                />
              ) : project.video?.thumbnailDataUrl ? (
                <img
                  src={project.video.thumbnailDataUrl}
                  alt="Preview frame"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Captions className="w-10 h-10 text-slate-500" />
              )}

              {activeCue && activeCue.textMm.trim().length > 0 && (
                <div
                  className="pointer-events-none absolute left-3 right-3 flex justify-center"
                  style={subPositionStyle}
                >
                  <div
                    className="myanmar-text text-center px-2 py-1 rounded-md max-w-[94%] leading-snug"
                    style={{
                      fontSize: `${Math.max(12, Math.round(style.fontSize * 0.56))}px`,
                      fontWeight: style.fontWeight === 'bold' ? 700 : 400,
                      color: style.textColor,
                      backgroundColor: hasBgBox
                        ? `rgba(15, 23, 42, ${style.bgOpacity / 100})`
                        : 'transparent',
                      textShadow: hasBgBox ? 'none' : buildOutlineTextShadow(style.outlineWidth),
                    }}
                  >
                    {activeCue.textMm}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Timing Warnings, Style Controls & Subtitle Cue List */}
        <div className="lg:col-span-7 space-y-5">
          {!validation.valid && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-900 myanmar-text">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  {validation.warnings.map((w, idx) => (
                    <p key={idx}>{w}</p>
                  ))}
                </div>
              </div>
              {(validation.overlapCount > 0 || validation.invalidRangeCount > 0) && (
                <button
                  type="button"
                  onClick={handleFixOverlaps}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-amber-900 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>Overlap ရှင်းလင်းရန်</span>
                </button>
              )}
            </div>
          )}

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
                    className={`py-2 min-h-[40px] rounded-lg text-xs font-semibold capitalize cursor-pointer ${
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
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updateStyle({ fontWeight: style.fontWeight === 'bold' ? 'normal' : 'bold' })
                  }
                  className={`px-3 py-2 min-h-[38px] rounded-xl border text-xs font-semibold cursor-pointer ${
                    style.fontWeight === 'bold'
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  Bold
                </button>
                {['#FFFFFF', '#FDE047', '#38BDF8', '#4ADE80'].map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Color ${hex}`}
                    onClick={() => updateStyle({ textColor: hex })}
                    className={`w-8 h-8 rounded-xl border-2 cursor-pointer ${
                      style.textColor.toUpperCase() === hex
                        ? 'border-blue-600 scale-105'
                        : 'border-slate-300'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                  <input
                    type="color"
                    value={style.textColor}
                    onChange={(e) => updateStyle({ textColor: e.target.value })}
                    className="w-8 h-8 rounded-lg border border-slate-200 cursor-pointer bg-white p-0.5"
                    aria-label="Custom subtitle color"
                  />
                </label>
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
                <span>Black Outline Thickness</span>
                <span className="font-mono tabular-nums">{style.outlineWidth}px</span>
              </div>
              <input
                type="range"
                min={1}
                max={4}
                step={1}
                value={style.outlineWidth}
                onChange={(e) => updateStyle({ outlineWidth: parseInt(e.target.value, 10) })}
                className="w-full accent-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-medium text-slate-700">
                <span>Safe Area Edge Margin</span>
                <span className="font-mono tabular-nums">{style.marginPx}px</span>
              </div>
              <input
                type="range"
                min={32}
                max={140}
                step={4}
                value={style.marginPx}
                onChange={(e) => updateStyle({ marginPx: parseInt(e.target.value, 10) })}
                className="w-full accent-blue-600"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-medium text-slate-700">
                <span>Background Box (0% = Outline Only)</span>
                <span className="font-mono tabular-nums">{style.bgOpacity}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={80}
                step={5}
                value={style.bgOpacity}
                onChange={(e) => updateStyle({ bgOpacity: parseInt(e.target.value, 10) })}
                className="w-full accent-blue-600"
              />
            </div>
          </div>

          {/* Subtitle Cue List */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Myanmar Subtitle Cues ({project.subtitles.length})
                </h2>
                <p className="text-[11px] text-slate-500">Unicode · Noto Sans Myanmar (No Zawgyi)</p>
              </div>
              <button
                type="button"
                onClick={addNewCue}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>စာတန်းအသစ်ထည့်ရန်</span>
              </button>
            </div>

            <div className="divide-y divide-slate-100">
              {project.subtitles.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 myanmar-text space-y-2">
                  <p>Subtitle Cue မရှိသေးပါ။ Auto-Sync Voiceover သို့မဟုတ် စာတန်းအသစ်ထည့်ရန် နှိပ်ပါ။</p>
                </div>
              ) : (
                project.subtitles.map((cue) => {
                  const selected = cue.id === activeCue?.id;
                  return (
                    <div
                      key={cue.id}
                      onClick={() => {
                        setSelectedCueId(cue.id);
                        seekVideoToTimelineCue(cue);
                      }}
                      className={`p-3.5 space-y-2 transition-colors cursor-pointer ${
                        selected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
                        <span className="font-semibold text-slate-700">#{cue.index}</span>
                        <div className="flex items-center gap-1.5">
                          <label className="sr-only" htmlFor={`start_${cue.id}`}>Start</label>
                          <input
                            id={`start_${cue.id}`}
                            type="number"
                            step={0.1}
                            min={0}
                            value={cue.startTime}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              const nextStart = Math.max(0, parseFloat(e.target.value) || 0);
                              updateCue(cue.id, {
                                startTime: nextStart,
                                endTime: Math.max(nextStart + 0.25, cue.endTime),
                              });
                            }}
                            className="w-16 px-1.5 py-1 rounded border border-slate-200 bg-white text-right text-xs"
                          />
                          <span>→</span>
                          <label className="sr-only" htmlFor={`end_${cue.id}`}>End</label>
                          <input
                            id={`end_${cue.id}`}
                            type="number"
                            step={0.1}
                            min={0}
                            value={cue.endTime}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              updateCue(cue.id, {
                                endTime: Math.max(cue.startTime + 0.25, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="w-16 px-1.5 py-1 rounded border border-slate-200 bg-white text-right text-xs"
                          />
                          <button
                            type="button"
                            aria-label={`Delete subtitle ${cue.index}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteCue(cue.id);
                            }}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <textarea
                        rows={2}
                        value={cue.textMm}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedCueId(cue.id);
                        }}
                        onChange={(e) => updateCue(cue.id, { textMm: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 myanmar-text focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
