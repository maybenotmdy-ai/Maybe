import { execFile, spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type {
  AnalyzedCharacter,
  AnalyzedScene,
  MovieAnalysis,
  RecapProject,
  RecapSegment,
  TranscriptUtterance,
} from '../src/types.ts';
import {
  callGroqChat,
  transcribeWithAssemblyAi,
  type AssemblyAiTranscriptResult,
} from './providersService.ts';

const execFileAsync = promisify(execFile);

export const ALLOWED_VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.m4v']);

export interface ValidatedVideoProbe {
  durationSec: number;
  width: number;
  height: number;
  fileSize: number;
  formatName: string;
  videoCodec: string;
  audioCodec: string;
  hasAudio: boolean;
}

export type PipelineStageKey =
  | 'queued'
  | 'validating'
  | 'extracting_audio'
  | 'transcribing'
  | 'understanding'
  | 'generating_script'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface PipelineJobResult {
  videoInfo: ValidatedVideoProbe;
  transcript: {
    id: string;
    fullText: string;
    utterances: TranscriptUtterance[];
    speakerCount: number;
  };
  analysis: MovieAnalysis;
  segments: RecapSegment[];
}

export interface PipelineJobState {
  jobId: string;
  serverVideoId: string;
  scriptStyle: RecapProject['scriptStyle'];
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
  stageKey: PipelineStageKey;
  stepIndex: number;
  totalSteps: number;
  progress: number;
  message: string;
  error?: string;
  result?: PipelineJobResult;
  createdAt: number;
  updatedAt: number;
}

interface InternalJobRuntime {
  state: PipelineJobState;
  abortController: AbortController;
  activeChild?: ChildProcess;
  jobWorkDir: string;
}

const pipelineJobs = new Map<string, InternalJobRuntime>();

export function getPipelineJob(jobId: string): PipelineJobState | undefined {
  return pipelineJobs.get(jobId)?.state;
}

export function cancelPipelineJob(jobId: string): PipelineJobState | undefined {
  const runtime = pipelineJobs.get(jobId);
  if (!runtime) return undefined;

  if (
    runtime.state.status === 'completed' ||
    runtime.state.status === 'failed' ||
    runtime.state.status === 'cancelled'
  ) {
    return runtime.state;
  }

  runtime.abortController.abort();
  if (runtime.activeChild && !runtime.activeChild.killed) {
    try {
      runtime.activeChild.kill('SIGKILL');
    } catch {
      // ignore child kill failure
    }
  }
  runtime.state.status = 'cancelled';
  runtime.state.stageKey = 'cancelled';
  runtime.state.message = 'Processing job cancelled by user.';
  runtime.state.updatedAt = Date.now();
  cleanupDirSafe(runtime.jobWorkDir);
  return runtime.state;
}

function cleanupDirSafe(dirPath: string) {
  if (!dirPath) return;
  try {
    if (fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  } catch {
    // ignore temp cleanup errors
  }
}

export async function probeAndValidateVideo(
  filePath: string,
  originalName: string
): Promise<ValidatedVideoProbe> {
  const ext = path.extname(originalName || filePath).toLowerCase();
  if (ext && !ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported video format (${ext}). Please upload MP4, MOV, MKV, or WebM video files.`
    );
  }

  if (!fs.existsSync(filePath)) {
    throw new Error('Uploaded video file could not be found on server.');
  }

  const stat = fs.statSync(filePath);
  if (stat.size <= 0) {
    throw new Error('Uploaded video file is empty (0 bytes).');
  }

  let rawProbe: string;
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration,size,format_name:stream=index,codec_type,codec_name,width,height',
      '-of',
      'json',
      filePath,
    ]);
    rawProbe = stdout;
  } catch {
    throw new Error(
      'Invalid or corrupted video file. Unable to read video streams with FFprobe.'
    );
  }

  let parsed: {
    format?: { duration?: string; size?: string; format_name?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
    }>;
  };
  try {
    parsed = JSON.parse(rawProbe);
  } catch {
    throw new Error('Failed to parse video metadata from FFprobe.');
  }

  const streams = parsed.streams || [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  if (!videoStream || !videoStream.codec_name) {
    throw new Error(
      'No valid video track found inside the file. Please upload a valid MP4, MOV, MKV, or WebM video.'
    );
  }

  const width = Number(videoStream.width || 0);
  const height = Number(videoStream.height || 0);
  if (width <= 0 || height <= 0) {
    throw new Error('Video resolution is invalid (0x0). Please upload a valid video file.');
  }

  const durationSec = Number.parseFloat(parsed.format?.duration || '0') || 0;
  if (durationSec < 0.3) {
    throw new Error('Video duration is too short or unreadable. Minimum duration is 0.5 seconds.');
  }

  return {
    durationSec: Number(durationSec.toFixed(2)),
    width,
    height,
    fileSize: stat.size,
    formatName: String(parsed.format?.format_name || ext.replace('.', '')),
    videoCodec: String(videoStream.codec_name),
    audioCodec: audioStream?.codec_name ? String(audioStream.codec_name) : 'none',
    hasAudio: Boolean(audioStream),
  };
}

function runSpawnWithAbort(
  command: string,
  args: string[],
  signal: AbortSignal,
  onChild: (child?: ChildProcess) => void
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('JOB_CANCELLED'));
      return;
    }

    const child = spawn(command, args);
    onChild(child);

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-12000);
    });

    const onAbort = () => {
      if (!child.killed) {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      reject(new Error('JOB_CANCELLED'));
    };

    signal.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      signal.removeEventListener('abort', onAbort);
      onChild(undefined);
      reject(err);
    });

    child.on('close', (code) => {
      signal.removeEventListener('abort', onAbort);
      onChild(undefined);
      if (signal.aborted) {
        reject(new Error('JOB_CANCELLED'));
        return;
      }
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`${command} exited with code ${code}: ${stderr.slice(-300)}`));
      }
    });
  });
}

async function extractAudioAndSceneChanges(params: {
  videoPath: string;
  jobWorkDir: string;
  hasAudio: boolean;
  signal: AbortSignal;
  onChild: (child?: ChildProcess) => void;
}): Promise<{ audioPath: string | null; sceneChangesSec: number[] }> {
  let audioPath: string | null = null;

  if (params.hasAudio) {
    const outMp3 = path.join(params.jobWorkDir, 'extracted_audio.mp3');
    await runSpawnWithAbort(
      'ffmpeg',
      [
        '-y',
        '-i',
        params.videoPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '64k',
        outMp3,
      ],
      params.signal,
      params.onChild
    );

    if (!fs.existsSync(outMp3) || fs.statSync(outMp3).size < 128) {
      throw new Error('FFmpeg audio extraction produced an empty audio file.');
    }
    audioPath = outMp3;
  }

  // Detect visual shot/action cuts so non-dialogue action intervals are preserved
  const sceneChangesSec: number[] = [];
  try {
    const { stderr } = await runSpawnWithAbort(
      'ffmpeg',
      [
        '-i',
        params.videoPath,
        '-vf',
        "fps=2,scale=320:-2,select='gt(scene,0.32)',showinfo",
        '-an',
        '-f',
        'null',
        '-',
      ],
      params.signal,
      params.onChild
    );
    const regex = /pts_time:([0-9]+(?:\.[0-9]+)?)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(stderr)) !== null) {
      const t = Number.parseFloat(match[1]);
      if (Number.isFinite(t) && t > 0.4) {
        sceneChangesSec.push(Number(t.toFixed(2)));
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message === 'JOB_CANCELLED') {
      throw err;
    }
    // Non-fatal: continue even if scene cut filter fails on short/single-shot clips
  }

  return { audioPath, sceneChangesSec };
}

function normalizeAssemblyUtterances(tx: AssemblyAiTranscriptResult): {
  utterances: TranscriptUtterance[];
  speakerCount: number;
  fullText: string;
} {
  const utterances: TranscriptUtterance[] = [];

  if (Array.isArray(tx.utterances) && tx.utterances.length > 0) {
    for (const u of tx.utterances) {
      const text = String(u.text || '').trim();
      if (!text) continue;
      utterances.push({
        speaker: String(u.speaker || 'A'),
        startSec: Number(((Number(u.start) || 0) / 1000).toFixed(2)),
        endSec: Number(((Number(u.end) || 0) / 1000).toFixed(2)),
        text,
      });
    }
  } else if (Array.isArray(tx.words) && tx.words.length > 0) {
    // Group word-level timestamps into ~5s/sentence utterances if speaker utterances weren't split
    let bucket: typeof tx.words = [];
    for (const w of tx.words) {
      bucket.push(w);
      const spanMs = (w.end || 0) - (bucket[0].start || 0);
      if (/[.!?။]$/.test(w.text) || spanMs >= 6000) {
        utterances.push({
          speaker: String(bucket[0].speaker || 'A'),
          startSec: Number(((bucket[0].start || 0) / 1000).toFixed(2)),
          endSec: Number(((w.end || 0) / 1000).toFixed(2)),
          text: bucket.map((x) => x.text).join(' ').trim(),
        });
        bucket = [];
      }
    }
    if (bucket.length > 0) {
      utterances.push({
        speaker: String(bucket[0].speaker || 'A'),
        startSec: Number(((bucket[0].start || 0) / 1000).toFixed(2)),
        endSec: Number(((bucket[bucket.length - 1].end || 0) / 1000).toFixed(2)),
        text: bucket.map((x) => x.text).join(' ').trim(),
      });
    }
  }

  const speakers = new Set(utterances.map((u) => u.speaker));
  return {
    utterances,
    speakerCount: speakers.size,
    fullText: String(tx.text || utterances.map((u) => u.text).join(' ')).trim(),
  };
}

interface TimelineAnchor {
  type: 'dialogue' | 'action_or_gap';
  startSec: number;
  endSec: number;
  speaker?: string;
  text?: string;
  visualCutCount?: number;
}

function buildChronologicalAnchors(
  durationSec: number,
  utterances: TranscriptUtterance[],
  sceneChangesSec: number[]
): TimelineAnchor[] {
  const anchors: TimelineAnchor[] = [];
  let cursor = 0;

  const sorted = [...utterances].sort((a, b) => a.startSec - b.startSec);

  for (const utt of sorted) {
    const start = Math.max(0, Math.min(utt.startSec, durationSec));
    const end = Math.max(start + 0.2, Math.min(utt.endSec, durationSec));

    if (start - cursor >= 2.2) {
      const cuts = sceneChangesSec.filter((t) => t >= cursor && t <= start).length;
      anchors.push({
        type: 'action_or_gap',
        startSec: Number(cursor.toFixed(2)),
        endSec: Number(start.toFixed(2)),
        visualCutCount: cuts,
      });
    }

    anchors.push({
      type: 'dialogue',
      startSec: Number(start.toFixed(2)),
      endSec: Number(end.toFixed(2)),
      speaker: utt.speaker,
      text: utt.text,
    });
    cursor = Math.max(cursor, end);
  }

  if (durationSec - cursor >= 2.0) {
    const cuts = sceneChangesSec.filter((t) => t >= cursor && t <= durationSec).length;
    anchors.push({
      type: 'action_or_gap',
      startSec: Number(cursor.toFixed(2)),
      endSec: Number(durationSec.toFixed(2)),
      visualCutCount: cuts,
    });
  }

  // If no dialogue and short clip, build uniform intervals around scene cuts
  if (anchors.length === 0) {
    const splits = [0, ...sceneChangesSec.filter((t) => t > 1 && t < durationSec - 1), durationSec];
    const uniqueSplits = Array.from(new Set(splits)).sort((a, b) => a - b);
    if (uniqueSplits.length <= 2 && durationSec > 6) {
      const count = Math.min(6, Math.max(2, Math.round(durationSec / 5)));
      const step = durationSec / count;
      for (let i = 0; i < count; i++) {
        anchors.push({
          type: 'action_or_gap',
          startSec: Number((i * step).toFixed(2)),
          endSec: Number(((i + 1) * step).toFixed(2)),
          visualCutCount: 1,
        });
      }
    } else {
      for (let i = 0; i < uniqueSplits.length - 1; i++) {
        if (uniqueSplits[i + 1] - uniqueSplits[i] >= 0.8) {
          anchors.push({
            type: 'action_or_gap',
            startSec: Number(uniqueSplits[i].toFixed(2)),
            endSec: Number(uniqueSplits[i + 1].toFixed(2)),
            visualCutCount: 1,
          });
        }
      }
    }
  }

  return anchors;
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first !== -1 && last > first) {
      return JSON.parse(cleaned.slice(first, last + 1)) as Record<string, unknown>;
    }
    throw new Error('Groq returned malformed JSON response.');
  }
}

function sanitizeBurmeseNarration(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^\s*[-•*]\s+/gm, '')
    .replace(/^\s*(?:Speaker\s*[A-Z0-9]+|Character\s*[A-Z0-9]+|Scene\s*\d+)\s*:\s*/gim, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

async function runStoryUnderstandingAndSceneSelection(params: {
  durationSec: number;
  anchors: TimelineAnchor[];
  fullTranscript: string;
  utterances: TranscriptUtterance[];
  signal: AbortSignal;
}): Promise<MovieAnalysis> {
  const systemPrompt = `You are a Senior Movie Analyst & Story Understanding AI.
Analyze the chronological timeline extracted from AssemblyAI transcription + visual shot intervals.
STRICT GROUNDING RULES:
1. Understand the story in strict chronological order based ONLY on the provided transcript, speakers, and timeline intervals.
2. NEVER invent characters, plot events, thoughts, twists, or dialogue that are not supported by the source transcript/timeline.
3. Identify Characters clearly:
   - If real character names are spoken in the dialogue, use those exact names.
   - If real names are NOT mentioned, NEVER name characters "A", "B", "Speaker A", or single letters! Instead give clear descriptive Burmese labels (e.g., "ပထမ ဇာတ်ကောင်", "ဒုတိယ ဇာတ်ကောင်", "ဦးဆောင်သူ", "အဖော်") based on their role in the dialogue.
4. Break the full duration (0s to ${params.durationSec.toFixed(2)}s) into 4 to 14 chronological scenes:
   - Include BOTH important dialogue scenes AND important silent/action intervals (type "action_or_gap") needed so the recap makes sense. Do NOT restrict scenes strictly to dialogue!
   - For silent/action intervals without dialogue, summarize conservatively as a tension/transition beat grounded in adjacent context without inventing unseen objects or actions.
   - Maintain exact chronological order and continuity; startTime and endTime must be within 0..${params.durationSec.toFixed(2)}.
   - Set "keep": true for critical plot, character, and action scenes needed for the recap, and "keep": false only for redundant filler/pauses.
5. Output ONLY a valid JSON object matching this exact schema:
{
  "storySummaryMm": "natural spoken Myanmar Unicode summary grounded strictly in source",
  "storySummaryEn": "concise English summary grounded strictly in source",
  "genre": "Drama / Action / Thriller / etc.",
  "tone": "Suspense / Emotional / Natural / etc.",
  "characters": [
    { "id": "char_1", "name": "string", "role": "string", "description": "Myanmar Unicode description" }
  ],
  "scenes": [
    {
      "id": "scene_1",
      "index": 1,
      "startTime": 0,
      "endTime": 5.2,
      "title": "Short Myanmar Unicode title",
      "visualSummary": "Grounded description in Myanmar Unicode of what happens in this timestamp window",
      "speaker": "Speaker label or name, or Action / Visual",
      "originalDialogue": "Exact key dialogue from transcript in this window, or empty string if silent/action",
      "emotion": "neutral | tense | dramatic | warm | etc.",
      "importance": "critical | supporting | filler",
      "keep": true,
      "reason": "Short Myanmar Unicode reason why kept or skipped"
    }
  ]
}`;

  const prompt = `Total Video Duration: ${params.durationSec.toFixed(2)} seconds
Transcript Overview: ${params.fullTranscript || '(No spoken dialogue detected; rely strictly on visual/action timeline intervals.)'}

Chronological Timeline Anchors:
${JSON.stringify(params.anchors, null, 2)}

Return ONLY valid JSON.`;

  const res = (await callGroqChat({
    systemPrompt,
    prompt,
    jsonMode: true,
    temperature: 0.2,
    signal: params.signal,
  })) as { choices?: Array<{ message?: { content?: string } }> };

  const content = res.choices?.[0]?.message?.content || '';
  if (!content) {
    throw new Error('Groq story understanding returned empty content.');
  }

  const parsed = extractJsonObject(content);
  const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
  const rawChars = Array.isArray(parsed.characters) ? parsed.characters : [];

  const scenes: AnalyzedScene[] = rawScenes
    .map((item: unknown, idx: number) => {
      const s = item as Record<string, unknown>;
      const start = Math.max(0, Math.min(Number(s.startTime) || 0, Math.max(0, params.durationSec - 0.4)));
      const end = Math.max(
        start + 0.4,
        Math.min(Number(s.endTime) || start + 2.5, params.durationSec)
      );
      const imp = String(s.importance || 'supporting').toLowerCase();
      const importance: AnalyzedScene['importance'] =
        imp === 'critical' || imp === 'filler' ? imp : 'supporting';

      return {
        id: String(s.id || `scene_${idx + 1}`),
        index: idx + 1,
        startTime: Number(start.toFixed(2)),
        endTime: Number(end.toFixed(2)),
        title: String(s.title || `Scene ${idx + 1}`),
        visualSummary: String(s.visualSummary || ''),
        speaker: String(s.speaker || 'Action / Visual'),
        originalDialogue: String(s.originalDialogue || ''),
        emotion: String(s.emotion || 'natural'),
        importance,
        keep: typeof s.keep === 'boolean' ? s.keep : importance !== 'filler',
        reason: String(s.reason || ''),
      };
    })
    .sort((a, b) => a.startTime - b.startTime)
    .map((s, idx) => ({ ...s, index: idx + 1 }));

  if (scenes.length === 0) {
    throw new Error('Story understanding did not produce any scene segments.');
  }

  // Ensure at least one scene is kept
  if (!scenes.some((s) => s.keep)) {
    scenes[0].keep = true;
  }

  const characters: AnalyzedCharacter[] = rawChars.map((item: unknown, idx: number) => {
    const c = item as Record<string, unknown>;
    return {
      id: String(c.id || `char_${idx + 1}`),
      name: String(c.name || `Character ${idx + 1}`),
      role: String(c.role || 'Cast'),
      description: String(c.description || ''),
    };
  });

  return {
    storySummaryMm: String(parsed.storySummaryMm || ''),
    storySummaryEn: String(parsed.storySummaryEn || ''),
    genre: String(parsed.genre || 'Film'),
    tone: String(parsed.tone || 'Natural'),
    characters,
    scenes,
    analyzedAt: Date.now(),
    transcript: params.utterances,
  };
}

export async function generateGroqMyanmarRecapScript(params: {
  storySummaryMm: string;
  characters: Array<{ name: string; role: string; description: string }>;
  scenes: Array<{
    id: string;
    index: number;
    startTime: number;
    endTime: number;
    title: string;
    visualSummary: string;
    speaker: string;
    originalDialogue: string;
    emotion: string;
  }>;
  scriptStyle: RecapProject['scriptStyle'];
  signal?: AbortSignal;
}): Promise<{
  segments: Array<{ sceneId: string; narrationMm: string; emotionStyle: string }>;
}> {
  const styleGuideMap: Record<string, string> = {
    natural:
      'သူငယ်ချင်းတစ်ယောက်ကို ရုပ်ရှင်အကြောင်း စိတ်ဝင်စားစရာ ပြန်ပြောပြနေသလို သဘာဝကျတဲ့ နေ့စဉ်သုံး မြန်မာစကားပြောပုံစံ',
    suspense: 'စိတ်လှုပ်ရှားဖွယ် လျှို့ဝှက်သည်းဖို ဆန်ဆန် ဆွဲဆောင်မှုရှိတဲ့ မြန်မာစကားပြောပုံစံ',
    dramatic: 'ခံစားချက်အပြည့်နဲ့ ဇာတ်ရှိန်မြင့်တက်အောင် ပြောပြတဲ့ မြန်မာစကားပြောပုံစံ',
    light: 'ပေါ့ပေါ့ပါးပါး နားထောင်ရလွယ်ကူပြီး ဖော်ရွေတဲ့ မြန်မာစကားပြောပုံစံ',
  };

  const systemPrompt = `You are a native Burmese Movie Recap YouTube/TikTok Storyteller narrating a movie in third-person.
STRICT OUTPUT RULES:
1. Narrate in natural everyday colloquial third-person spoken Burmese (နေ့စဉ်သုံး သဘာဝကျသော မြန်မာစကားပြော — e.g., "...နေတယ်", "...လိုက်တယ်", "...သွားတယ်", "ပြီးတော့", "တကယ်တော့", "အဲဒီအချိန်မှာ").
2. AVOID formal/literary Burmese bookish endings ("သည်", "၏", "၌", "၍", "မည်ဖြစ်ပါသည်") and avoid robotic word-for-word translation or raw imperative commands ("ဝှက်လိုက်ပါ") — tell the viewer what happened in the story ("...ပုန်းခိုင်းလိုက်တယ်", "...ပြောလိုက်တယ်").
3. Preserve real spoken character names, chronological sequence, and exact story meaning. Condense ONLY repetitive lines smoothly.
4. NEVER output "Speaker A:", "Speaker B:", single letters like "A က" / "B က", "Scene 1:", or any speaker/scene labels inside narrationMm. Use natural pronouns or character roles ("သူတို့", "ဦးဆောင်သူ", "သူ့အဖော်") if a character has no spoken name.
5. NEVER include Markdown (#, **, *, bullet points), headings, or extra explanations outside JSON.
6. NEVER invent dialogue, events, internal thoughts, or facts not present in the source story/scenes.
7. Match narration word length naturally to each scene's durationSec so voiceover fits comfortably.
8. Return ONLY a valid JSON object:
{
  "segments": [
    { "sceneId": "exact sceneId", "narrationMm": "clean spoken third-person Burmese Unicode only", "emotionStyle": "natural|suspense|dramatic|light" }
  ]
}`;

  const compactScenes = params.scenes.map((s) => ({
    sceneId: s.id,
    durationSec: Number(Math.max(0.5, s.endTime - s.startTime).toFixed(2)),
    startTime: s.startTime,
    endTime: s.endTime,
    title: s.title,
    visualSummary: s.visualSummary,
    speaker: s.speaker,
    originalDialogue: s.originalDialogue,
    emotion: s.emotion,
  }));

  const prompt = `Story Overview: ${params.storySummaryMm}
Characters: ${JSON.stringify(params.characters)}
Style: ${styleGuideMap[params.scriptStyle] || styleGuideMap.natural}

Scenes in chronological order:
${JSON.stringify(compactScenes, null, 2)}

Generate one cohesive, natural spoken Burmese narrationMm per sceneId.`;

  const res = (await callGroqChat({
    systemPrompt,
    prompt,
    jsonMode: true,
    temperature: 0.35,
    signal: params.signal,
  })) as { choices?: Array<{ message?: { content?: string } }> };

  const content = res.choices?.[0]?.message?.content || '';
  if (!content) {
    throw new Error('Groq recap script generation returned empty content.');
  }

  const parsed = extractJsonObject(content);
  const rawSegments = Array.isArray(parsed.segments) ? parsed.segments : [];

  const segments = rawSegments.map((item: unknown, idx: number) => {
    const seg = item as Record<string, unknown>;
    return {
      sceneId: String(seg.sceneId || params.scenes[idx]?.id || `scene_${idx + 1}`),
      narrationMm: sanitizeBurmeseNarration(String(seg.narrationMm || '')),
      emotionStyle: String(seg.emotionStyle || params.scriptStyle || 'natural'),
    };
  });

  return { segments };
}

export function startProcessingPipelineJob(params: {
  serverVideoId: string;
  videoPath: string;
  originalName: string;
  scriptStyle: RecapProject['scriptStyle'];
  workDir: string;
}): PipelineJobState {
  const jobId = `proc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const jobWorkDir = path.join(params.workDir, 'jobs', jobId);
  fs.mkdirSync(jobWorkDir, { recursive: true });

  const now = Date.now();
  const state: PipelineJobState = {
    jobId,
    serverVideoId: params.serverVideoId,
    scriptStyle: params.scriptStyle || 'natural',
    status: 'queued',
    stageKey: 'queued',
    stepIndex: 0,
    totalSteps: 5,
    progress: 2,
    message: 'Initializing Step 3 AI Processing Pipeline...',
    createdAt: now,
    updatedAt: now,
  };

  const runtime: InternalJobRuntime = {
    state,
    abortController: new AbortController(),
    jobWorkDir,
  };
  pipelineJobs.set(jobId, runtime);

  void executeProcessingPipeline(runtime, params).catch((err) => {
    if (runtime.abortController.signal.aborted || (err instanceof Error && err.message === 'JOB_CANCELLED')) {
      runtime.state.status = 'cancelled';
      runtime.state.stageKey = 'cancelled';
      runtime.state.message = 'Processing cancelled.';
      runtime.state.updatedAt = Date.now();
      return;
    }
    runtime.state.status = 'failed';
    runtime.state.stageKey = 'failed';
    runtime.state.error = err instanceof Error ? err.message : String(err);
    runtime.state.message = runtime.state.error;
    runtime.state.updatedAt = Date.now();
  });

  return state;
}

async function executeProcessingPipeline(
  runtime: InternalJobRuntime,
  params: {
    serverVideoId: string;
    videoPath: string;
    originalName: string;
    scriptStyle: RecapProject['scriptStyle'];
  }
) {
  const { state, abortController, jobWorkDir } = runtime;
  const signal = abortController.signal;

  const updateProgress = (
    stageKey: PipelineStageKey,
    stepIndex: number,
    progress: number,
    message: string
  ) => {
    if (signal.aborted) throw new Error('JOB_CANCELLED');
    state.status = 'processing';
    state.stageKey = stageKey;
    state.stepIndex = stepIndex;
    state.progress = progress;
    state.message = message;
    state.updatedAt = Date.now();
  };

  try {
    // STEP 1: Video Import Validation (Format, Duration, Resolution, Codec)
    updateProgress('validating', 1, 10, 'Validating video format, resolution, duration, and codec...');
    const videoInfo = await probeAndValidateVideo(params.videoPath, params.originalName);

    // STEP 2: Audio Extraction + Visual Cut Anchors via FFmpeg
    updateProgress(
      'extracting_audio',
      2,
      24,
      videoInfo.hasAudio
        ? 'Extracting 16kHz mono MP3 audio & visual scene cuts via FFmpeg...'
        : 'Video has no audio track; detecting visual scene intervals via FFmpeg...'
    );
    const { audioPath, sceneChangesSec } = await extractAudioAndSceneChanges({
      videoPath: params.videoPath,
      jobWorkDir,
      hasAudio: videoInfo.hasAudio,
      signal,
      onChild: (child) => {
        runtime.activeChild = child;
      },
    });

    // STEP 3: AssemblyAI Transcription (Timestamps, Utterances, Speakers)
    let transcriptNormalized: {
      id: string;
      utterances: TranscriptUtterance[];
      speakerCount: number;
      fullText: string;
    } = {
      id: '',
      utterances: [],
      speakerCount: 0,
      fullText: '',
    };

    if (audioPath) {
      updateProgress(
        'transcribing',
        3,
        42,
        'Uploading audio to AssemblyAI & extracting timestamps and speaker labels...'
      );
      const tx = await transcribeWithAssemblyAi({
        filePath: audioPath,
        isVideo: false,
        workDir: jobWorkDir,
        signal,
        onStatus: (txStatus) => {
          if (!signal.aborted) {
            state.message = `AssemblyAI transcription (${txStatus})...`;
            state.updatedAt = Date.now();
          }
        },
      });
      const norm = normalizeAssemblyUtterances(tx);
      transcriptNormalized = {
        id: tx.id,
        utterances: norm.utterances,
        speakerCount: norm.speakerCount,
        fullText: norm.fullText,
      };
    }

    // STEP 4 & 6: Chronological Movie Story Understanding & Important Scene Selection
    updateProgress(
      'understanding',
      4,
      68,
      'Analyzing chronological story, characters, dialogues & key action scenes...'
    );
    const anchors = buildChronologicalAnchors(
      videoInfo.durationSec,
      transcriptNormalized.utterances,
      sceneChangesSec
    );
    const analysis = await runStoryUnderstandingAndSceneSelection({
      durationSec: videoInfo.durationSec,
      anchors,
      fullTranscript: transcriptNormalized.fullText,
      utterances: transcriptNormalized.utterances,
      signal,
    });

    // STEP 5: Groq Natural Spoken Myanmar Recap Script Generation
    updateProgress(
      'generating_script',
      5,
      86,
      'Generating natural spoken Myanmar Recap Script via Groq AI...'
    );
    const selectedScenes = analysis.scenes.filter((s) => s.keep);
    const scriptOut = await generateGroqMyanmarRecapScript({
      storySummaryMm: analysis.storySummaryMm,
      characters: analysis.characters,
      scenes: selectedScenes,
      scriptStyle: params.scriptStyle,
      signal,
    });

    const byScene = new Map(scriptOut.segments.map((s) => [s.sceneId, s]));
    const segments: RecapSegment[] = selectedScenes.map((scene, idx) => {
      const gen = byScene.get(scene.id);
      return {
        id: `seg_${scene.id}`,
        sceneId: scene.id,
        index: idx + 1,
        sourceStart: scene.startTime,
        sourceEnd: scene.endTime,
        keep: true,
        narrationMm: gen?.narrationMm || sanitizeBurmeseNarration(scene.visualSummary),
        emotionStyle: gen?.emotionStyle || scene.emotion,
        syncMode: 'fit-video',
      };
    });

    state.status = 'completed';
    state.stageKey = 'completed';
    state.stepIndex = 5;
    state.progress = 100;
    state.message = 'AI Story Understanding & Myanmar Recap Script complete.';
    state.result = {
      videoInfo,
      transcript: {
        id: transcriptNormalized.id,
        fullText: transcriptNormalized.fullText,
        utterances: transcriptNormalized.utterances,
        speakerCount: transcriptNormalized.speakerCount,
      },
      analysis,
      segments,
    };
    state.updatedAt = Date.now();
  } finally {
    runtime.activeChild = undefined;
    cleanupDirSafe(jobWorkDir);
  }
}
