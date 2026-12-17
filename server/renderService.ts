import { execFile, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { RecapSegment, RenderSettings, SubtitleCue, SubtitleStyle } from '../src/types.ts';

const execFileAsync = promisify(execFile);

export type RenderErrorCode =
  | 'VIDEO_UNREADABLE'
  | 'FFMPEG_ERROR'
  | 'FONT_NOT_FOUND'
  | 'SUBTITLE_ENCODING_ERROR'
  | 'AUDIO_FILE_MISSING'
  | 'INSUFFICIENT_STORAGE'
  | 'TIMING_MISMATCH'
  | 'RENDER_FAILED';

export class RenderError extends Error {
  code: RenderErrorCode;
  statusCode: number;

  constructor(code: RenderErrorCode, message: string, statusCode = 400) {
    super(message);
    this.name = 'RenderError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface RenderJobState {
  jobId: string;
  renderId: string;
  videoPath?: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progress: number;
  stage: string;
  error?: string;
  errorCode?: RenderErrorCode;
  outputPath?: string;
  downloadUrl?: string;
  fileSizeBytes?: number;
  durationSec?: number;
  width?: number;
  height?: number;
  updatedAt?: number;
}

const renderJobs = new Map<string, RenderJobState>();
let jobsStorePath: string | null = null;
let storeInitialized = false;

function persistRenderJobs() {
  if (!jobsStorePath) return;
  try {
    const list = Array.from(renderJobs.values()).slice(-40);
    fs.writeFileSync(jobsStorePath, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // Ignore non-fatal metadata persistence write issues
  }
}

export function initRenderJobsStore(rendersDir: string) {
  if (storeInitialized && jobsStorePath) return;
  jobsStorePath = path.join(rendersDir, 'render_jobs.json');
  storeInitialized = true;
  if (!fs.existsSync(jobsStorePath)) return;
  try {
    const raw = fs.readFileSync(jobsStorePath, 'utf8');
    const list = JSON.parse(raw) as RenderJobState[];
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item?.jobId) {
          // If server restarted mid-processing, mark interrupted cleanly so client recovers clearly
          if (item.status === 'processing' || item.status === 'queued') {
            item.status = 'failed';
            item.errorCode = 'RENDER_FAILED';
            item.error =
              'Render လုပ်နေစဉ် Server ခေတ္တပြန်လည်စတင်သွားပါသည်။ ဖြေရှင်းနည်း: Final MP4 Render စတင်ရန် ခလုတ်ကို ပြန်နှိပ်ပေးပါ။';
            item.stage = 'Render interrupted by server restart';
          }
          renderJobs.set(item.jobId, item);
        }
      }
    }
  } catch {
    // Ignore malformed store file
  }
}

export function getRenderJob(jobId: string): RenderJobState | undefined {
  return renderJobs.get(jobId);
}

export function getTargetDimensions(
  aspectRatio: RenderSettings['aspectRatio'],
  resolution: RenderSettings['resolution']
): { width: number; height: number } {
  const base = resolution === '1080p' ? 1080 : resolution === '720p' ? 720 : 480;
  switch (aspectRatio) {
    case '9:16': {
      const w = base;
      const h = Math.round((base * 16) / 9 / 2) * 2;
      return { width: w, height: h };
    }
    case '1:1':
      return { width: base, height: base };
    case '4:5': {
      const w = base;
      const h = Math.round((base * 5) / 4 / 2) * 2;
      return { width: w, height: h };
    }
    case '16:9':
    default: {
      const h = base;
      const w = Math.round((base * 16) / 9 / 2) * 2;
      return { width: w, height: h };
    }
  }
}

