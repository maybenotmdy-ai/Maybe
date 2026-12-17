import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Maximize2, Pause, Play, RotateCcw } from 'lucide-react';
import type { RecapProject } from '../types.ts';
import { formatTime, recalculateTimeline } from '../utils/timelineSync.ts';
import { loadMediaBlob } from '../utils/storage.ts';

interface VideoPreviewStudioScreenProps {
  project: RecapProject;
  onProceedToRender: () => void;
  onGoToVoiceover: () => void;
}

export const VideoPreviewStudioScreen: React.FC<VideoPreviewStudioScreenProps> = ({
  project,
  onProceedToRender,
  onGoToVoiceover,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef<number>(0);
  const activeSegIdRef = useRef<string | null>(null);

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [timelineTime, setTimelineTime] = useState(0);

  const keptSegments = useMemo(
    () => recalculateTimeline(project.segments).filter((s) => s.keep),
    [project.segments]
  );

  const totalDuration = useMemo(() => {
    const last = keptSegments[keptSegments.length - 1];
    return last?.timelineEnd || 0;
  }, [keptSegments]);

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
      if (voiceAudioRef.current) {
        voiceAudioRef.current.pause();
      }
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [project.id]);

  // Sync video & voiceover audio to timelineTime
  function syncMediaToTimeline(t: number, isPlaying: boolean) {
    const seg = keptSegments.find(
      (s) => s.timelineStart !== undefined && s.timelineEnd !== undefined && t >= s.timelineStart && t < s.timelineEnd
    );
    if (!seg || seg.timelineStart === undefined || seg.timelineEnd === undefined) return;

    const slotDur = Math.max(0.5, seg.timelineEnd - seg.timelineStart);
    const srcDur = Math.max(0.5, seg.sourceEnd - seg.sourceStart);
    const offsetInSlot = Math.max(0, t - seg.timelineStart);
    const ratio = offsetInSlot / slotDur;
    const targetVideoTime = seg.sourceStart + ratio * srcDur;

    const videoEl = videoRef.current;
    if (videoEl) {
      if (Math.abs(videoEl.currentTime - targetVideoTime) > 0.35) {
        videoEl.currentTime = targetVideoTime;
      }
      const desiredRate = Math.max(0.55, Math.min(1.85, srcDur / slotDur));
      videoEl.playbackRate = desiredRate;
      if (isPlaying && videoEl.paused) {
        void videoEl.play().catch(() => undefined);
      } else if (!isPlaying && !videoEl.paused) {
        videoEl.pause();
      }
    }

    // Trigger voiceover clip when entering a new segment
    if (activeSegIdRef.current !== seg.id) {
      activeSegIdRef.current = seg.id;
      if (voiceAudioRef.current) {
        voiceAudioRef.current.pause();
        voiceAudioRef.current = null;
      }
      if (isPlaying && seg.audioUrl) {
        const audio = new Audio(seg.audioUrl);
        audio.volume = Math.max(0, Math.min(1, project.voiceSettings.volume / 100));
        audio.currentTime = Math.min(offsetInSlot, seg.measuredAudioDurationSec || offsetInSlot);
        voiceAudioRef.current = audio;
        void audio.play().catch(() => undefined);
      }
    }
  }

  useEffect(() => {
    if (!playing) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
      if (voiceAudioRef.current && !voiceAudioRef.current.paused) voiceAudioRef.current.pause();
      return;
    }

    lastTickRef.current = performance.now();
    const tick = (now: number) => {
      const dt = (now - lastTickRef.current) / 1000;
      lastTickRef.current = now;

      setTimelineTime((prev) => {
        const next = prev + dt;
        if (next >= totalDuration) {
          setPlaying(false);
          activeSegIdRef.current = null;
          return 0;
        }
        syncMediaToTimeline(next, true);
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, totalDuration]);

  function handleSeek(nextTime: number) {
    activeSegIdRef.current = null;
    setTimelineTime(nextTime);
    syncMediaToTimeline(nextTime, playing);
  }

  function handleTogglePlay() {
    if (!playing) {
      activeSegIdRef.current = null;
      syncMediaToTimeline(timelineTime, true);
      setPlaying(true);
    } else {
      setPlaying(false);
    }
  }

  function handleFullscreen() {
    containerRef.current?.requestFullscreen?.().catch(() => undefined);
  }

  const activeSubtitle = project.subtitles.find(
    (c) => timelineTime >= c.startTime && timelineTime <= c.endTime
  );
  const subStyle = project.subtitleStyle;
  const hasBgBox = subStyle.bgOpacity > 5;
  const outlineW = Math.min(4, Math.max(1, subStyle.outlineWidth || 2));
  const outlineShadow = hasBgBox
    ? 'none'
    : [
        `-${outlineW}px -${outlineW}px 0 rgba(0,0,0,0.95)`,
        `${outlineW}px -${outlineW}px 0 rgba(0,0,0,0.95)`,
        `-${outlineW}px ${outlineW}px 0 rgba(0,0,0,0.95)`,
        `${outlineW}px ${outlineW}px 0 rgba(0,0,0,0.95)`,
        `0 ${outlineW + 1}px ${outlineW * 2}px rgba(0,0,0,0.9)`,
      ].join(', ');
  const safeOffsetPx = Math.max(20, Math.round(subStyle.marginPx * 0.36));
  const subPosStyle: React.CSSProperties =
    subStyle.position === 'top'
      ? { top: `${safeOffsetPx}px` }
      : subStyle.position === 'middle'
        ? { top: '50%', transform: 'translateY(-50%)' }
        : { bottom: `${safeOffsetPx}px` };

  if (keptSegments.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
        <p className="text-base font-semibold text-slate-900 myanmar-text">
          Preview ကြည့်ရှုရန် Scene များ မရှိသေးပါ
        </p>
        <button
          type="button"
          onClick={onGoToVoiceover}
          className="px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 text-white text-sm font-semibold cursor-pointer"
        >
          Voiceover Studio သို့ သွားရန်
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Video Preview Studio</h1>
          <p className="text-sm text-slate-600 myanmar-text mt-1">
            Render မလုပ်မီ 9:16 Vertical Video၊ AI Voiceover နှင့် မြန်မာ Subtitle အချိန်ကိုက်ညီမှုကို အစမ်းကြည့်ရှုစစ်ဆေးပါ။
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            onProceedToRender();
          }}
          className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
        >
          <span>MP4 Render ပြုလုပ်ရန်</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* Sticky 9:16 Synchronized Multi-Track Preview Player */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="sticky top-14 lg:top-20 z-20 bg-slate-100/95 backdrop-blur-sm py-3 px-4 flex justify-center border-b border-slate-200">
          <div
            ref={containerRef}
            className="relative w-full max-w-[235px] sm:max-w-[270px] aspect-[9/16] bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center shadow-sm"
          >
            {videoUrl ? (
              <video
                ref={videoRef}
                src={videoUrl}
                muted
                playsInline
                className="w-full h-full object-cover"
              />
            ) : (
              <p className="text-xs text-slate-400">Source video loading...</p>
            )}

            {activeSubtitle && activeSubtitle.textMm.trim().length > 0 && (
              <div
                className="pointer-events-none absolute left-3 right-3 flex justify-center"
                style={subPosStyle}
              >
                <div
                  className="myanmar-text text-center px-2 py-1 rounded-md max-w-[94%] leading-snug"
                  style={{
                    fontSize: `${Math.max(12, Math.round(subStyle.fontSize * 0.58))}px`,
                    fontWeight: subStyle.fontWeight === 'bold' ? 700 : 400,
                    color: subStyle.textColor,
                    backgroundColor: hasBgBox
                      ? `rgba(15, 23, 42, ${subStyle.bgOpacity / 100})`
                      : 'transparent',
                    textShadow: outlineShadow,
                  }}
                >
                  {activeSubtitle.textMm}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Transport & Timeline */}
        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleTogglePlay}
              className="w-11 h-11 rounded-xl bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                handleSeek(0);
              }}
              className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <div className="flex-1 flex items-center gap-3">
              <span className="font-mono text-xs text-slate-600 tabular-nums">
                {formatTime(timelineTime, true)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(1, totalDuration)}
                step={0.05}
                value={timelineTime}
                onChange={(e) => handleSeek(parseFloat(e.target.value))}
                className="flex-1 accent-blue-600"
              />
              <span className="font-mono text-xs text-slate-600 tabular-nums">
                {formatTime(totalDuration, true)}
              </span>
            </div>

            <button
              type="button"
              onClick={handleFullscreen}
              className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>

          {/* Visual Scene Track */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-500">
              Recap Timeline ({keptSegments.length} scenes · Original audio muted · AI voiceover active)
            </p>
            <div className="flex gap-1 overflow-x-auto pb-1">
              {keptSegments.map((seg) => {
                const start = seg.timelineStart || 0;
                const end = seg.timelineEnd || 0;
                const isActive = timelineTime >= start && timelineTime < end;
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => handleSeek(start)}
                    className={`px-3 py-2 rounded-xl border text-left shrink-0 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-50 border-blue-500 text-blue-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
                    }`}
                  >
                    <p className="text-[11px] font-semibold tabular-nums">
                      Scene {seg.index} · {(end - start).toFixed(1)}s
                    </p>
                    <p className="text-[11px] text-slate-500 myanmar-text truncate max-w-[140px]">
                      {seg.narrationMm}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
