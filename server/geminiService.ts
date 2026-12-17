import { GoogleGenAI } from '@google/genai';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { NaraApiError, synthesizeWithNaraGradio } from './naraService.ts';

const execFileAsync = promisify(execFile);

export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

export const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

export function getGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

export function formatGeminiError(err: unknown): { status: number; message: string; code: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return {
      status: 403,
      code: 'API_KEY_ERROR',
      message: 'Gemini API key is missing or invalid. Please check your key in AI Studio Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      code: 'QUOTA_EXCEEDED',
      message: 'Free Tier rate limit or quota reached. Wait a moment and retry, or check your quota in Settings > Secrets.',
    };
  }
  if (msg.includes('NOT_FOUND') || msg.includes('404')) {
    return {
      status: 404,
      code: 'MODEL_NOT_FOUND',
      message: `Gemini model endpoint returned 404: ${msg}`,
    };
  }
  return {
    status: 500,
    code: 'GEMINI_ERROR',
    message: msg || 'Unexpected AI service error.',
  };
}

async function prepareAnalysisProxy(videoPath: string, workDir: string): Promise<{ proxyPath: string; cleanup: boolean }> {
  const stat = fs.statSync(videoPath);
  const maxDirectBytes = 12 * 1024 * 1024; // 12 MB safe inline limit for base64
  if (stat.size <= maxDirectBytes) {
    return { proxyPath: videoPath, cleanup: false };
  }

  const proxyPath = path.join(workDir, `proxy_${Date.now()}.mp4`);
  // Compress to 360p at 2fps with 48k mono audio so full timeline & dialogue remain intact under ~10MB
  await execFileAsync('ffmpeg', [
    '-y',
    '-i',
    videoPath,
    '-vf',
    'scale=-2:360,fps=2',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '32',
    '-c:a',
    'aac',
    '-ac',
    '1',
    '-b:a',
    '48k',
    '-movflags',
    '+faststart',
    proxyPath,
  ]);
  return { proxyPath, cleanup: true };
}

type InteractionCreateParams = Parameters<typeof ai.interactions.create>[0];

let hydrogenCooldownUntil = 0;

export async function createInteractionWithFreeTierFallback(params: {
  input: InteractionCreateParams['input'];
  response_format?: InteractionCreateParams['response_format'];
  system_instruction?: string;
}) {
  if (Date.now() >= hydrogenCooldownUntil) {
    try {
      return await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: params.input,
        ...(params.system_instruction ? { system_instruction: params.system_instruction } : {}),
        ...(params.response_format ? { response_format: params.response_format } : {}),
        store: false,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isQuotaOrRateLimit =
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.toLowerCase().includes('rate limit') ||
        msg.toLowerCase().includes('quota');
      if (!isQuotaOrRateLimit) {
        throw err;
      }

      hydrogenCooldownUntil = Date.now() + 10 * 60 * 1000;
      console.warn('gemini-4-hydrogen rate/quota limit reached; falling back to gemini-3.5-flash-lite.');
    }
  }

  return await ai.interactions.create({
    model: 'gemini-3.5-flash-lite',
    input: params.input,
    ...(params.system_instruction ? { system_instruction: params.system_instruction } : {}),
    ...(params.response_format ? { response_format: params.response_format } : {}),
    store: false,
  });
}

