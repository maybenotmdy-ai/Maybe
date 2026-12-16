import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { ProviderId, ProviderTestResult } from '../src/types.ts';
import { formatGeminiError, getGeminiConfigured } from './geminiService.ts';
import {
  DEFAULT_NARA_SPACE_URL,
  inspectNaraGradioSchema,
  isHfTokenConfigured,
  NaraApiError,
  resolveNaraSpaceBaseUrl,
  synthesizeWithNaraGradio,
} from './naraService.ts';

const execFileAsync = promisify(execFile);

export async function testGeminiConnection(): Promise<ProviderTestResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      provider: 'gemini',
      name: 'Gemini AI (Video, Script & TTS)',
      optional: false,
      status: 'configuration_required',
      ok: false,
      code: 'MISSING_API_KEY',
      message: 'GEMINI_API_KEY is not configured in server secrets.',
      checkedAt: Date.now(),
    };
  }

  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=5', {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKey,
      },
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 400 || res.status === 401 || res.status === 403) {
      return {
        provider: 'gemini',
        name: 'Gemini AI (Video, Script & TTS)',
        optional: false,
        status: 'failed',
        ok: false,
        code: 'AUTH_FAILED',
        message: 'Gemini API authentication failed. Please verify GEMINI_API_KEY in Settings > Secrets.',
        checkedAt: Date.now(),
      };
    }

    if (res.status === 429) {
      return {
        provider: 'gemini',
        name: 'Gemini AI (Video, Script & TTS)',
        optional: false,
        status: 'failed',
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Gemini API rate limit reached. Please wait a moment and retry.',
        checkedAt: Date.now(),
      };
    }

    if (!res.ok) {
      return {
        provider: 'gemini',
        name: 'Gemini AI (Video, Script & TTS)',
        optional: false,
        status: 'failed',
        ok: false,
        code: `HTTP_${res.status}`,
        message: `Gemini API returned HTTP ${res.status}.`,
        checkedAt: Date.now(),
      };
    }

    const data = (await res.json()) as { models?: Array<{ name: string }> };
    const count = data.models?.length || 0;
    return {
      provider: 'gemini',
      name: 'Gemini AI (Video, Script & TTS)',
      optional: false,
      status: 'connected',
      ok: true,
      message: `Authenticated with Gemini API (${count}+ models accessible).`,
      details: 'Server-side GEMINI_API_KEY active',
      checkedAt: Date.now(),
    };
  } catch (err) {
    const formatted = formatGeminiError(err);
    return {
      provider: 'gemini',
      name: 'Gemini AI (Video, Script & TTS)',
      optional: false,
      status: 'failed',
      ok: false,
      code: formatted.code,
      message: formatted.message,
      checkedAt: Date.now(),
    };
  }
}

export async function testGroqConnection(): Promise<ProviderTestResult> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return {
      provider: 'groq',
      name: 'Groq API',
      optional: false,
      status: 'configuration_required',
      ok: false,
      code: 'MISSING_API_KEY',
      message: 'GROQ_API_KEY is not set in server environment secrets.',
      details: 'Set GROQ_API_KEY in AI Studio Settings > Secrets to enable Groq.',
      checkedAt: Date.now(),
    };
  }

  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 401 || res.status === 403) {
      return {
        provider: 'groq',
        name: 'Groq API',
        optional: false,
        status: 'failed',
        ok: false,
        code: 'AUTH_FAILED',
        message: 'Groq API authentication failed (invalid or revoked GROQ_API_KEY).',
        checkedAt: Date.now(),
      };
    }

    if (res.status === 429) {
      const retryAfter = res.headers.get('retry-after') || 'a few seconds';
      return {
        provider: 'groq',
        name: 'Groq API',
        optional: false,
        status: 'failed',
        ok: false,
        code: 'RATE_LIMITED',
        message: `Groq rate limit reached. Retry after ${retryAfter}.`,
        checkedAt: Date.now(),
      };
    }

    if (!res.ok) {
      return {
        provider: 'groq',
        name: 'Groq API',
        optional: false,
        status: 'failed',
        ok: false,
        code: `HTTP_${res.status}`,
        message: `Groq API returned HTTP ${res.status}.`,
        checkedAt: Date.now(),
      };
    }

    const data = (await res.json()) as { data?: Array<{ id: string }> };
    const modelIds = (data.data || []).map((m) => m.id);
    if (modelIds.length === 0) {
      return {
        provider: 'groq',
        name: 'Groq API',
        optional: false,
        status: 'failed',
        ok: false,
        code: 'NO_MODELS',
        message: 'Groq responded, but no models are available for this key.',
        checkedAt: Date.now(),
      };
    }

    return {
      provider: 'groq',
      name: 'Groq API',
      optional: false,
      status: 'connected',
      ok: true,
      message: `Connected to Groq (${modelIds.length} models available).`,
      details: `Sample models: ${modelIds.slice(0, 3).join(', ')}`,
      checkedAt: Date.now(),
    };
  } catch (err) {
    return {
      provider: 'groq',
      name: 'Groq API',
      optional: false,
      status: 'failed',
      ok: false,
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Failed to connect to Groq API.',
      checkedAt: Date.now(),
    };
  }
}

