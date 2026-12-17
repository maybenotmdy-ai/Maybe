import 'dotenv/config';
import { execFile } from 'child_process';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { promisify } from 'util';
import {
  analyzeMovieVideo,
  formatGeminiError,
  getGeminiConfigured,
  synthesizeVoiceover,
} from './server/geminiService.ts';
import {
  callGroqChat,
  getInitialProviderStatuses,
  runProviderTest,
  transcribeWithAssemblyAi,
} from './server/providersService.ts';
import { getRenderJob, initRenderJobsStore, RenderError, startRenderJob } from './server/renderService.ts';
import { inspectNaraGradioSchema, isHfTokenConfigured, NaraApiError } from './server/naraService.ts';
import { translateDialogueUtterances } from './server/dialogueTranslationService.ts';
import type { TranscriptUtterance } from './src/types.ts';
import {
  ALLOWED_VIDEO_EXTENSIONS,
  cancelPipelineJob,
  generateGroqMyanmarRecapScript,
  getPipelineJob,
  probeAndValidateVideo,
  startProcessingPipelineJob,
} from './server/processingPipeline.ts';

const execFileAsync = promisify(execFile);

const PORT = 3000;
const DATA_ROOT = path.resolve(process.cwd(), '.nt_recap_workspace');
const VIDEOS_DIR = path.join(DATA_ROOT, 'videos');
const AUDIO_DIR = path.join(DATA_ROOT, 'audio');
const RENDERS_DIR = path.join(DATA_ROOT, 'renders');
const WORK_DIR = path.join(DATA_ROOT, 'tmp');

for (const dir of [DATA_ROOT, VIDEOS_DIR, AUDIO_DIR, RENDERS_DIR, WORK_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}
initRenderJobsStore(RENDERS_DIR);

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, VIDEOS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp4';
    const id = `vid_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    cb(null, `${id}${ext}`);
  },
});

const uploadVideo = multer({
  storage: uploadStorage,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500 MB max
});

const uploadAudio = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, AUDIO_DIR),
    filename: (req, _file, cb) => {
      const requestedId = String(req.body?.audioId || `vo_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '');
      cb(null, `${requestedId}.wav`);
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
});

function resolveVideoPath(serverVideoId: string): string | null {
  const safeId = serverVideoId.replace(/[^a-zA-Z0-9._-]/g, '');
  const files = fs.readdirSync(VIDEOS_DIR);
  const found = files.find((f) => f === safeId || path.parse(f).name === safeId);
  return found ? path.join(VIDEOS_DIR, found) : null;
}