export async function analyzeMovieVideo(params: {
  videoPath: string;
  mimeType: string;
  durationSec: number;
  workDir: string;
}) {
  if (!getGeminiConfigured()) {
    throw new Error('PERMISSION_DENIED: GEMINI_API_KEY is not configured in environment.');
  }

  const { proxyPath, cleanup } = await prepareAnalysisProxy(params.videoPath, params.workDir);
  try {
    const videoBytes = fs.readFileSync(proxyPath);
    const base64Video = videoBytes.toString('base64');
    const mimeType = cleanup ? 'video/mp4' : params.mimeType || 'video/mp4';

    const prompt = `You are a Senior Movie Analyst & Myanmar Story Specialist.
Carefully watch and listen to this entire video (total duration: ${params.durationSec.toFixed(2)} seconds).
Analyze the video chronologically and return a structured breakdown:
1. Story summary in natural spoken Myanmar Unicode (storySummaryMm) and concise English summary (storySummaryEn).
2. Genre and overall emotional tone.
3. Main characters observed/heard (id, name or descriptive label like "အဓိကဇာတ်ဆောင် လူငယ်", role, description in Myanmar Unicode).
4. Chronological scene segments covering the video from 0s to ${params.durationSec.toFixed(2)}s (aim for 5 to 14 meaningful scenes depending on video length, each at least 2 seconds, never exceeding ${params.durationSec.toFixed(2)}s).
For each scene:
- startTime and endTime in seconds (strictly chronological, non-overlapping, within 0..${params.durationSec.toFixed(2)}).
- title (short scene title in Myanmar Unicode).
- visualSummary (what visibly happens in this scene, accurately grounded in the video — do NOT invent scenes not in the video).
- speaker (who speaks in this scene, or "None / Action" if silent).
- originalDialogue (key spoken dialogue or narration heard in the scene, translated/summarized faithfully).
- emotion (emotional mood of the scene).
- importance: "critical" (essential plot/action/dialogue), "supporting" (useful context), or "filler" (slow transition, redundant pause, credits, non-essential).
- keep: boolean (true for critical & key supporting scenes needed so the story makes full sense; false for filler).
- reason: short Myanmar explanation why this scene is kept or trimmed.

Strictly output valid JSON matching the schema. Use clean Myanmar Unicode only (never Zawgyi).`;

    const interaction = await createInteractionWithFreeTierFallback({
      input: [
        {
          type: 'video',
          mime_type: mimeType,
          data: base64Video,
        },
        {
          type: 'text',
          text: prompt,
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            storySummaryMm: { type: 'string' },
            storySummaryEn: { type: 'string' },
            genre: { type: 'string' },
            tone: { type: 'string' },
            characters: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  role: { type: 'string' },
                  description: { type: 'string' },
                },
                required: ['id', 'name', 'role', 'description'],
              },
            },
            scenes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  index: { type: 'integer' },
                  startTime: { type: 'number' },
                  endTime: { type: 'number' },
                  title: { type: 'string' },
                  visualSummary: { type: 'string' },
                  speaker: { type: 'string' },
                  originalDialogue: { type: 'string' },
                  emotion: { type: 'string' },
                  importance: { type: 'string', enum: ['critical', 'supporting', 'filler'] },
                  keep: { type: 'boolean' },
                  reason: { type: 'string' },
                },
                required: [
                  'id',
                  'index',
                  'startTime',
                  'endTime',
                  'title',
                  'visualSummary',
                  'speaker',
                  'originalDialogue',
                  'emotion',
                  'importance',
                  'keep',
                  'reason',
                ],
              },
            },
          },
          required: ['storySummaryMm', 'storySummaryEn', 'genre', 'tone', 'characters', 'scenes'],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      throw new Error('Gemini returned an empty analysis response.');
    }
    const parsed = JSON.parse(raw);
    // Clamp timestamps safely within video duration
    if (Array.isArray(parsed.scenes)) {
      parsed.scenes = parsed.scenes
        .map((s: Record<string, unknown>, idx: number) => {
          const start = Math.max(0, Math.min(Number(s.startTime) || 0, params.durationSec - 0.5));
          const end = Math.max(start + 0.5, Math.min(Number(s.endTime) || start + 2, params.durationSec));
          return {
            ...s,
            id: String(s.id || `scene_${idx + 1}`),
            index: idx + 1,
            startTime: Number(start.toFixed(2)),
            endTime: Number(end.toFixed(2)),
          };
        })
        .sort((a: { startTime: number }, b: { startTime: number }) => a.startTime - b.startTime);
    }
    return parsed;
  } finally {
    if (cleanup && fs.existsSync(proxyPath)) {
      fs.unlinkSync(proxyPath);
    }
  }
}