let cachedGroqModel: { id: string; fetchedAt: number } | null = null;

async function resolveGroqChatModel(apiKey: string, signal?: AbortSignal): Promise<string> {
  if (cachedGroqModel && Date.now() - cachedGroqModel.fetchedAt < 5 * 60 * 1000) {
    return cachedGroqModel.id;
  }

  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: signal || AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: Array<{ id: string }> };
      const ids = (json.data || []).map((m) => m.id);
      const preferred = [
        'openai/gpt-oss-120b',
        'llama-3.3-70b-versatile',
        'qwen/qwen3-32b',
        'openai/gpt-oss-20b',
        'llama-3.1-8b-instant',
      ];
      for (const p of preferred) {
        if (ids.includes(p)) {
          cachedGroqModel = { id: p, fetchedAt: Date.now() };
          return p;
        }
      }
      const fallback = ids.find(
        (id) =>
          !id.includes('whisper') &&
          !id.includes('guard') &&
          !id.includes('safeguard') &&
          !id.includes('tts')
      );
      if (fallback) {
        cachedGroqModel = { id: fallback, fetchedAt: Date.now() };
        return fallback;
      }
    }
  } catch {
    // Fall back to default model below
  }

  return 'openai/gpt-oss-120b';
}

export async function callGroqChat(params: {
  prompt: string;
  systemPrompt?: string;
  model?: string;
  jsonMode?: boolean;
  temperature?: number;
  signal?: AbortSignal;
}) {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error('GROQ_API_KEY is missing in server environment.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 503;
    err.code = 'MISSING_API_KEY';
    throw err;
  }

  const chosenModel = params.model || (await resolveGroqChatModel(apiKey, params.signal));
  const combinedSignal = params.signal
    ? AbortSignal.any([params.signal, AbortSignal.timeout(45000)])
    : AbortSignal.timeout(45000);

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: chosenModel,
      messages: [
        ...(params.systemPrompt ? [{ role: 'system', content: params.systemPrompt }] : []),
        { role: 'user', content: params.prompt },
      ],
      temperature: params.temperature ?? 0.3,
      ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal: combinedSignal,
  });

  if (res.status === 401 || res.status === 403) {
    const err = new Error('Groq API authentication failed. Please verify GROQ_API_KEY in Settings > Secrets.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = res.status;
    err.code = 'AUTH_FAILED';
    throw err;
  }

  if (res.status === 429) {
    const retry = res.headers.get('retry-after') || 'shortly';
    const err = new Error(`Groq rate limit exceeded. Retry after ${retry}.`) as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 429;
    err.code = 'RATE_LIMITED';
    throw err;
  }

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    const err = new Error(`Groq API error (${res.status}): ${bodyText.slice(0, 200)}`) as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = res.status;
    err.code = 'GROQ_API_ERROR';
    throw err;
  }

  return res.json();
}

