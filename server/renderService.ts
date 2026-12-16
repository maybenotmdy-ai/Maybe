import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { RecapSegment, RenderSettings, SubtitleCue, SubtitleStyle } from '../src/types.ts';

export interface RenderJobState {
  jobId: string;
  renderId: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progress: number;
  stage: string;
  error?: string;
  outputPath?: string;
  downloadUrl?: string;
  fileSizeBytes?: number;
  durationSec?: number;
  width?: number;
  height?: number;
}

const renderJobs = new Map<string, RenderJobState>();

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
  const clean = hex.replace('#', '');
  const r = clean.slice(0, 2) || 'FF';
  const g = clean.slice(2, 4) || 'FF';
  const b = clean.slice(4, 6) || 'FF';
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

function escapeAssText(text: string): string {
  return text.replace(/\r?\n/g, '\\N').replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

function buildAssContent(params: {
  width: number;
  height: number;
  cues: SubtitleCue[];
  style: SubtitleStyle;
}): string {
  const { width, height, cues, style } = params;
  const alignment = style.position === 'top' ? 8 : style.position === 'middle' ? 5 : 2;
  const scaledFontSize = Math.max(18, Math.round(style.fontSize * (height / 720)));
  const marginV = Math.round(style.marginPx * (height / 720));
  const marginLR = Math.round(width * 0.06);
  const primaryColor = hexToAssColor(style.textColor || '#FFFFFF', 100);
  const hasBox = style.bgOpacity > 5;
  const borderStyle = hasBox ? 3 : 1;
  const outlineColor = hasBox
    ? hexToAssColor('#0F172A', style.bgOpacity)
    : hexToAssColor('#000000', 92);
  const backColor = hexToAssColor('#000000', hasBox ? style.bgOpacity : 50);
  const outlinePx = hasBox ? Math.max(8, Math.round(scaledFontSize * 0.35)) : style.outlineWidth;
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

  const events = cues
    .filter((c) => c.textMm.trim().length > 0 && c.endTime > c.startTime)
    .map((c) => {
      return `Dialogue: 0,${formatAssTime(c.startTime)},${formatAssTime(c.endTime)},Default,,0,0,0,,${escapeAssText(c.textMm.trim())}`;
    })
    .join('\n');

  return header + events + '\n';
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
  const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const renderId = `nt_recap_${Date.now()}`;
  const { width, height } = getTargetDimensions(
    params.renderSettings.aspectRatio,
    params.renderSettings.resolution
  );

  const job: RenderJobState = {
    jobId,
    renderId,
    status: 'queued',
    progress: 2,
    stage: 'Preparing timeline and FFmpeg graph...',
    width,
    height,
  };
  renderJobs.set(jobId, job);

  // Run asynchronously so HTTP request returns immediately
  void executeRenderJob(job, params).catch((err) => {
    job.status = 'failed';
    job.error = err instanceof Error ? err.message : String(err);
    job.stage = 'Rendering failed';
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
    throw new Error('No scenes are selected for rendering. Enable at least one scene first.');
  }
  if (!fs.existsSync(params.videoPath)) {
    throw new Error('Source video file was not found on the server. Please re-upload or resume the video.');
  }

  job.status = 'processing';
  job.progress = 8;
  job.stage = 'Computing audio-video synchronization timeline...';

  const { width, height } = getTargetDimensions(
    params.renderSettings.aspectRatio,
    params.renderSettings.resolution
  );

  // Compute exact timeline slots matching measured audio durations
  let cursor = 0;
  const timelineSlots = kept.map((seg) => {
    const srcStart = Math.max(0, seg.sourceStart);
    const srcDur = Math.max(0.5, seg.sourceEnd - srcStart);
    const audioDur = seg.measuredAudioDurationSec && seg.measuredAudioDurationSec > 0
      ? seg.measuredAudioDurationSec
      : 0;
    const slotDur = audioDur > 0 ? Math.max(audioDur + 0.25, Math.min(srcDur, audioDur + 0.8)) : srcDur;
    const startOnTimeline = cursor;
    cursor += slotDur;
    return {
      seg,
      srcStart,
      srcDur,
      slotDur,
      startOnTimeline,
    };
  });

  const totalDurationSec = Math.max(1, cursor);
  job.durationSec = Number(totalDurationSec.toFixed(2));

  // Write ASS subtitle file
  const assPath = path.join(params.workDir, `${job.renderId}.ass`);
  const assContent = buildAssContent({
    width,
    height,
    cues: params.subtitles,
    style: params.subtitleStyle,
  });
  fs.writeFileSync(assPath, assContent, 'utf8');

  const outputPath = path.join(params.rendersDir, `${job.renderId}.mp4`);

  // Build FFmpeg command
  const inputs: string[] = ['-y', '-i', params.videoPath];
  const audioTracks: Array<{ inputIndex: number; delayMs: number; dur: number }> = [];

  for (const slot of timelineSlots) {
    if (slot.seg.audioId) {
      const wavPath = path.join(params.audioDir, `${slot.seg.audioId}.wav`);
      if (fs.existsSync(wavPath)) {
        const inputIndex = inputs.filter((x) => x === '-i').length;
        inputs.push('-i', wavPath);
        audioTracks.push({
          inputIndex,
          delayMs: Math.round(slot.startOnTimeline * 1000),
          dur: slot.slotDur,
        });
      }
    }
  }

  const filterParts: string[] = [];
  const vConcatInputs: string[] = [];

  timelineSlots.forEach((slot, idx) => {
    const ratio = slot.slotDur / slot.srcDur;
    // Clamp setpts speed factor between 0.55 and 1.85; if slot needs to be even longer, pad last frame!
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
  filterParts.push(
    `${vConcatInputs.join('')}concat=n=${timelineSlots.length}:v=1:a=0[vcat];[vcat]ass='${escapedAssPath}'[vout]`
  );

  // Build audio mix (muted original video audio unless explicitly disabled, only AI voiceover)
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
    // Pad total duration with silent base track so MP4 audio spans full video cleanly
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

  job.stage = 'Encoding MP4 video, Myanmar subtitles, and synced voiceover...';
  job.progress = 15;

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
          }
        } else if (line.startsWith('progress=end')) {
          job.progress = 99;
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-2000);
    });

    proc.on('error', (err) => {
      reject(new Error(`Failed to launch FFmpeg: ${err.message}`));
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
        job.stage = 'Render complete';
        job.outputPath = outputPath;
        job.fileSizeBytes = stat.size;
        job.downloadUrl = `/api/renders/${job.renderId}.mp4`;
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}. Details: ${stderrTail.slice(-400)}`));
      }
    });
  });
}
