import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Film, Loader2, Upload, Video } from 'lucide-react';
import type { RecapProject } from '../types.ts';
import { formatBytes, formatTime } from '../utils/timelineSync.ts';
import { extractLocalVideoMetadata } from '../utils/videoProbe.ts';
import { loadMediaBlob, saveMediaBlob } from '../utils/storage.ts';

interface VideoImportScreenProps {
  project: RecapProject;
  onUpdateProject: (updated: RecapProject) => void;
  onProceedToAnalyze: () => void;
}

export const VideoImportScreen: React.FC<VideoImportScreenProps> = ({
  project,
  onUpdateProject,
  onProceedToAnalyze,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [projectName, setProjectName] = useState(project.name);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setProjectName(project.name);
  }, [project.id, project.name]);

  useEffect(() => {
    let activeUrl: string | null = null;
    loadMediaBlob(`video_${project.id}`).then((blob) => {
      if (blob) {
        activeUrl = URL.createObjectURL(blob);
        setLocalPreviewUrl(activeUrl);
      } else {
        setLocalPreviewUrl(null);
      }
    });
    return () => {
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [project.id]);

  async function handleFileSelected(file: File) {
    setError(null);

    const extMatch = file.name.toLowerCase().match(/\.(mp4|mov|mkv|webm|m4v)$/);
    const isVideoMime = !file.type || file.type.startsWith('video/');
    if (!extMatch && !isVideoMime) {
      setError('မမှန်ကန်သော ဖိုင်အမျိုးအစားဖြစ်ပါသည်။ MP4, MOV, MKV, WebM Video ဖိုင်များကိုသာ ထည့်သွင်းပါ။');
      return;
    }
    if (file.size <= 0) {
      setError('Video ဖိုင်အရွယ်အစား 0 bytes ဖြစ်နေပါသည်။');
      return;
    }
    if (file.size > 500 * 1024 * 1024) {
      setError('Video ဖိုင်အရွယ်အစား 500 MB ထက် ကျော်လွန်နေပါသည်။');
      return;
    }

    setUploading(true);
    setUploadProgress(10);

    try {
      // 1. Extract local metadata & thumbnail immediately in browser
      const meta = await extractLocalVideoMetadata(file);
      setUploadProgress(30);

      // 2. Save video locally to IndexedDB for offline/resume playback
      await saveMediaBlob(`video_${project.id}`, file);
      const previewUrl = URL.createObjectURL(file);
      setLocalPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return previewUrl;
      });
      setUploadProgress(45);

      // 3. Upload & probe on server workspace (codec, resolution, duration, audio track)
      const formData = new FormData();
      formData.append('video', file);

      const uploadResult = await new Promise<{
        serverVideoId: string;
        probedDuration: number;
        probedWidth: number;
        probedHeight: number;
        videoCodec?: string;
        audioCodec?: string;
        hasAudio?: boolean;
      }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/videos/upload');
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            const pct = Math.round(45 + (ev.loaded / ev.total) * 50);
            setUploadProgress(pct);
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(JSON.parse(xhr.responseText));
          } else {
            try {
              const parsed = JSON.parse(xhr.responseText);
              reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
            } catch {
              reject(new Error(`Upload failed (${xhr.status})`));
            }
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading video for processing.'));
        xhr.send(formData);
      });

      const finalDuration =
        meta.durationSec > 0 ? meta.durationSec : uploadResult.probedDuration || 0;
      const finalWidth = meta.width || uploadResult.probedWidth || 1280;
      const finalHeight = meta.height || uploadResult.probedHeight || 720;

      const cleanTitle =
        projectName === 'Untitled Recap' || projectName.startsWith('Recap Project')
          ? file.name.replace(/\.[^.]+$/, '')
          : projectName;

      setProjectName(cleanTitle);
      setUploadProgress(100);

      onUpdateProject({
        ...project,
        name: cleanTitle,
        updatedAt: Date.now(),
        status: 'imported',
        video: {
          ...meta,
          durationSec: finalDuration,
          width: finalWidth,
          height: finalHeight,
          serverVideoId: uploadResult.serverVideoId,
          videoCodec: uploadResult.videoCodec,
          audioCodec: uploadResult.audioCodec,
          hasAudio: uploadResult.hasAudio,
        },
        // Reset downstream outputs if a new source video is imported
        analysis: undefined,
        segments: [],
        subtitles: [],
        renderOutput: undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import video.');
    } finally {
      setUploading(false);
    }
  }

  function handleNameBlur() {
    const trimmed = projectName.trim() || project.name;
    if (trimmed !== project.name) {
      onUpdateProject({ ...project, name: trimmed, updatedAt: Date.now() });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Video Import & Preparation</h1>
          <p className="text-sm text-slate-600 myanmar-text mt-1">
            Android ဖုန်း သို့မဟုတ် စက်ထဲမှ ရုပ်ရှင် Video ဖိုင်ကို ရွေးချယ်ထည့်သွင်းပါ။
          </p>
        </div>
        {project.video && !uploading && (
          <button
            type="button"
            onClick={onProceedToAnalyze}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            <span>AI ဖြင့် ဇာတ်လမ်းသုံးသပ်ရန်</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Project Title Field */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
        <label htmlFor="project-name-input" className="block text-xs font-semibold text-slate-600">
          Project Name
        </label>
        <input
          id="project-name-input"
          type="text"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          onBlur={handleNameBlur}
          placeholder="ဥပမာ - Action Movie Recap"
          className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 focus:outline-none text-sm text-slate-900"
        />
      </div>

      {/* File Drop / Pick Area */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) void handleFileSelected(dropped);
        }}
        className="bg-white border-2 border-dashed border-blue-200 hover:border-blue-400 rounded-2xl p-6 sm:p-10 text-center transition-colors"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFileSelected(file);
          }}
        />
        <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-3">
          {uploading ? <Loader2 className="w-6 h-6 animate-spin" /> : <Upload className="w-6 h-6" />}
        </div>
        <h2 className="text-base font-semibold text-slate-900 myanmar-text">
          {uploading
            ? `Video ကို ပြင်ဆင်နေပါသည် (${uploadProgress}%)...`
            : project.video
            ? 'Video ဖိုင်အသစ် ပြောင်းလဲထည့်သွင်းရန်'
            : 'Video ဖိုင် ရွေးချယ်ရန် နှိပ်ပါ (MP4, MOV, MKV, WebM)'}
        </h2>
        <p className="text-xs text-slate-500 myanmar-text mt-1 mb-5">
          ဖိုင်အရွယ်အစား 500 MB အထိ ထည့်သွင်းနိုင်ပြီး Video အရှည်၊ Resolution နှင့် Thumbnail များကို အလိုအလျောက် စစ်ဆေးပေးပါမည်။
        </p>

        {uploading && (
          <div className="max-w-md mx-auto mb-4">
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all duration-200"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        <button
          type="button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
        >
          <Video className="w-4 h-4" />
          <span>{project.video ? 'Video ပြန်ရွေးရန်' : 'ဖုန်း/စက်ထဲမှ Video ရွေးရန်'}</span>
        </button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-sm text-red-800 myanmar-text">
          {error}
        </div>
      )}

      {/* Video Metadata & Playback Preview */}
      {project.video && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <h2 className="text-base font-semibold text-slate-900">
                Ready for AI Processing
              </h2>
            </div>
            <span className="text-xs text-slate-500 truncate max-w-[200px] sm:max-w-sm">
              {project.video.fileName}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Playback Player */}
            <div className="lg:col-span-7 bg-slate-950 rounded-xl overflow-hidden aspect-video flex items-center justify-center">
              {localPreviewUrl ? (
                <video
                  src={localPreviewUrl}
                  poster={project.video.thumbnailDataUrl || undefined}
                  controls
                  playsInline
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center text-slate-400 p-6 space-y-2">
                  <Film className="w-8 h-8 mx-auto" />
                  <p className="text-xs">Local video preview unavailable; re-import to play.</p>
                </div>
              )}
            </div>

            {/* Metadata Breakdown */}
            <div className="lg:col-span-5 space-y-4">
              {project.video.thumbnailDataUrl && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-slate-500">Extracted Thumbnail</p>
                  <img
                    src={project.video.thumbnailDataUrl}
                    alt="Video Thumbnail"
                    referrerPolicy="no-referrer"
                    className="w-40 h-24 object-cover rounded-xl border border-slate-200"
                  />
                </div>
              )}

              <dl className="divide-y divide-slate-100 text-sm">
                <div className="py-2.5 flex items-center justify-between">
                  <dt className="text-slate-500">Duration</dt>
                  <dd className="font-mono font-medium text-slate-900 tabular-nums">
                    {formatTime(project.video.durationSec, true)} ({project.video.durationSec}s)
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between">
                  <dt className="text-slate-500">Resolution</dt>
                  <dd className="font-mono font-medium text-slate-900 tabular-nums">
                    {project.video.width} × {project.video.height}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between">
                  <dt className="text-slate-500">File Size</dt>
                  <dd className="font-mono font-medium text-slate-900 tabular-nums">
                    {formatBytes(project.video.fileSize)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between">
                  <dt className="text-slate-500">Format &amp; Codec</dt>
                  <dd className="font-mono text-xs text-slate-700">
                    {project.video.mimeType}
                    {project.video.videoCodec ? ` · ${project.video.videoCodec}` : ''}
                    {project.video.audioCodec ? ` / ${project.video.audioCodec}` : ''}
                  </dd>
                </div>
              </dl>

              <button
                type="button"
                onClick={onProceedToAnalyze}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[48px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                <span>Step 2: AI Movie Understanding</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