export async function testAssemblyAiConnection(): Promise<ProviderTestResult> {
  const apiKey = process.env.ASSEMBLYAI_API_KEY?.trim();
  if (!apiKey) {
    return {
      provider: 'assemblyai',
      name: 'AssemblyAI (Audio, Timestamps & Speakers)',
      optional: false,
      status: 'configuration_required',
      ok: false,
      code: 'MISSING_API_KEY',
      message: 'ASSEMBLYAI_API_KEY is not set in server environment secrets.',
      details: 'Set ASSEMBLYAI_API_KEY in AI Studio Settings > Secrets to enable AssemblyAI.',
      checkedAt: Date.now(),
    };
  }

  try {
    const res = await fetch('https://api.assemblyai.com/v2/transcript?limit=1', {
      method: 'GET',
      headers: {
        Authorization: apiKey,
      },
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 401 || res.status === 403) {
      return {
        provider: 'assemblyai',
        name: 'AssemblyAI (Audio, Timestamps & Speakers)',
        optional: false,
        status: 'failed',
        ok: false,
        code: 'AUTH_FAILED',
        message: 'AssemblyAI authentication failed (invalid ASSEMBLYAI_API_KEY).',
        checkedAt: Date.now(),
      };
    }

    if (res.status === 429) {
      return {
        provider: 'assemblyai',
        name: 'AssemblyAI (Audio, Timestamps & Speakers)',
        optional: false,
        status: 'failed',
        ok: false,
        code: 'RATE_LIMITED',
        message: 'AssemblyAI rate limit reached. Please try again shortly.',
        checkedAt: Date.now(),
      };
    }

    if (!res.ok) {
      return {
        provider: 'assemblyai',
        name: 'AssemblyAI (Audio, Timestamps & Speakers)',
        optional: false,
        status: 'failed',
        ok: false,
        code: `HTTP_${res.status}`,
        message: `AssemblyAI returned HTTP ${res.status}.`,
        checkedAt: Date.now(),
      };
    }

    return {
      provider: 'assemblyai',
      name: 'AssemblyAI (Audio, Timestamps & Speakers)',
      optional: false,
      status: 'connected',
      ok: true,
      message: 'Connected to AssemblyAI v2 API (audio upload, word timestamps, speaker labels ready).',
      checkedAt: Date.now(),
    };
  } catch (err) {
    return {
      provider: 'assemblyai',
      name: 'AssemblyAI (Audio, Timestamps & Speakers)',
      optional: false,
      status: 'failed',
      ok: false,
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Failed to connect to AssemblyAI API.',
      checkedAt: Date.now(),
    };
  }
}

export interface AssemblyAiTranscriptResult {
  id: string;
  status: string;
  text?: string;
  words?: Array<{ text: string; start: number; end: number; speaker?: string }>;
  utterances?: Array<{ speaker: string; text: string; start: number; end: number }>;
  error?: string;
}

export async function transcribeWithAssemblyAi(params: {
  filePath: string;
  isVideo?: boolean;
  workDir: string;
  signal?: AbortSignal;
  onStatus?: (status: string) => void;
}): Promise<AssemblyAiTranscriptResult> {
  const apiKey = process.env.ASSEMBLYAI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error('ASSEMBLYAI_API_KEY is not configured in server secrets.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 503;
    err.code = 'MISSING_API_KEY';
    throw err;
  }

  let audioPath = params.filePath;
  let cleanup = false;

  if (params.isVideo) {
    audioPath = path.join(params.workDir, `aai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp3`);
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      params.filePath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '64k',
      audioPath,
    ]);
    cleanup = true;
  }

  try {
    if (params.signal?.aborted) {
      throw new Error('JOB_CANCELLED');
    }

    const audioBytes = fs.readFileSync(audioPath);
    const uploadSignal = params.signal
      ? AbortSignal.any([params.signal, AbortSignal.timeout(45000)])
      : AbortSignal.timeout(45000);

    const uploadRes = await fetch('https://api.assemblyai.com/v2/upload', {
      method: 'POST',
      headers: {
        Authorization: apiKey,
        'Content-Type': 'application/octet-stream',
      },
      body: audioBytes,
      signal: uploadSignal,
    });

    if (uploadRes.status === 401 || uploadRes.status === 403) {
      throw new Error('AssemblyAI authentication failed during audio upload.');
    }
    if (!uploadRes.ok) {
      throw new Error(`AssemblyAI audio upload failed (${uploadRes.status}).`);
    }

    const { upload_url } = (await uploadRes.json()) as { upload_url: string };

    const txSignal = params.signal
      ? AbortSignal.any([params.signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000);

    const txRes = await fetch('https://api.assemblyai.com/v2/transcript', {
      method: 'POST',
      headers: {
        Authorization: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        audio_url: upload_url,
        speaker_labels: true,
        speech_models: ['universal-2'],
      }),
      signal: txSignal,
    });

    if (txRes.status === 429) {
      throw new Error('AssemblyAI rate limit exceeded during transcription request.');
    }
    if (!txRes.ok) {
      const txt = await txRes.text().catch(() => '');
      throw new Error(`AssemblyAI transcription request failed (${txRes.status}): ${txt.slice(0, 160)}`);
    }

    const tx = (await txRes.json()) as { id: string; status: string };
    params.onStatus?.(tx.status || 'queued');

    // Poll up to 150 seconds (60 * 2.5s) for transcription result
    for (let i = 0; i < 60; i++) {
      if (params.signal?.aborted) {
        throw new Error('JOB_CANCELLED');
      }
      await new Promise((r) => setTimeout(r, 2500));
      if (params.signal?.aborted) {
        throw new Error('JOB_CANCELLED');
      }

      const pollRes = await fetch(`https://api.assemblyai.com/v2/transcript/${encodeURIComponent(tx.id)}`, {
        headers: { Authorization: apiKey },
        signal: params.signal
          ? AbortSignal.any([params.signal, AbortSignal.timeout(15000)])
          : AbortSignal.timeout(15000),
      });

      if (!pollRes.ok) continue;
      const pollData = (await pollRes.json()) as AssemblyAiTranscriptResult;
      params.onStatus?.(pollData.status);

      if (pollData.status === 'completed') {
        return pollData;
      }
      if (pollData.status === 'error') {
        throw new Error(pollData.error || 'AssemblyAI transcription returned an error.');
      }
    }

    throw new Error('AssemblyAI transcription timed out while waiting for completion.');
  } finally {
    if (cleanup && fs.existsSync(audioPath)) {
      fs.unlinkSync(audioPath);
    }
  }
}

