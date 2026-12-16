import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { ProviderId, ProviderTestResult } from '../src/types.ts';
import { ai, formatGeminiError, getGeminiConfigured } from './geminiService.ts';
import { validateExternalEndpointUrl } from './urlSecurity.ts';

const execFileAsync = promisify(execFile);

export async function testGeminiConnection(): Promise<ProviderTestResult> {
  if (!getGeminiConfigured()) {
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
    const res = await Promise.race([
      ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: 'Reply with exactly: OK',
        generation_config: { thinking_level: 'low' },
        store: false,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Gemini connection test timed out after 10s.')), 10000)
      ),
    ]);
    const text = res.output_text?.trim() || '';
    if (!text) {
      return {
        provider: 'gemini',
        name: 'Gemini AI (Video, Script & TTS)',
        optional: false,
        status: 'failed',
        ok: false,
        code: 'EMPTY_RESPONSE',
        message: 'Gemini returned an empty response.',
        checkedAt: Date.now(),
      };
    }
    return {
      provider: 'gemini',
      name: 'Gemini AI (Video, Script & TTS)',
      optional: false,
      status: 'connected',
      ok: true,
      message: 'Authenticated and verified live response with gemini-4-hydrogen.',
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

export async function callGroqChat(params: {
  prompt: string;
  systemPrompt?: string;
  model?: string;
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

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: params.model || 'llama-3.3-70b-versatile',
      messages: [
        ...(params.systemPrompt ? [{ role: 'system', content: params.systemPrompt }] : []),
        { role: 'user', content: params.prompt },
      ],
      temperature: 0.4,
    }),
    signal: AbortSignal.timeout(20000),
  });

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

export async function transcribeWithAssemblyAi(params: {
  filePath: string;
  isVideo?: boolean;
  workDir: string;
}) {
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
    audioPath = path.join(params.workDir, `aai_${Date.now()}.mp3`);
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      params.filePath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-b:a',
      '64k',
      audioPath,
    ]);
    cleanup = true;
  }

  try {
    const audioBytes = fs.readFileSync(audioPath);
    const uploadRes = await fetch('https://api.assemblyai.com/v2/upload', {
      method: 'POST',
      headers: {
        Authorization: apiKey,
        'Content-Type': 'application/octet-stream',
      },
      body: audioBytes,
      signal: AbortSignal.timeout(30000),
    });

    if (!uploadRes.ok) {
      throw new Error(`AssemblyAI audio upload failed (${uploadRes.status}).`);
    }

    const { upload_url } = (await uploadRes.json()) as { upload_url: string };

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
      signal: AbortSignal.timeout(15000),
    });

    if (txRes.status === 429) {
      throw new Error('AssemblyAI rate limit exceeded during transcription request.');
    }
    if (!txRes.ok) {
      throw new Error(`AssemblyAI transcription request failed (${txRes.status}).`);
    }

    const tx = (await txRes.json()) as { id: string; status: string };

    // Poll up to 45 seconds for transcription result
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const pollRes = await fetch(`https://api.assemblyai.com/v2/transcript/${encodeURIComponent(tx.id)}`, {
        headers: { Authorization: apiKey },
      });
      if (!pollRes.ok) continue;
      const pollData = (await pollRes.json()) as {
        id: string;
        status: string;
        text?: string;
        words?: Array<{ text: string; start: number; end: number; speaker?: string }>;
        utterances?: Array<{ speaker: string; text: string; start: number; end: number }>;
        error?: string;
      };
      if (pollData.status === 'completed') {
        return pollData;
      }
      if (pollData.status === 'error') {
        throw new Error(pollData.error || 'AssemblyAI transcription returned an error.');
      }
    }

    return { id: tx.id, status: 'processing', message: 'Transcription queued and processing.' };
  } finally {
    if (cleanup && fs.existsSync(audioPath)) {
      fs.unlinkSync(audioPath);
    }
  }
}