function hexToAssColor(hex: string, alphaPercent = 100): string {
  const clean = (hex || '#FFFFFF').replace('#', '');
  const r = /^[0-9a-fA-F]{6}$/.test(clean) ? clean.slice(0, 2) : 'FF';
  const g = /^[0-9a-fA-F]{6}$/.test(clean) ? clean.slice(2, 4) : 'FF';
  const b = /^[0-9a-fA-F]{6}$/.test(clean) ? clean.slice(4, 6) : 'FF';
  // ASS alpha: 00 = opaque, FF = fully transparent
  const alphaByte = Math.round((1 - Math.max(0, Math.min(100, alphaPercent)) / 100) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${alphaByte}${b}${g}${r}`.toUpperCase();
}

function formatAssTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function hasInvalidSurrogatesOrNulls(text: string): boolean {
  if (text.includes('\u0000')) return true;
  // Detect unpaired UTF-16 surrogates that corrupt UTF-8 ASS subtitles
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function escapeAssText(text: string): string {
  return text.replace(/\r?\n/g, '\\N').replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

async function resolveNotoMyanmarFontDir(): Promise<string | null> {
  const knownDirs = [
    '/usr/share/fonts/truetype/noto',
    '/usr/share/fonts/noto',
    '/usr/local/share/fonts',
  ];

  for (const dir of knownDirs) {
    if (
      fs.existsSync(path.join(dir, 'NotoSansMyanmar-Regular.ttf')) ||
      fs.existsSync(path.join(dir, 'NotoSansMyanmar-Bold.ttf'))
    ) {
      return dir;
    }
  }

  try {
    const { stdout } = await execFileAsync('fc-list', [':lang=my', 'file', 'family']);
    const line = stdout
      .split('\n')
      .find((l) => l.toLowerCase().includes('noto sans myanmar'));
    if (line) {
      const fontFile = line.split(':')[0]?.trim();
      if (fontFile && fs.existsSync(fontFile)) {
        return path.dirname(fontFile);
      }
      return '';
    }
  } catch {
    // Handled below
  }

  return null;
}

async function measureAudioDurationSec(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ]);
    const parsed = parseFloat(stdout.trim());
    if (!Number.isNaN(parsed) && parsed > 0) {
      return Number(parsed.toFixed(3));
    }
  } catch {
    // Fallback to WAV header parsing
  }

  const buf = fs.readFileSync(filePath);
  if (buf.length > 44 && buf.toString('ascii', 0, 4) === 'RIFF') {
    const byteRate = buf.readUInt32LE(28);
    const dataSize = buf.readUInt32LE(40);
    if (byteRate > 0) {
      return Number((dataSize / byteRate).toFixed(3));
    }
  }
  return 0;
}

async function verifyReadableVideo(videoPath: string): Promise<void> {
  if (!fs.existsSync(videoPath)) {
    throw new RenderError(
      'VIDEO_UNREADABLE',
      'Video ဖိုင်ကို Server ပေါ်တွင် မတွေ့ရှိပါ။ ဖြေရှင်းနည်း: Video Import စာမျက်နှာမှ Video ကို ပြန်လည်ထည့်သွင်းပါ။',
      404
    );
  }
  const stat = fs.statSync(videoPath);
  if (stat.size < 1024) {
    throw new RenderError(
      'VIDEO_UNREADABLE',
      'Video ဖိုင် ပျက်စီးနေပါသည် (Empty/Corrupted file)။ ဖြေရှင်းနည်း: မှန်ကန်သော MP4/MOV/MKV ဖိုင်အသစ်တစ်ခု ထည့်သွင်းပါ။',
      400
    );
  }
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height',
      '-of',
      'json',
      videoPath,
    ]);
    const parsed = JSON.parse(stdout) as { streams?: Array<{ codec_name?: string }> };
    if (!parsed.streams || parsed.streams.length === 0) {
      throw new Error('No video stream');
    }
  } catch {
    throw new RenderError(
      'VIDEO_UNREADABLE',
      'မူရင်း Video ဖိုင်ကို FFprobe ဖြင့် ဖတ်မရပါ (Video stream ပျက်စီးနေခြင်း သို့မဟုတ် Format မမှန်ခြင်း)။ ဖြေရှင်းနည်း: Video ကို H.264 MP4 အဖြစ် ပြန်ထည့်ပါ။',
      400
    );
  }
}

function checkDiskSpace(dirPath: string): void {
  try {
    const stat = fs.statfsSync(dirPath);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    const minRequiredBytes = 100 * 1024 * 1024; // 100 MB minimum headroom
    if (freeBytes < minRequiredBytes) {
      const freeMb = Math.round(freeBytes / (1024 * 1024));
      throw new RenderError(
        'INSUFFICIENT_STORAGE',
        `Disk Storage မလုံလောက်ပါ (လက်ကျန် ${freeMb} MB သာရှိပြီး အနည်းဆုံး 100 MB လိုအပ်ပါသည်)။ ဖြေရှင်းနည်း: မလိုအပ်သော Render ဖိုင်ဟောင်းများကို ဖျက်ပေးပါ။`,
        507
      );
    }
  } catch (err) {
    if (err instanceof RenderError) throw err;
    // Ignore if platform does not support statfsSync
  }
}

export function buildAssContent(params: {
  width: number;
  height: number;
  cues: SubtitleCue[];
  style: SubtitleStyle;
  totalDurationSec?: number;
}): string {
  const { width, height, cues, style, totalDurationSec } = params;
  const alignment = style.position === 'top' ? 8 : style.position === 'middle' ? 5 : 2;
  const minDim = Math.min(width, height);
  const scaledFontSize = Math.max(20, Math.round(style.fontSize * (minDim / 480)));
  // Keep vertical subtitles safely inside frame and clear of mobile bottom UI
  const rawMarginV = Math.round(style.marginPx * (height / 960));
  const marginV =
    style.position === 'bottom'
      ? Math.max(Math.round(height * 0.05), rawMarginV)
      : style.position === 'top'
        ? Math.max(Math.round(height * 0.045), rawMarginV)
        : 0;
  const marginLR = Math.round(width * 0.075);

  const primaryColor = hexToAssColor(style.textColor || '#FFFFFF', 100);
  const hasBox = style.bgOpacity > 5;
  const borderStyle = hasBox ? 3 : 1;
  const outlineColor = hasBox
    ? hexToAssColor('#0F172A', style.bgOpacity)
    : hexToAssColor('#000000', 96);
  const backColor = hexToAssColor('#000000', hasBox ? style.bgOpacity : 65);
  const outlinePx = hasBox
    ? Math.max(6, Math.round(scaledFontSize * 0.28))
    : Math.max(1, style.outlineWidth || 2);
  const boldFlag = style.fontWeight === 'bold' ? -1 : 0;

  const header = `[Script Info]
Title: NT Recap Myanmar Subtitles
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Noto Sans Myanmar,${scaledFontSize},${primaryColor},&H000000FF,${outlineColor},${backColor},${boldFlag},0,0,0,100,100,0,0,${borderStyle},${outlinePx},${hasBox ? 0 : 1},${alignment},${marginLR},${marginLR},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const validCues = [...cues]
    .filter((c) => c.textMm && c.textMm.trim().length > 0)
    .sort((a, b) => a.startTime - b.startTime);

  const events: string[] = [];
  for (let i = 0; i < validCues.length; i++) {
    const c = validCues[i];
    const cleanText = c.textMm.trim();
    if (hasInvalidSurrogatesOrNulls(cleanText)) {
      throw new RenderError(
        'SUBTITLE_ENCODING_ERROR',
        `Subtitle Encoding မှားယွင်းနေပါသည် (Cue #${c.index} တွင် Invalid UTF-8 Characters ပါဝင်နေပါသည်)။ ဖြေရှင်းနည်း: မြန်မာ Unicode စာသားအမှန်ဖြင့် ပြန်လည်ပြင်ဆင်ပါ။`,
        400
      );
    }

    if (
      !Number.isFinite(c.startTime) ||
      !Number.isFinite(c.endTime) ||
      c.endTime <= c.startTime ||
      c.startTime < 0
    ) {
      throw new RenderError(
        'TIMING_MISMATCH',
        `Subtitle Timing မှားယွင်းနေပါသည် (Cue #${c.index}: ${String(c.startTime)}s → ${String(c.endTime)}s)။ ဖြေရှင်းနည်း: Subtitle Editor တွင် End Time ကို Start Time ထက် ကြီးအောင် ပြင်ဆင်ပါ။`,
        400
      );
    }

    if (totalDurationSec && c.startTime > totalDurationSec + 0.5) {
      throw new RenderError(
        'TIMING_MISMATCH',
        `Audio နှင့် Subtitle Timing မကိုက်ညီပါ (Cue #${c.index} သည် စုစုပေါင်း Voiceover ကြာချိန် ${totalDurationSec.toFixed(2)}s ထက် ကျော်လွန်နေပါသည်)။ ဖြေရှင်းနည်း: Subtitle Editor တွင် 'Auto-Sync with Voiceover' ခလုတ်ကို နှိပ်ပါ။`,
        400
      );
    }

    const prevEnd = i > 0 && Number.isFinite(validCues[i - 1].endTime) ? validCues[i - 1].endTime : 0;
    const clampedStart = i > 0 && c.startTime < prevEnd ? prevEnd : c.startTime;
    const maxEnd = totalDurationSec ? Math.min(totalDurationSec, c.endTime) : c.endTime;
    const finalEnd = Math.max(clampedStart + 0.2, maxEnd);

    events.push(
      `Dialogue: 0,${formatAssTime(clampedStart)},${formatAssTime(finalEnd)},Default,,0,0,0,,${escapeAssText(cleanText)}`
    );
  }

  return header + events.join('\n') + '\n';
}

export function startRenderJob(params: {
  videoPath: string;
  segments: RecapSegment[];
  subtitles: SubtitleCue[];
  subtitleStyle: SubtitleStyle;
  renderSettings: RenderSettings;
  voiceVolume: number;
  audioDir: string;
  rendersDir: string;
  workDir: string;
}): RenderJobState {
  initRenderJobsStore(params.rendersDir);
  const { width, height } = getTargetDimensions(
    params.renderSettings.aspectRatio,
    params.renderSettings.resolution
  );

  // Prevent duplicate concurrent render jobs for the exact same video and resolution
  for (const existing of renderJobs.values()) {
    if (
      (existing.status === 'queued' || existing.status === 'processing') &&
      existing.videoPath === params.videoPath &&
      existing.width === width &&
      existing.height === height
    ) {
      return existing;
    }
  }

  const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const renderId = `nt_recap_${Date.now()}`;

  const job: RenderJobState = {
    jobId,
    renderId,
    videoPath: params.videoPath,
    status: 'queued',
    progress: 2,
    stage: 'Preflight checks: verifying video, audio, disk & Noto Sans Myanmar font...',
    width,
    height,
    updatedAt: Date.now(),
  };
  renderJobs.set(jobId, job);
  persistRenderJobs();

  // Run asynchronously so HTTP request returns immediately
  void executeRenderJob(job, params).catch((err) => {
    job.status = 'failed';
    job.errorCode = err instanceof RenderError ? err.code : 'RENDER_FAILED';
    job.error = err instanceof Error ? err.message : String(err);
    job.stage = 'Rendering failed';
    job.updatedAt = Date.now();
    persistRenderJobs();
  });

  return job;
}

async function executeRenderJob(
  job: RenderJobState,
  params: {
    videoPath: string;
    segments: RecapSegment[];
    subtitles: SubtitleCue[];
    subtitleStyle: SubtitleStyle;
    renderSettings: RenderSettings;
    voiceVolume: number;
    audioDir: string;
    rendersDir: string;
    workDir: string;
  }
) {
  const kept = params.segments.filter((s) => s.keep);
  if (kept.length === 0) {
    throw new RenderError(
      'RENDER_FAILED',
      'Render ပြုလုပ်ရန် Scene တစ်ခုမျှ ရွေးချယ်မထားပါ။ ဖြေရှင်းနည်း: အနည်းဆုံး Scene ၁ ခုကို ဖွင့်ပေးပါ။',
      400
    );
  }

  job.status = 'processing';
  job.progress = 5;
  job.stage = 'Checking disk space, video file, and Noto Sans Myanmar font...';
  job.updatedAt = Date.now();
  persistRenderJobs();

  checkDiskSpace(params.rendersDir);
  await verifyReadableVideo(params.videoPath);

  const fontDir = await resolveNotoMyanmarFontDir();
  if (fontDir === null) {
    throw new RenderError(
      'FONT_NOT_FOUND',
      'Noto Sans Myanmar Font File ကို Server ပေါ်တွင် မတွေ့ရှိပါ။ ဖြေရှင်းနည်း: fonts-noto-core (Noto Sans Myanmar) ကို ထည့်သွင်းပြီးမှ ပြန်လည် Render လုပ်ပါ။',
      500
    );
  }

  const { width, height } = getTargetDimensions(
    params.renderSettings.aspectRatio,
    params.renderSettings.resolution
  );

  job.progress = 9;
  job.stage = 'Measuring real voiceover WAV durations and syncing timeline...';
  job.updatedAt = Date.now();

  // Measure REAL WAV durations on server (never estimate from character count)
  let cursor = 0;
  const audioTracks: Array<{ inputIndex: number; wavPath: string; delayMs: number; dur: number }> = [];
  const inputs: string[] = ['-y', '-i', params.videoPath];

  const timelineSlots = [];
  for (const seg of kept) {
    const srcStart = Math.max(0, seg.sourceStart);
    const srcDur = Math.max(0.5, seg.sourceEnd - srcStart);
    let realAudioDur = 0;

    if (seg.audioId) {
      const wavPath = path.join(params.audioDir, `${path.basename(seg.audioId)}.wav`);
      if (!fs.existsSync(wavPath)) {
        throw new RenderError(
          'AUDIO_FILE_MISSING',
          `Scene ${seg.index} အတွက် Voiceover Audio ဖိုင် (${seg.audioId}.wav) ကို Server ပေါ်တွင် မတွေ့ရှိပါ။ ဖြေရှင်းနည်း: Voiceover Studio မှ Scene ${seg.index} အသံကို ပြန်လည်ထုတ်ယူပါ။`,
          404
        );
      }
      realAudioDur = await measureAudioDurationSec(wavPath);
      if (realAudioDur <= 0) {
        throw new RenderError(
          'AUDIO_FILE_MISSING',
          `Scene ${seg.index} ၏ Audio ဖိုင် (${seg.audioId}.wav) ပျက်စီးနေပါသည် (Duration 0s)။ ဖြေရှင်းနည်း: Voiceover Studio မှ အသံအသစ် ပြန်ထုတ်ပါ။`,
          400
        );
      }

      const inputIndex = inputs.filter((x) => x === '-i').length;
      inputs.push('-i', wavPath);
      audioTracks.push({
        inputIndex,
        wavPath,
        delayMs: Math.round(cursor * 1000),
        dur: realAudioDur,
      });
    }

    const slotDur =
      realAudioDur > 0 ? Math.max(realAudioDur + 0.25, Math.min(srcDur, realAudioDur + 0.8)) : srcDur;
    timelineSlots.push({
      seg,
      srcStart,
      srcDur,
      slotDur,
      startOnTimeline: cursor,
    });
    cursor += slotDur;
  }

  const totalDurationSec = Math.max(1, cursor);
  job.durationSec = Number(totalDurationSec.toFixed(2));

  // Build & write UTF-8 ASS subtitle file
  const assPath = path.join(params.workDir, `${job.renderId}.ass`);
  const assContent = buildAssContent({
    width,
    height,
    cues: params.subtitles,
    style: params.subtitleStyle,
    totalDurationSec,
  });
  fs.writeFileSync(assPath, assContent, 'utf8');
  if (!fs.existsSync(assPath) || fs.statSync(assPath).size === 0) {
    throw new RenderError(
      'SUBTITLE_ENCODING_ERROR',
      'Subtitle ဖိုင် (.ass) ဖန်တီး၍မရပါ။ ဖြေရှင်းနည်း: Subtitle Editor ထဲရှိ စာသားများကို စစ်ဆေးပါ။',
      500
    );
  }

  const outputPath = path.join(params.rendersDir, `${job.renderId}.mp4`);
  const filterParts: string[] = [];
  const vConcatInputs: string[] = [];

  timelineSlots.forEach((slot, idx) => {
    const ratio = slot.slotDur / slot.srcDur;
    let ptsFilter = '';
    let tpadFilter = '';

    if (ratio <= 1.85 && ratio >= 0.55) {
      ptsFilter = `,setpts=${ratio.toFixed(4)}*(PTS-STARTPTS)`;
    } else if (ratio > 1.85) {
      const slowedDur = slot.srcDur * 1.85;
      const extraHold = Math.max(0, slot.slotDur - slowedDur);
      ptsFilter = `,setpts=1.8500*(PTS-STARTPTS)`;
      if (extraHold > 0.05) {
        tpadFilter = `,tpad=stop_mode=clone:stop_duration=${extraHold.toFixed(3)}`;
      }
    } else {
      ptsFilter = `,setpts=0.5500*(PTS-STARTPTS)`;
    }

    const label = `v${idx}`;
    filterParts.push(
      `[0:v]trim=start=${slot.srcStart.toFixed(3)}:duration=${slot.srcDur.toFixed(3)},setpts=PTS-STARTPTS${ptsFilter}${tpadFilter},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=30[${label}]`
    );
    vConcatInputs.push(`[${label}]`);
  });

  // Concatenate all visual clips and burn in Noto Sans Myanmar ASS subtitles
  const escapedAssPath = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');
  const fontsDirClause = fontDir
    ? `:fontsdir='${fontDir.replace(/\\/g, '/').replace(/:/g, '\\:')}'`
    : '';
  filterParts.push(
    `${vConcatInputs.join('')}concat=n=${timelineSlots.length}:v=1:a=0[vcat];[vcat]ass='${escapedAssPath}'${fontsDirClause}[vout]`
  );

  // Original video audio is NEVER mapped (100% muted). Mix only AI voiceover onto silent base.
  const volFactor = Math.max(0, Math.min(2, (params.voiceVolume ?? 100) / 100));
  if (audioTracks.length > 0) {
    const aMixInputs: string[] = [];
    audioTracks.forEach((trk, idx) => {
      const aLabel = `a${idx}`;
      filterParts.push(
        `[${trk.inputIndex}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${volFactor.toFixed(2)},adelay=${trk.delayMs}|${trk.delayMs}[${aLabel}]`
      );
      aMixInputs.push(`[${aLabel}]`);
    });
    filterParts.push(
      `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=0:${totalDurationSec.toFixed(3)}[asilence]`
    );
    filterParts.push(
      `[asilence]${aMixInputs.join('')}amix=inputs=${aMixInputs.length + 1}:duration=first:normalize=0[aout]`
    );
  } else {
    filterParts.push(
      `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=0:${totalDurationSec.toFixed(3)}[aout]`
    );
  }

  job.stage = `Encoding ${width}×${height} H.264 MP4 + AAC Voiceover + Noto Sans Myanmar subtitles...`;
  job.progress = 15;
  job.updatedAt = Date.now();
  persistRenderJobs();

  const args = [
    ...inputs,
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-profile:v',
    'high',
    '-level',
    '4.1',
    '-preset',
    'veryfast',
    '-crf',
    '22',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-f',
    'mp4',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    outputPath,
  ];

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args);
    let stderrTail = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      const lines = chunk.toString().split('\n');
      for (const line of lines) {
        if (line.startsWith('out_time_ms=')) {
          const outMs = parseInt(line.split('=')[1], 10);
          if (!Number.isNaN(outMs)) {
            const outSec = outMs / 1_000_000;
            const pct = Math.min(97, Math.max(15, Math.round(15 + (outSec / totalDurationSec) * 82)));
            job.progress = pct;
            job.updatedAt = Date.now();
          }
        } else if (line.startsWith('progress=end')) {
          job.progress = 99;
          job.updatedAt = Date.now();
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-2500);
    });

    proc.on('error', (err) => {
      reject(
        new RenderError(
          'FFMPEG_ERROR',
          `FFmpeg စတင်၍မရပါ (${err.message})။ ဖြေရှင်းနည်း: Server တွင် FFmpeg ထည့်သွင်းထားကြောင်း စစ်ဆေးပါ။`,
          500
        )
      );
    });

    proc.on('close', (code) => {
      if (fs.existsSync(assPath)) {
        try {
          fs.unlinkSync(assPath);
        } catch {
          // ignore cleanup failure
        }
      }
      if (code === 0 && fs.existsSync(outputPath)) {
        const stat = fs.statSync(outputPath);
        job.status = 'completed';
        job.progress = 100;
        job.stage = 'MP4 Render အောင်မြင်စွာ ပြီးဆုံးပါပြီ';
        job.outputPath = outputPath;
        job.fileSizeBytes = stat.size;
        job.downloadUrl = `/api/renders/${job.renderId}.mp4`;
        job.updatedAt = Date.now();
        persistRenderJobs();
        resolve();
      } else {
        const lowerErr = stderrTail.toLowerCase();
        if (lowerErr.includes('no space left') || lowerErr.includes('enospc')) {
          reject(
            new RenderError(
              'INSUFFICIENT_STORAGE',
              'FFmpeg Render လုပ်နေစဉ် Disk Space ပြည့်သွားပါသည်။ ဖြေရှင်းနည်း: Storage နေရာလွတ်အောင် ရှင်းလင်းပြီး ပြန်လည် Render လုပ်ပါ။',
              507
            )
          );
          return;
        }
        reject(
          new RenderError(
            'FFMPEG_ERROR',
            `FFmpeg Video Render မအောင်မြင်ပါ (Exit code ${code})။ အသေးစိတ်: ${stderrTail.slice(-260)} — ဖြေရှင်းနည်း: Video/Audio ဖိုင်များနှင့် Subtitle များကို စစ်ဆေးပြီး ပြန်စမ်းပါ။`,
            500
          )
        );
      }
    });
  });
}