export async function testNaraMiniV1Connection(overrideUrl?: string): Promise<ProviderTestResult> {
  try {
    const schema = await inspectNaraGradioSchema(overrideUrl, { forceRefresh: true });
    const testResult = await synthesizeWithNaraGradio({
      text: 'မင်္ဂလာပါ',
      voiceName: schema.defaultVoice,
      normalizeNumbers: schema.normalizeNumbersDefault,
      endpointOverride: overrideUrl,
    });

    const tokenNote = isHfTokenConfigured()
      ? 'HF_TOKEN Bearer auth active'
      : 'Public Space access (add HF_TOKEN in Secrets for higher quota/private Spaces)';

    return {
      provider: 'nara',
      name: 'Nara Mini V1 (Myanmar TTS)',
      optional: false,
      status: 'connected',
      ok: true,
      message: `Connected to ${schema.spaceUrl} (${schema.endpointPath}) and generated verified Myanmar audio (${testResult.audioBuffer.byteLength} bytes).`,
      details: `Voices: ${schema.voices.join(', ')} · ${tokenNote}`,
      checkedAt: Date.now(),
    };
  } catch (err) {
    if (err instanceof NaraApiError) {
      return {
        provider: 'nara',
        name: 'Nara Mini V1 (Myanmar TTS)',
        optional: false,
        status: 'failed',
        ok: false,
        code: err.code,
        message: err.message,
        checkedAt: Date.now(),
      };
    }
    return {
      provider: 'nara',
      name: 'Nara Mini V1 (Myanmar TTS)',
      optional: false,
      status: 'failed',
      ok: false,
      code: 'NARA_ERROR',
      message: err instanceof Error ? err.message : 'Unable to reach Nara Mini V1 Hugging Face Space.',
      checkedAt: Date.now(),
    };
  }
}