export async function testNaraMiniV1Connection(overrideUrl?: string): Promise<ProviderTestResult> {
  const targetUrl = (
    overrideUrl ||
    process.env.NARA_MINI_URL ||
    process.env.NARA_MINI_V1_URL ||
    ''
  ).trim();

  if (!targetUrl) {
    return {
      provider: 'nara',
      name: 'Nara Mini V1 (Myanmar TTS)',
      optional: false,
      status: 'not_connected',
      ok: false,
      code: 'NARA_NOT_CONNECTED',
      message:
        'NOT CONNECTED — No public HTTPS Nara Mini V1 server URL (NARA_MINI_URL) is configured. Loopback (127.0.0.1 / localhost) and private IPs are blocked.',
      details:
        'To connect: Deploy YeeNyunn/nara-mini-v1 on a public HTTPS host (e.g. Cloud Run, VPS with TLS/Nginx, or Cloudflare Tunnel) and set NARA_MINI_URL="https://your-host.example.com/tts" in Server Secrets.',
      checkedAt: Date.now(),
    };
  }

  const check = validateExternalEndpointUrl(targetUrl, { requireHttps: true });
  if (!check.valid || !check.parsed) {
    return {
      provider: 'nara',
      name: 'Nara Mini V1 (Myanmar TTS)',
      optional: false,
      status: 'failed',
      ok: false,
      code: 'INVALID_ENDPOINT_URL',
      message: check.error || 'Invalid Nara Mini V1 URL. A public https:// URL is required.',
      checkedAt: Date.now(),
    };
  }

  try {
    const res = await fetch(check.parsed.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'မင်္ဂလာပါ',
        voice: 'shoon',
        language: 'my-MM',
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return {
        provider: 'nara',
        name: 'Nara Mini V1 (Myanmar TTS)',
        optional: false,
        status: 'failed',
        ok: false,
        code: `HTTP_${res.status}`,
        message: `Nara Mini V1 HTTPS endpoint responded with HTTP ${res.status}. Audio generation was not confirmed.`,
        checkedAt: Date.now(),
      };
    }

    const contentType = res.headers.get('content-type') || '';
    const bytes = await res.arrayBuffer();
    if (!contentType.includes('audio') && bytes.byteLength < 100) {
      return {
        provider: 'nara',
        name: 'Nara Mini V1 (Myanmar TTS)',
        optional: false,
        status: 'failed',
        ok: false,
        code: 'INVALID_AUDIO_RESPONSE',
        message: 'Nara Mini V1 HTTPS endpoint did not return valid audio bytes.',
        checkedAt: Date.now(),
      };
    }

    return {
      provider: 'nara',
      name: 'Nara Mini V1 (Myanmar TTS)',
      optional: false,
      status: 'connected',
      ok: true,
      message: `Connected to Nara Mini V1 HTTPS endpoint and verified Myanmar audio generation (${bytes.byteLength} bytes).`,
      checkedAt: Date.now(),
    };
  } catch (err) {
    return {
      provider: 'nara',
      name: 'Nara Mini V1 (Myanmar TTS)',
      optional: false,
      status: 'failed',
      ok: false,
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Unable to reach Nara Mini V1 HTTPS endpoint.',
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
  const rawNaraUrl = (
    naraOverrideUrl ||
    process.env.NARA_MINI_URL ||
    process.env.NARA_MINI_V1_URL ||
    ''
  ).trim();
  const naraCheck = rawNaraUrl
    ? validateExternalEndpointUrl(rawNaraUrl, { requireHttps: true })
    : { valid: false };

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
      message: naraCheck.valid
        ? 'Public HTTPS NARA_MINI_URL endpoint detected. Click Test Connection to verify Myanmar audio output.'
        : rawNaraUrl
        ? `NOT CONNECTED — Current endpoint blocked (${naraCheck.error || 'Requires public https:// URL'}).`
        : 'NOT CONNECTED — Requires public HTTPS NARA_MINI_URL backend endpoint (no localhost/127.0.0.1).',
      details: naraCheck.valid
        ? undefined
        : 'Deploy YeeNyunn/nara-mini-v1 on Cloud Run, a TLS-secured VPS, or Cloudflare Tunnel and set NARA_MINI_URL="https://.../tts".',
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