export async function generateMyanmarRecapScript(params: {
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
  scriptStyle: 'natural' | 'suspense' | 'dramatic' | 'light';
}) {
  if (!getGeminiConfigured()) {
    throw new Error('PERMISSION_DENIED: GEMINI_API_KEY is not configured in environment.');
  }

  const styleGuideMap: Record<string, string> = {
    natural: 'သူငယ်ချင်းတစ်ယောက်ကို ရုပ်ရှင်အကြောင်း စိတ်ဝင်စားစရာ ပြန်ပြောပြနေသလို သဘာဝကျတဲ့ နေ့စဉ်သုံး မြန်မာစကားပြောပုံစံ',
    suspense: 'စိတ်လှုပ်ရှားဖွယ် လျှို့ဝှက်သည်းဖို ဆန်ဆန် ဆွဲဆောင်မှုရှိတဲ့ မြန်မာစကားပြောပုံစံ',
    dramatic: 'ခံစားချက်အပြည့်နဲ့ ဇာတ်ရှိန်မြင့်တက်အောင် ပြောပြတဲ့ မြန်မာစကားပြောပုံစံ',
    light: 'ပေါ့ပေါ့ပါးပါး နားထောင်ရလွယ်ကူပြီး ဖော်ရွေတဲ့ မြန်မာစကားပြောပုံစံ',
  };

  const systemInstruction = `သင်သည် မြန်မာ Movie Recap YouTube/TikTok Storyteller တစ်ဦးဖြစ်သည်။
အောက်ပါစည်းကမ်းများကို တိကျစွာ လိုက်နာပါ:
1. နေ့စဉ်သုံး သဘာဝကျသော မြန်မာစကားပြောပုံစံ (Colloquial Spoken Burmese) ကိုသာ သုံးပါ (ဥပမာ - "...နေတယ်", "...လိုက်တယ်", "ပြီးတော့", "တကယ်တော့", "အဲဒီအချိန်မှာ", "...သွားခဲ့တယ်")။
2. စာအုပ်ဆန်သော စာရေးဟန်များ (ဥပမာ - "သည်", "၏", "၌", "၍", "မည်ဖြစ်ပါသည်") ကို လုံးဝရှောင်ကြဉ်ပါ။
3. စက်ရုပ်ဆန်ဆန် ဘာသာပြန်ပုံစံ မဖြစ်စေရပါ။
4. "Speaker A:", "Speaker B:" သို့မဟုတ် Label များကို Script ထဲတွင် လုံးဝမထည့်ပါနှင့်။
5. မူရင်းဇာတ်လမ်းတွင် မပါဝင်သော အကြောင်းအရာများကို ကိုယ်ပိုင်စိတ်ကူးဖြင့် ထပ်မထည့်ပါနှင့်။
6. မူရင်း Dialogue ၏ အဓိပ္ပာယ်၊ ဇာတ်ကောင်များ၏ ခံစားချက်နှင့် ဇာတ်လမ်းအစဉ်လိုက်ကို ထိန်းသိမ်းပါ။
7. မြန်မာ Unicode စစ်စစ်ကိုသာ သုံးပါ (Zawgyi လုံးဝမသုံးရ)။
8. Scene တစ်ခုချင်းစီ၏ ကြာချိန် (duration) နှင့် လိုက်ဖက်အောင် စကားလုံးအရှည်ကို ချိန်ညှိရေးသားပါ (စက္ကန့် ၅ စက္ကန့်စာ Scene အတွက် စကား ၁ ကြောင်း ၂ ကြောင်းခန့် စသည်ဖြင့် သဘာဝကျစွာ ချိန်ဆပါ)။`;

  const sceneLines = params.scenes.map((s) => ({
    sceneId: s.id,
    durationSec: Number((s.endTime - s.startTime).toFixed(2)),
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
Requested Storytelling Style: ${styleGuideMap[params.scriptStyle] || styleGuideMap.natural}

Scenes to narrate in chronological order:
${JSON.stringify(sceneLines, null, 2)}

Write a cohesive, captivating, natural spoken Myanmar narration segment for EACH sceneId above so that when read sequentially, it tells the complete movie recap smoothly without robotic gaps or repeated introductions.`;

  const interaction = await createInteractionWithFreeTierFallback({
    system_instruction: systemInstruction,
    input: prompt,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          segments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                sceneId: { type: 'string' },
                narrationMm: { type: 'string' },
                emotionStyle: { type: 'string' },
              },
              required: ['sceneId', 'narrationMm', 'emotionStyle'],
            },
          },
        },
        required: ['segments'],
      },
    },
  });

  const raw = interaction.output_text?.trim();
  if (!raw) {
    throw new Error('Gemini returned an empty script response.');
  }
  return JSON.parse(raw) as {
    segments: Array<{ sceneId: string; narrationMm: string; emotionStyle: string }>;
  };
}

export async function measureWavDurationSec(filePath: string): Promise<number> {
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
    // Fallback to WAV RIFF header parsing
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

export type VoiceTimingStatus = 'fit' | 'adjusted' | 'overflow';

export async function synthesizeVoiceover(params: {
  text: string;
  engine: 'gemini-tts' | 'nara-mini-v1';
  model: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts';
  voiceName: string;
  style: 'natural' | 'suspense' | 'calm' | 'energetic';
  speed: number;
  targetDurationSec?: number;
  autoFitTiming?: boolean;
  naraEndpointUrl?: string;
  audioDir: string;
}) {
  const audioId = `vo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const rawWavPath = path.join(params.audioDir, `${audioId}_raw.wav`);
  const finalWavPath = path.join(params.audioDir, `${audioId}.wav`);

  const baseSpeed = Math.max(0.75, Math.min(params.autoFitTiming ? 1.25 : 1.35, params.speed || 1.0));
  let wavBuffer: Buffer;

  if (params.engine === 'nara-mini-v1') {
    const result = await synthesizeWithNaraGradio({
      text: params.text,
      voiceName: params.voiceName,
      normalizeNumbers: true,
      endpointOverride: params.naraEndpointUrl,
    });
    wavBuffer = result.audioBuffer;
    if (
      wavBuffer.byteLength < 44 ||
      wavBuffer.toString('ascii', 0, 4) !== 'RIFF' ||
      wavBuffer.toString('ascii', 8, 12) !== 'WAVE'
    ) {
      throw new NaraApiError(
        'AUDIO_GENERATION_ERROR',
        'Invalid Audio Output: Nara Mini V1 မှ ပြန်လာသော Audio ဖိုင်သည် မှန်ကန်သော WAV Format မဟုတ်ပါ။',
        502
      );
    }
  } else {
    if (!getGeminiConfigured()) {
      throw new Error('PERMISSION_DENIED: GEMINI_API_KEY is not configured in environment.');
    }

    const stylePrompts: Record<string, string> = {
      natural: 'Natural, warm, conversational Burmese movie recap storyteller speaking clearly at a steady pace.',
      suspense: 'Tense, gripping, mysterious Burmese movie narrator with dramatic pauses.',
      calm: 'Calm, thoughtful, articulate Burmese documentary narrator.',
      energetic: 'Upbeat, engaging, expressive Burmese movie recap creator.',
    };

    const interaction = await audioAi.interactions.create({
      model: params.model || 'gemini-3.8-flash-tts',
      input: [
        {
          type: 'text',
          text: params.text,
          annotations: [
            {
              type: 'speech_metadata',
              style: stylePrompts[params.style] || stylePrompts.natural,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: 'my-MM',
            voice: params.voiceName || 'Kore',
          },
        ],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new NaraApiError(
        'AUDIO_GENERATION_ERROR',
        'Invalid Audio Output: Gemini TTS engine မှ အသံဒေတာ ပြန်မပို့ပါ။',
        502
      );
    }

    wavBuffer = Buffer.from(audio.data, 'base64');
  }

  try {
    fs.writeFileSync(rawWavPath, wavBuffer);
    const rawDurationSec = await measureWavDurationSec(rawWavPath);
    if (!rawDurationSec || rawDurationSec <= 0) {
      throw new NaraApiError(
        'AUDIO_GENERATION_ERROR',
        'Invalid Audio Output: ထုတ်လုပ်လိုက်သော Audio ဖိုင်တွင် အသံကြာချိန် မတွေ့ရှိပါ (Corrupted or empty WAV)။',
        502
      );
    }

    const targetDuration =
      typeof params.targetDurationSec === 'number' && params.targetDurationSec > 0
        ? Number(params.targetDurationSec.toFixed(3))
        : undefined;

    let appliedSpeed = baseSpeed;
    if (params.autoFitTiming && targetDuration) {
      const estimatedAtUserSpeed = rawDurationSec / baseSpeed;
      if (estimatedAtUserSpeed > targetDuration + 0.15) {
        const neededSpeed = rawDurationSec / targetDuration;
        // Clamp strictly to 1.25x max so Burmese speech remains natural and intelligible
        appliedSpeed = Math.min(1.25, Math.max(baseSpeed, neededSpeed));
      }
    }
    appliedSpeed = Number(Math.max(0.75, Math.min(1.35, appliedSpeed)).toFixed(2));

    // Apply pitch-preserving FFmpeg atempo if appliedSpeed !== 1.0
    if (Math.abs(appliedSpeed - 1.0) > 0.02) {
      await execFileAsync('ffmpeg', [
        '-y',
        '-i',
        rawWavPath,
        '-filter:a',
        `atempo=${appliedSpeed.toFixed(2)}`,
        finalWavPath,
      ]);
      if (fs.existsSync(rawWavPath)) fs.unlinkSync(rawWavPath);
    } else {
      fs.renameSync(rawWavPath, finalWavPath);
    }

    const measuredDurationSec = await measureWavDurationSec(finalWavPath);
    if (!measuredDurationSec || measuredDurationSec <= 0) {
      throw new NaraApiError(
        'AUDIO_GENERATION_ERROR',
        'Invalid Audio Output: Speed ချိန်ညှိပြီးနောက် Audio ဖိုင် ပျက်စီးသွားပါသည်။',
        502
      );
    }

    let timingStatus: VoiceTimingStatus | undefined;
    let timingWarning: string | undefined;

    if (targetDuration) {
      const delta = Number((measuredDurationSec - targetDuration).toFixed(2));
      if (measuredDurationSec <= targetDuration + 0.15) {
        timingStatus = appliedSpeed > baseSpeed + 0.02 ? 'adjusted' : 'fit';
      } else if (appliedSpeed > baseSpeed + 0.02 && measuredDurationSec <= targetDuration + 0.35) {
        timingStatus = 'adjusted';
      } else {
        timingStatus = 'overflow';
        timingWarning = `Timing / Sync Warning: မြန်မာအသံကြာချိန် (${measuredDurationSec.toFixed(2)}s) သည် မူရင်း Dialogue အချိန် (${targetDuration.toFixed(2)}s) ထက် ${delta.toFixed(2)}s ပိုရှည်နေပါသည် (သဘာဝအသံမပျက်စေရန် Max 1.25x ဖြင့်သာ ချိန်ညှိထားပြီး Timeline တွင် Overlap မဖြစ်အောင် အလိုအလျောက် နေရာချပေးပါမည်)။`;
      }
    }

    return {
      audioId,
      audioPath: finalWavPath,
      audioUrl: `/api/audio/${audioId}.wav`,
      measuredDurationSec,
      appliedSpeed,
      timingStatus,
      timingWarning,
    };
  } finally {
    if (fs.existsSync(rawWavPath)) {
      try {
        fs.unlinkSync(rawWavPath);
      } catch {
        // ignore temp cleanup failure
      }
    }
  }
}