export async function testCloudflareConnection(): Promise<ProviderTestResult> {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();

  if (!token || !accountId) {
    return {
      provider: 'cloudflare',
      name: 'Cloudflare Workers AI (Optional)',
      optional: true,
      status: 'not_connected',
      ok: false,
      code: 'OPTIONAL_NOT_CONFIGURED',
      message:
        'Optional provider not configured (requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in server secrets). Other services operate normally without it.',
      checkedAt: Date.now(),
    };
  }

  try {
    const verifyRes = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/models/search?per_page=3`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      }
    );

    if (verifyRes.status === 401 || verifyRes.status === 403) {
      return {
        provider: 'cloudflare',
        name: 'Cloudflare Workers AI (Optional)',
        optional: true,
        status: 'failed',
        ok: false,
        code: 'AUTH_FAILED',
        message: 'Cloudflare API token authentication or account permission check failed.',
        checkedAt: Date.now(),
      };
    }

    if (verifyRes.status === 429) {
      return {
        provider: 'cloudflare',
        name: 'Cloudflare Workers AI (Optional)',
        optional: true,
        status: 'failed',
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Cloudflare API rate limit reached.',
        checkedAt: Date.now(),
      };
    }

    if (!verifyRes.ok) {
      return {
        provider: 'cloudflare',
        name: 'Cloudflare Workers AI (Optional)',
        optional: true,
        status: 'failed',
        ok: false,
        code: `HTTP_${verifyRes.status}`,
        message: `Cloudflare Workers AI returned HTTP ${verifyRes.status}.`,
        checkedAt: Date.now(),
      };
    }

    const json = (await verifyRes.json()) as { success?: boolean; result?: Array<{ name: string }> };
    if (!json.success) {
      return {
        provider: 'cloudflare',
        name: 'Cloudflare Workers AI (Optional)',
        optional: true,
        status: 'failed',
        ok: false,
        code: 'API_ERROR',
        message: 'Cloudflare Workers AI returned success=false.',
        checkedAt: Date.now(),
      };
    }

    return {
      provider: 'cloudflare',
      name: 'Cloudflare Workers AI (Optional)',
      optional: true,
      status: 'connected',
      ok: true,
      message: `Connected to Cloudflare Workers AI (${json.result?.length || 0} sample models listed).`,
      checkedAt: Date.now(),
    };
  } catch (err) {
    return {
      provider: 'cloudflare',
      name: 'Cloudflare Workers AI (Optional)',
      optional: true,
      status: 'failed',
      ok: false,
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Cloudflare connection failed.',
      checkedAt: Date.now(),
    };
  }
}

export function getInitialProviderStatuses(naraOverrideUrl?: string): ProviderTestResult[] {
  const hasGemini = getGeminiConfigured();
  const hasGroq = Boolean(process.env.GROQ_API_KEY?.trim());
  const hasAssembly = Boolean(process.env.ASSEMBLYAI_API_KEY?.trim());
  const hasCf = Boolean(process.env.CLOUDFLARE_API_TOKEN?.trim() && process.env.CLOUDFLARE_ACCOUNT_ID?.trim());
  const hasHfToken = isHfTokenConfigured();
  let resolvedNaraUrl = DEFAULT_NARA_SPACE_URL;
  try {
    resolvedNaraUrl = resolveNaraSpaceBaseUrl(naraOverrideUrl);
  } catch {
    resolvedNaraUrl = DEFAULT_NARA_SPACE_URL;
  }

  return [
    {
      provider: 'gemini',
      name: 'Gemini AI (Video, Script & TTS)',
      optional: false,
      status: hasGemini ? 'not_connected' : 'configuration_required',
      ok: false,
      message: hasGemini
        ? 'Server secret detected. Click Test Connection to verify live response.'
        : 'GEMINI_API_KEY missing in server secrets.',
    },
    {
      provider: 'groq',
      name: 'Groq API',
      optional: false,
      status: hasGroq ? 'not_connected' : 'configuration_required',
      ok: false,
      message: hasGroq
        ? 'GROQ_API_KEY detected. Click Test Connection to verify model availability.'
        : 'GROQ_API_KEY is not configured in server secrets.',
    },
    {
      provider: 'assemblyai',
      name: 'AssemblyAI (Audio, Timestamps & Speakers)',
      optional: false,
      status: hasAssembly ? 'not_connected' : 'configuration_required',
      ok: false,
      message: hasAssembly
        ? 'ASSEMBLYAI_API_KEY detected. Click Test Connection to verify authentication.'
        : 'ASSEMBLYAI_API_KEY is not configured in server secrets.',
    },
    {
      provider: 'nara',
      name: 'Nara Mini V1 (Myanmar TTS)',
      optional: false,
      status: 'not_connected',
      ok: false,
      message: `Hugging Face Space ready (${resolvedNaraUrl}). Click Test Connection to inspect /gradio_api/info and verify Myanmar WAV output.`,
      details: hasHfToken
        ? 'HF_TOKEN detected in server secrets (Bearer auth active).'
        : 'HF_TOKEN not set in server secrets (will use public Space access; set HF_TOKEN in Secrets if required).',
    },
    {
      provider: 'cloudflare',
      name: 'Cloudflare Workers AI (Optional)',
      optional: true,
      status: hasCf ? 'not_connected' : 'not_connected',
      ok: false,
      message: hasCf
        ? 'Cloudflare credentials detected. Click Test Connection to verify.'
        : 'Optional provider disabled until CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are set.',
    },
  ];
}

export async function runProviderTest(provider: ProviderId, naraOverrideUrl?: string): Promise<ProviderTestResult> {
  switch (provider) {
    case 'gemini':
      return testGeminiConnection();
    case 'groq':
      return testGroqConnection();
    case 'assemblyai':
      return testAssemblyAiConnection();
    case 'nara':
      return testNaraMiniV1Connection(naraOverrideUrl);
    case 'cloudflare':
      return testCloudflareConnection();
  }
}
