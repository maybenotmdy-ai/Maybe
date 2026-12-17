import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react';
import type { RecapProject } from '../types.ts';
import { formatBytes, formatTime } from '../utils/timelineSync.ts';

interface ExportDownloadScreenProps {
  project: RecapProject;
  onRerender: () => void;
  onGoToRender: () => void;
}

export const ExportDownloadScreen: React.FC<ExportDownloadScreenProps> = ({
  project,
  onRerender,
  onGoToRender,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(project.renderOutput?.durationSec || 0);
  const [hasPreviewed, setHasPreviewed] = useState(false);

  const output = project.renderOutput;

  if (!output) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
        <p className="text-base font-semibold text-slate-900 myanmar-text">
          Render ပြီးစီးထားသော MP4 Video မရှိသေးပါ
        </p>
        <button
          type="button"
          onClick={onGoToRender}
          className="px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 text-white text-sm font-semibold cursor-pointer"
        >
          Render စာမျက်နှာသို့ သွားရန်
        </button>
      </div>
    );
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
      setPlaying(true);
      setHasPreviewed(true);
    } else {
      v.pause();
      setPlaying(false);
    }
  }

  function seekTo(val: number) {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = val;
    setCurrentTime(val);
  }

  function openFullscreen() {
    videoRef.current?.requestFullscreen?.().catch(() => undefined);
  }

  const downloadHref = `${output.downloadUrl}?download=1`;
  const cleanFileName = `${project.name.replace(/[^a-zA-Z0-9_\u1000-\u109F-]+/g, '_')}_NT_Recap.mp4`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Export & Download MP4</h1>
          <p className="text-sm text-slate-600 myanmar-text mt-1">
            Render ပြီးစီးသွားသော Video ကို စိတ်ကြိုက် Preview ကြည့်ရှုစစ်ဆေးပြီးမှ ဖုန်း/စက်ထဲသို့ MP4 အဖြစ် သိမ်းဆည်းနိုင်ပါသည်။
          </p>
        </div>

        <button
          type="button"
          onClick={onRerender}
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs sm:text-sm font-semibold cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Re-render Options</span>
        </button>
      </div>

      {/* Final MP4 Preview Player */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="bg-slate-100 py-4 px-3 flex items-center justify-center">
          <div
            className={`relative bg-slate-950 rounded-xl overflow-hidden shadow-md ${
              output.height > output.width
                ? Math.abs(output.width / output.height - 9 / 16) < 0.08
                  ? 'w-full max-w-[270px] sm:max-w-[310px] aspect-[9/16]'
                  : 'w-full max-w-[320px] sm:max-w-[360px] aspect-[4/5]'
                : output.width === output.height
                ? 'w-full max-w-[360px] sm:max-w-[400px] aspect-square'
                : 'w-full aspect-video'
            }`}
          >
            <video
              ref={videoRef}
              src={output.downloadUrl}
              playsInline
              onPlay={() => {
                setPlaying(true);
                setHasPreviewed(true);
              }}
              onPause={() => setPlaying(false)}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) setDuration(d);
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onEnded={() => setPlaying(false)}
              className="w-full h-full object-cover"
            />
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-5">
          {/* Player Controls */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={togglePlay}
              className="w-11 h-11 rounded-xl bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
            </button>

            <div className="flex-1 flex items-center gap-3">
              <span className="font-mono text-xs text-slate-600 tabular-nums">
                {formatTime(currentTime, true)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(1, duration)}
                step={0.05}
                value={currentTime}
                onChange={(e) => seekTo(parseFloat(e.target.value))}
                className="flex-1 accent-blue-600"
              />
              <span className="font-mono text-xs text-slate-600 tabular-nums">
                {formatTime(duration, true)}
              </span>
            </div>

            <button
              type="button"
              onClick={openFullscreen}
              className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>

          {/* Output Metadata & Verification */}
          <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>{cleanFileName}</span>
              </div>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                {output.width}×{output.height} · {formatTime(duration)} ·{' '}
                {formatBytes(output.fileSizeBytes)} · H.264 MP4 + AAC Voiceover
              </p>
              <p className="text-xs text-slate-500 myanmar-text">
                {hasPreviewed
                  ? 'Preview ကြည့်ရှုပြီးပါပြီ — အသံနှင့် မြန်မာစာတန်းထိုးများ စိတ်ကြိုက်ဖြစ်ပါက Download ပြုလုပ်နိုင်ပါသည်။'
                  : 'Download မလုပ်မီ Play နှိပ်၍ အသံနှင့် မြန်မာစာတန်းထိုးများကို စစ်ဆေးကြည့်ရှုနိုင်ပါသည်။'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <a
                href={downloadHref}
                download={cleanFileName}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>Download MP4 ({formatBytes(output.fileSizeBytes)})</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