async function checkCapabilities() {
  let ffmpegAvailable = false;
  let notoMyanmarAvailable = false;
  try {
    await execFileAsync('ffmpeg', ['-version']);
    ffmpegAvailable = true;
  } catch {
    ffmpegAvailable = false;
  }
  try {
    const { stdout } = await execFileAsync('fc-list', [':lang=my']);
    notoMyanmarAvailable = stdout.includes('Noto Sans Myanmar');
  } catch {
    notoMyanmarAvailable = false;
  }
  let naraSchema: {
    spaceUrl: string;
    endpointPath: string;
    voices: string[];
    defaultVoice: string;
    hfTokenConfigured: boolean;
  } | undefined;
  try {
    const discovered = await inspectNaraGradioSchema();
    naraSchema = {
      spaceUrl: discovered.spaceUrl,
      endpointPath: discovered.endpointPath,
      voices: discovered.voices,
      defaultVoice: discovered.defaultVoice,
      hfTokenConfigured: discovered.hfTokenConfigured,
    };
  } catch {
    naraSchema = {
      spaceUrl: 'https://hugging-apps-nara-mini-v1-tts.hf.space',
      endpointPath: '/generate',
      voices: [],
      defaultVoice: '',
      hfTokenConfigured: isHfTokenConfigured(),
    };
  }

  return {
    geminiConfigured: getGeminiConfigured(),
    ffmpegAvailable,
    notoMyanmarAvailable,
    naraBundled: false,
    naraConfigured: Boolean(naraSchema && naraSchema.voices.length > 0),
    naraSchema,
    freeTierModels: {
      analysis: 'gemini-4-hydrogen',
      script: 'gemini-4-hydrogen',
      ttsStandard: 'gemini-3.8-flash-lite-tts',
      ttsExpressive: 'gemini-3.8-flash-tts',
    },
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // System capabilities
  app.get('/api/capabilities', async (_req, res) => {
    const caps = await checkCapabilities();
    res.json(caps);
  });

  // Upload source video file for server-side validation, audio extraction & rendering
  app.post('/api/videos/upload', uploadVideo.single('video'), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No video file uploaded.' });
      }
      const ext = path.extname(req.file.originalname || req.file.filename).toLowerCase();
      if (ext && !ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        return res.status(400).json({
          error: `Unsupported video format (${ext}). Allowed formats: MP4, MOV, MKV, WebM.`,
          code: 'INVALID_VIDEO_FORMAT',
        });
      }

      let probeInfo;
      try {
        probeInfo = await probeAndValidateVideo(req.file.path, req.file.originalname || req.file.filename);
      } catch (validationErr) {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        return res.status(400).json({
          error: validationErr instanceof Error ? validationErr.message : 'Invalid video file.',
          code: 'INVALID_VIDEO_FILE',
        });
      }

      const serverVideoId = req.file.filename;
      res.json({
        serverVideoId,
        fileSize: probeInfo.fileSize,
        mimeType: req.file.mimetype,
        probedDuration: probeInfo.durationSec,
        probedWidth: probeInfo.width,
        probedHeight: probeInfo.height,
        videoCodec: probeInfo.videoCodec,
        audioCodec: probeInfo.audioCodec,
        hasAudio: probeInfo.hasAudio,
      });
    } catch (err) {
      if (req.file?.path && fs.existsSync(req.file.path)) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {
          // ignore cleanup failure
        }
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Video upload failed.' });
    }
  });

  // Check if video or audio still exists on server (for project resume)
  app.get('/api/videos/:id/exists', (req, res) => {
    const resolved = resolveVideoPath(req.params.id);
    res.json({ exists: Boolean(resolved) });
  });

  app.post('/api/audio/rehydrate', uploadAudio.single('audio'), (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No audio file uploaded.' });
    }
    const audioId = path.parse(req.file.filename).name;
    res.json({ audioId, audioUrl: `/api/audio/${req.file.filename}` });
  });

  // Serve generated WAV audio clips
  app.get('/api/audio/:filename', (req, res) => {
    const safe = path.basename(req.params.filename);
    const filePath = path.join(AUDIO_DIR, safe);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Audio clip not found.' });
    }
    res.sendFile(filePath);
  });

  // Serve rendered MP4 files (supports Range requests via sendFile + optional download)
  app.get('/api/renders/:filename', (req, res) => {
    const safe = path.basename(req.params.filename);
    const filePath = path.join(RENDERS_DIR, safe);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Rendered MP4 file not found.' });
    }
    if (req.query.download === '1') {
      return res.download(filePath, safe);
    }
    res.sendFile(filePath);
  });

  // AI Movie Understanding endpoint
  app.post('/api/analyze', async (req, res) => {
    try {
      const { serverVideoId, mimeType, durationSec } = req.body as {
        serverVideoId?: string;
        mimeType?: string;
        durationSec?: number;
      };
      if (!serverVideoId) {
        return res.status(400).json({ error: 'Missing serverVideoId. Please import and prepare a video first.' });
      }
      const videoPath = resolveVideoPath(serverVideoId);
      if (!videoPath) {
        return res.status(404).json({ error: 'Video file not found on server. Please re-import the video.' });
      }

      const result = await analyzeMovieVideo({
        videoPath,
        mimeType: mimeType || 'video/mp4',
        durationSec: Number(durationSec) || 30,
        workDir: WORK_DIR,
      });

      res.json({ analysis: result });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Step 3 AI Processing Pipeline Jobs (Video -> Audio -> AssemblyAI -> Story -> Groq Script)
  app.post('/api/pipeline/start', (req, res) => {
    try {
      const { serverVideoId, originalName, scriptStyle } = req.body as {
        serverVideoId?: string;
        originalName?: string;
        scriptStyle?: 'natural' | 'suspense' | 'dramatic' | 'light';
      };
      if (!serverVideoId) {
        return res.status(400).json({ error: 'Missing serverVideoId. Please import and upload a video first.' });
      }
      const videoPath = resolveVideoPath(serverVideoId);
      if (!videoPath) {
        return res.status(404).json({ error: 'Video file not found on server. Please re-import the video.' });
      }

      const job = startProcessingPipelineJob({
        serverVideoId,
        videoPath,
        originalName: originalName || serverVideoId,
        scriptStyle: scriptStyle || 'natural',
        workDir: WORK_DIR,
      });
      res.json(job);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to start Step 3 AI processing pipeline.',
      });
    }
  });

  app.get('/api/pipeline/status/:jobId', (req, res) => {
    const job = getPipelineJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Processing job not found.' });
    }
    res.json(job);
  });

  app.post('/api/pipeline/cancel/:jobId', (req, res) => {
    const job = cancelPipelineJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Processing job not found.' });
    }
    res.json(job);
  });

  // Natural Myanmar Recap Script generation endpoint (Groq AI)
  app.post('/api/script/generate', async (req, res) => {
    try {
      const { storySummaryMm, characters, scenes, scriptStyle } = req.body;
      if (!Array.isArray(scenes) || scenes.length === 0) {
        return res.status(400).json({ error: 'Please select at least one analyzed scene.' });
      }

      const result = await generateGroqMyanmarRecapScript({
        storySummaryMm: storySummaryMm || '',
        characters: Array.isArray(characters) ? characters : [],
        scenes,
        scriptStyle: scriptStyle || 'natural',
      });

      res.json(result);
    } catch (err) {
      const customErr = err as Error & { statusCode?: number; code?: string };
      if (customErr.statusCode) {
        return res.status(customErr.statusCode).json({ error: customErr.message, code: customErr.code });
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Groq recap script generation failed.',
      });
    }
  });

  // Step 4: Dialogue-Only Natural Myanmar Translation endpoint (Groq AI)
  app.post('/api/dialogue/translate', async (req, res) => {
    try {
      const { utterances, storySummaryMm, characters } = req.body as {
        utterances?: TranscriptUtterance[];
        storySummaryMm?: string;
        characters?: Array<{ id: string; name: string; role: string; description: string }>;
      };
      if (!Array.isArray(utterances) || utterances.length === 0) {
        return res.status(400).json({
          error: 'ဘာသာပြန်ရန် AssemblyAI Dialogue Transcript မရှိသေးပါ။',
          code: 'NO_DIALOGUE_TRANSCRIPT',
        });
      }

      const result = await translateDialogueUtterances({
        utterances,
        storySummaryMm,
        characters: Array.isArray(characters) ? characters : [],
      });

      res.json(result);
    } catch (err) {
      const customErr = err as Error & { statusCode?: number; code?: string };
      const msg = err instanceof Error ? err.message : 'Dialogue translation failed.';
      const status =
        customErr.statusCode ||
        (msg.includes('Dialogue မတွေ့ရှိပါ') ? 400 : 500);
      res.status(status).json({
        error: msg,
        code: customErr.code || (status === 400 ? 'NO_SPOKEN_DIALOGUE' : 'DIALOGUE_TRANSLATION_ERROR'),
      });
    }
  });

  // Voiceover TTS generation endpoint
  app.post('/api/voiceover/generate', async (req, res) => {
    try {
      const {
        text,
        engine,
        model,
        voiceName,
        style,
        speed,
        targetDurationSec,
        autoFitTiming,
        naraEndpointUrl,
      } = req.body;
      if (!text || String(text).trim().length === 0) {
        return res.status(400).json({ error: 'Narration text cannot be empty.', code: 'EMPTY_TEXT' });
      }

      const result = await synthesizeVoiceover({
        text: String(text),
        engine: engine || 'nara-mini-v1',
        model: model || 'gemini-3.8-flash-tts',
        voiceName: voiceName || 'ko-banyar',
        style: style || 'natural',
        speed: Number(speed) || 1.0,
        targetDurationSec:
          targetDurationSec !== undefined && targetDurationSec !== null
            ? Number(targetDurationSec)
            : undefined,
        autoFitTiming: Boolean(autoFitTiming),
        naraEndpointUrl,
        audioDir: AUDIO_DIR,
      });

      res.json(result);
    } catch (err) {
      if (err instanceof NaraApiError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      const customErr = err as Error & { statusCode?: number; code?: string };
      if (customErr.statusCode) {
        return res.status(customErr.statusCode).json({ error: customErr.message, code: customErr.code });
      }
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({
        error: `TTS Generation Error: ${formatted.message}`,
        code: formatted.code || 'TTS_ERROR',
      });
    }
  });

  // Provider Connection Dashboard status & live tests
  app.get('/api/providers/status', (req, res) => {
    const naraUrl = typeof req.query.naraUrl === 'string' ? req.query.naraUrl : undefined;
    res.json({ providers: getInitialProviderStatuses(naraUrl) });
  });

  app.post('/api/providers/test/:provider', async (req, res) => {
    const provider = req.params.provider;
    if (!['gemini', 'groq', 'assemblyai', 'nara', 'cloudflare'].includes(provider)) {
      return res.status(400).json({ error: 'Unknown provider.' });
    }
    const naraUrl = typeof req.body?.naraUrl === 'string' ? req.body.naraUrl : undefined;
    const result = await runProviderTest(
      provider as 'gemini' | 'groq' | 'assemblyai' | 'nara' | 'cloudflare',
      naraUrl
    );
    res.json(result);
  });

  app.post('/api/providers/groq/chat', async (req, res) => {
    try {
      const { prompt, systemPrompt, model } = req.body as {
        prompt?: string;
        systemPrompt?: string;
        model?: string;
      };
      if (!prompt || !prompt.trim()) {
        return res.status(400).json({ error: 'Prompt is required.' });
      }
      const data = await callGroqChat({ prompt, systemPrompt, model });
      res.json(data);
    } catch (err) {
      const custom = err as Error & { statusCode?: number; code?: string };
      res.status(custom.statusCode || 500).json({ error: custom.message, code: custom.code || 'GROQ_ERROR' });
    }
  });

  app.post('/api/providers/assemblyai/transcribe', async (req, res) => {
    try {
      const { serverVideoId } = req.body as { serverVideoId?: string };
      if (!serverVideoId) {
        return res.status(400).json({ error: 'Missing serverVideoId for AssemblyAI transcription.' });
      }
      const videoPath = resolveVideoPath(serverVideoId);
      if (!videoPath) {
        return res.status(404).json({ error: 'Source video not found on server.' });
      }
      const result = await transcribeWithAssemblyAi({
        filePath: videoPath,
        isVideo: true,
        workDir: WORK_DIR,
      });
      res.json(result);
    } catch (err) {
      const custom = err as Error & { statusCode?: number; code?: string };
      res.status(custom.statusCode || 500).json({ error: custom.message, code: custom.code || 'ASSEMBLYAI_ERROR' });
    }
  });

  // Inspect live Nara Mini V1 Hugging Face Gradio API schema
  app.get('/api/nara/schema', async (req, res) => {
    try {
      const override = typeof req.query.url === 'string' ? req.query.url : undefined;
      const schema = await inspectNaraGradioSchema(override, { forceRefresh: req.query.refresh === '1' });
      res.json({ ok: true, schema });
    } catch (err) {
      if (err instanceof NaraApiError) {
        return res.status(err.statusCode).json({ ok: false, error: err.message, code: err.code });
      }
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to inspect Nara Mini V1 schema.',
      });
    }
  });

  // Test optional external Nara Mini V1 endpoint (with SSRF guard)
  app.post('/api/nara/test', async (req, res) => {
    const url = String(req.body?.url || '').trim();
    const result = await runProviderTest('nara', url || undefined);
    if (!result.ok) {
      return res.json({ ok: false, error: result.message, code: result.code });
    }
    return res.json({ ok: true, message: result.message, details: result.details });
  });

  // Start FFmpeg MP4 Render Job
  app.post('/api/render/start', (req, res) => {
    try {
      const {
        serverVideoId,
        segments,
        subtitles,
        subtitleStyle,
        renderSettings,
        voiceVolume,
      } = req.body;

      if (!serverVideoId) {
        return res.status(400).json({
          error: 'Video ဖိုင် ID မတွေ့ပါ။ ဖြေရှင်းနည်း: Video Import စာမျက်နှာမှ Video ကို ပြန်ထည့်ပါ။',
          code: 'VIDEO_UNREADABLE',
        });
      }
      const videoPath = resolveVideoPath(serverVideoId);
      if (!videoPath) {
        return res.status(404).json({
          error:
            'မူရင်း Video ဖိုင်ကို Server ပေါ်တွင် မတွေ့ရှိပါ။ ဖြေရှင်းနည်း: Video Import မှ Video ကို ပြန်လည်ထည့်သွင်းပါ။',
          code: 'VIDEO_UNREADABLE',
        });
      }

      const safeRenderSettings = {
        aspectRatio: renderSettings?.aspectRatio || '9:16',
        resolution: renderSettings?.resolution || '720p',
        muteOriginalAudio: true,
      };

      const job = startRenderJob({
        videoPath,
        segments: Array.isArray(segments) ? segments : [],
        subtitles: Array.isArray(subtitles) ? subtitles : [],
        subtitleStyle,
        renderSettings: safeRenderSettings,
        voiceVolume: Number(voiceVolume ?? 100),
        audioDir: AUDIO_DIR,
        rendersDir: RENDERS_DIR,
        workDir: WORK_DIR,
      });

      res.json(job);
    } catch (err) {
      if (err instanceof RenderError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to start render.',
        code: 'RENDER_FAILED',
      });
    }
  });

  // Poll Render Job status
  app.get('/api/render/status/:jobId', (req, res) => {
    const job = getRenderJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Render job not found.' });
    }
    res.json(job);
  });

  // Vite dev middleware or static production build
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NT Recap Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
