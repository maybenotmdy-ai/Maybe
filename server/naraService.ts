import { validateExternalEndpointUrl } from './urlSecurity.ts';

export const DEFAULT_NARA_SPACE_URL = 'https://hugging-apps-nara-mini-v1-tts.hf.space';

export type NaraErrorCode =
  | 'TIMEOUT_ERROR'
  | 'SPACE_SLEEPING'
  | 'AUTH_ERROR'
  | 'QUEUE_ERROR'
  | 'AUDIO_GENERATION_ERROR'
  | 'INVALID_NARA_URL';

export class NaraApiError extends Error {
  statusCode: number;
  code: NaraErrorCode;

  constructor(code: NaraErrorCode, message: string, statusCode = 502) {
    super(message);
    this.name = 'NaraApiError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface NaraSchemaParameter {
  name: string;
  type: string;
  hasDefault: boolean;
  defaultValue: unknown;
  enumValues?: string[];
}

export interface NaraGradioSchema {
  spaceUrl: string;
  endpointPath: string;
  apiName: string;
  parameters: NaraSchemaParameter[];
  voices: string[];
  defaultVoice: string;
  normalizeNumbersParam?: string;
  normalizeNumbersDefault: boolean;
  outputComponent: string;
  hfTokenConfigured: boolean;
  discoveredAt: number;
}

interface GradioInfoParam {
  label?: string;
  parameter_name?: string;
  parameter_has_default?: boolean;
  parameter_default?: unknown;
  type?: {
    type?: string;
    enum?: unknown[];
  };
  component?: string;
}

interface GradioInfoEndpoint {
  parameters?: GradioInfoParam[];
  returns?: Array<{
    label?: string;
    component?: string;
  }>;
  api_visibility?: string;
}

interface GradioInfoResponse {
  named_endpoints?: Record<string, GradioInfoEndpoint>;
}

const schemaCache = new Map<string, NaraGradioSchema>();
const SCHEMA_TTL_MS = 5 * 60 * 1000;

export function getHfToken(): string {
  return (process.env.HF_TOKEN || '').trim();
}

export function isHfTokenConfigured(): boolean {
  return getHfToken().length > 0;
}

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getHfToken();
  return {
    ...(extra || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export function resolveNaraSpaceBaseUrl(overrideUrl?: string): string {
  const explicit = (overrideUrl || '').trim();
  if (explicit) {
    const check = validateExternalEndpointUrl(explicit, { requireHttps: true });
    if (!check.valid || !check.parsed) {
      throw new NaraApiError(
        'INVALID_NARA_URL',
        check.error || 'Invalid Nara Mini V1 URL. Must be a public https:// endpoint.',
        400
      );
    }
    return check.parsed.origin;
  }

  const envUrl = (process.env.NARA_MINI_URL || process.env.NARA_MINI_V1_URL || '').trim();
  if (envUrl) {
    const check = validateExternalEndpointUrl(envUrl, { requireHttps: true });
    if (check.valid && check.parsed) {
      return check.parsed.origin;
    }
  }

  return DEFAULT_NARA_SPACE_URL;
}

function classifyHttpFailure(status: number, bodyText: string, stage: string): NaraApiError {
  const lower = bodyText.toLowerCase();

  if (status === 401 || status === 403) {
    return new NaraApiError(
      'AUTH_ERROR',
      `Hugging Face Authentication Error (${status}): HF_TOKEN မမှန်ကန်ခြင်း သို့မဟုတ် ခွင့်ပြုချက်မရှိပါ (${stage})။ Settings > Secrets ထဲရှိ HF_TOKEN ကို စစ်ဆေးပါ။`,
      status
    );
  }

  if (
    status === 503 ||
    lower.includes('sleeping') ||
    lower.includes('space is paused') ||
    lower.includes('building') ||
    lower.includes('starting up') ||
    lower.includes('runtime error')
  ) {
    return new NaraApiError(
      'SPACE_SLEEPING',
      `Space Sleeping / Unavailable (${status}): Nara Mini V1 Hugging Face Space ခေတ္တအိပ်နေခြင်း သို့မဟုတ် စတင်နေခြင်းဖြစ်ပါသည်။ စက္ကန့် ၂၀–၆၀ ခန့်စောင့်ပြီး ပြန်စမ်းပါ။`,
      503
    );
  }

  if (status === 429 || lower.includes('queue')) {
    return new NaraApiError(
      'QUEUE_ERROR',
      `Gradio Queue Error (${status}): Nara Mini V1 Queue ပြည့်နေပါသည် (${stage})။ ခဏစောင့်ပြီး ပြန်လည်ကြိုးစားပါ။`,
      429
    );
  }

  if (status === 504) {
    return new NaraApiError(
      'TIMEOUT_ERROR',
      `TTS Generation Timeout (${status}): Nara Mini V1 အသံထုတ်လုပ်ချိန် ကြာမြင့်သွားပါသည် (${stage})။`,
      504
    );
  }

  return new NaraApiError(
    'QUEUE_ERROR',
    `Gradio Queue / TTS Error (${status}) during ${stage}: ${bodyText.slice(0, 160)}`,
    502
  );
}

function isAbortTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'TimeoutError' ||
    err.name === 'AbortError' ||
    err.message.toLowerCase().includes('timed out') ||
    err.message.toLowerCase().includes('timeout')
  );
}

export async function inspectNaraGradioSchema(
  overrideUrl?: string,
  options?: { forceRefresh?: boolean }
): Promise<NaraGradioSchema> {
  const spaceUrl = resolveNaraSpaceBaseUrl(overrideUrl);

  if (!options?.forceRefresh) {
    const cached = schemaCache.get(spaceUrl);
    if (cached && Date.now() - cached.discoveredAt < SCHEMA_TTL_MS) {
      return {
        ...cached,
        hfTokenConfigured: isHfTokenConfigured(),
      };
    }
  }

  let res: Response;
  try {
    res = await fetch(`${spaceUrl}/gradio_api/info`, {
      method: 'GET',
      headers: buildAuthHeaders({ Accept: 'application/json' }),
      signal: AbortSignal.timeout(12000),
    });
  } catch (err) {
    if (isAbortTimeoutError(err)) {
      throw new NaraApiError(
        'TIMEOUT_ERROR',
        'TTS Timeout: Nara Mini V1 /gradio_api/info Schema စစ်ဆေးချိန် ကျော်လွန်သွားပါသည်။',
        504
      );
    }
    throw new NaraApiError(
      'SPACE_SLEEPING',
      `Space Unavailable: Nara Mini V1 Space သို့ ချိတ်ဆက်၍မရပါ (${err instanceof Error ? err.message : 'Network error'})။`,
      503
    );
  }

  const rawText = await res.text();
  if (!res.ok) {
    throw classifyHttpFailure(res.status, rawText, 'schema discovery (/gradio_api/info)');
  }

  let info: GradioInfoResponse;
  try {
    info = JSON.parse(rawText) as GradioInfoResponse;
  } catch {
    if (rawText.toLowerCase().includes('sleeping') || rawText.toLowerCase().includes('huggingface')) {
      throw new NaraApiError(
        'SPACE_SLEEPING',
        'Nara Mini V1 Hugging Face Space returned an HTML status page instead of API JSON (Space may be sleeping or building).',
        503
      );
    }
    throw new NaraApiError(
      'QUEUE_ERROR',
      'Nara Mini V1 /gradio_api/info did not return valid JSON schema.',
      502
    );
  }

  const endpoints = info.named_endpoints || {};
  const entries = Object.entries(endpoints);
  if (entries.length === 0) {
    throw new NaraApiError(
      'QUEUE_ERROR',
      'No named endpoints found in Nara Mini V1 /gradio_api/info schema.',
      502
    );
  }

  // Locate the TTS endpoint by inspecting returns (Audio) & text parameter
  const matched =
    entries.find(([, ep]) => {
      const hasAudioReturn = (ep.returns || []).some((r) => r.component === 'Audio');
      const hasTextParam = (ep.parameters || []).some(
        (p) => p.type?.type === 'string' && !p.type?.enum
      );
      return hasAudioReturn && hasTextParam;
    }) ||
    entries.find(([name]) => name === '/generate') ||
    entries[0];

  const [endpointPath, endpointDef] = matched;
  const apiName = endpointPath.replace(/^\/+/, '');
  const rawParams = endpointDef.parameters || [];

  const parameters: NaraSchemaParameter[] = rawParams.map((p, idx) => ({
    name: p.parameter_name || `arg_${idx}`,
    type: p.type?.type || 'string',
    hasDefault: Boolean(p.parameter_has_default),
    defaultValue: p.parameter_default,
    enumValues: Array.isArray(p.type?.enum) ? p.type.enum.map(String) : undefined,
  }));

  const voiceParam = parameters.find(
    (p) => Array.isArray(p.enumValues) && p.enumValues.length > 0
  );
  const voices = voiceParam?.enumValues || [];
  const defaultVoice =
    typeof voiceParam?.defaultValue === 'string' && voices.includes(voiceParam.defaultValue)
      ? voiceParam.defaultValue
      : voices[0] || '';

  const normalizeParam = parameters.find((p) => p.type === 'boolean');
  const outputComponent = endpointDef.returns?.[0]?.component || 'Audio';

  const schema: NaraGradioSchema = {
    spaceUrl,
    endpointPath,
    apiName,
    parameters,
    voices,
    defaultVoice,
    normalizeNumbersParam: normalizeParam?.name,
    normalizeNumbersDefault:
      typeof normalizeParam?.defaultValue === 'boolean' ? normalizeParam.defaultValue : true,
    outputComponent,
    hfTokenConfigured: isHfTokenConfigured(),
    discoveredAt: Date.now(),
  };

  schemaCache.set(spaceUrl, schema);
  return schema;
}

function buildOrderedGradioInputs(
  schema: NaraGradioSchema,
  values: { text: string; voice: string; normalizeNumbers?: boolean }
): unknown[] {
  return schema.parameters.map((param) => {
    if (param.name === 'text' || (param.type === 'string' && !param.enumValues)) {
      return values.text;
    }
    if (param.name === 'voice' || (param.enumValues && param.enumValues.length > 0)) {
      if (param.enumValues && param.enumValues.includes(values.voice)) {
        return values.voice;
      }
      if (typeof param.defaultValue === 'string' && param.enumValues?.includes(param.defaultValue)) {
        return param.defaultValue;
      }
      return param.enumValues?.[0] || values.voice;
    }
    if (param.type === 'boolean') {
      return values.normalizeNumbers ?? (typeof param.defaultValue === 'boolean' ? param.defaultValue : true);
    }
    return param.hasDefault ? param.defaultValue : null;
  });
}

function parseGradioSseOutput(sseText: string): {
  status: 'complete' | 'error' | 'unknown';
  data?: unknown[];
  errorMessage?: string;
} {
  const blocks = sseText.split(/\r?\n\r?\n/);
  let lastError: string | undefined;

  for (const block of blocks) {
    if (!block.trim()) continue;
    const lines = block.split(/\r?\n/);
    let eventName = '';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    const joinedData = dataLines.join('\n').trim();
    if (eventName === 'complete' && joinedData) {
      try {
        const parsed = JSON.parse(joinedData);
        return {
          status: 'complete',
          data: Array.isArray(parsed) ? parsed : [parsed],
        };
      } catch {
        return {
          status: 'error',
          errorMessage: 'Failed to parse completed audio JSON payload from Gradio stream.',
        };
      }
    }

    if (eventName === 'error') {
      lastError = joinedData || 'Gradio execution returned an error event.';
    }
  }

  if (lastError) {
    return { status: 'error', errorMessage: lastError };
  }
  return { status: 'unknown' };
}

export async function synthesizeWithNaraGradio(params: {
  text: string;
  voiceName?: string;
  normalizeNumbers?: boolean;
  endpointOverride?: string;
}): Promise<{
  audioBuffer: Buffer;
  voiceUsed: string;
  schema: NaraGradioSchema;
}> {
  const schema = await inspectNaraGradioSchema(params.endpointOverride);
  const requestedVoice = (params.voiceName || '').trim();
  const voiceUsed =
    requestedVoice && schema.voices.includes(requestedVoice)
      ? requestedVoice
      : schema.defaultVoice;

  const orderedData = buildOrderedGradioInputs(schema, {
    text: params.text,
    voice: voiceUsed,
    normalizeNumbers: params.normalizeNumbers ?? schema.normalizeNumbersDefault,
  });

  const callUrl = `${schema.spaceUrl}/gradio_api/call/${encodeURIComponent(schema.apiName)}`;

  let callRes: Response;
  try {
    callRes = await fetch(callUrl, {
      method: 'POST',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ data: orderedData }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    if (isAbortTimeoutError(err)) {
      throw new NaraApiError(
        'TIMEOUT_ERROR',
        'Timed out submitting TTS job to Nara Mini V1 Gradio queue.',
        504
      );
    }
    throw new NaraApiError(
      'SPACE_SLEEPING',
      `Failed to connect to Nara Mini V1 Space (${err instanceof Error ? err.message : 'Network error'}).`,
      503
    );
  }

  const callBody = await callRes.text();
  if (!callRes.ok) {
    throw classifyHttpFailure(callRes.status, callBody, `TTS call (/gradio_api/call/${schema.apiName})`);
  }

  let eventId = '';
  try {
    const parsedCall = JSON.parse(callBody) as { event_id?: string };
    eventId = (parsedCall.event_id || '').trim();
  } catch {
    throw new NaraApiError(
      'QUEUE_ERROR',
      'Nara Mini V1 did not return a valid Gradio event_id JSON payload.',
      502
    );
  }

  if (!eventId) {
    throw new NaraApiError(
      'QUEUE_ERROR',
      'Nara Mini V1 returned an empty Gradio event_id.',
      502
    );
  }

  // Poll / stream the Gradio SSE result endpoint
  const pollUrl = `${schema.spaceUrl}/gradio_api/call/${encodeURIComponent(schema.apiName)}/${encodeURIComponent(eventId)}`;
  let pollRes: Response;
  try {
    pollRes = await fetch(pollUrl, {
      method: 'GET',
      headers: buildAuthHeaders({ Accept: 'text/event-stream' }),
      signal: AbortSignal.timeout(45000),
    });
  } catch (err) {
    if (isAbortTimeoutError(err)) {
      throw new NaraApiError(
        'TIMEOUT_ERROR',
        'Timed out waiting for Nara Mini V1 audio generation result.',
        504
      );
    }
    throw new NaraApiError(
      'QUEUE_ERROR',
      `Failed while polling Nara Mini V1 job result (${err instanceof Error ? err.message : 'Network error'}).`,
      502
    );
  }

  const sseBody = await pollRes.text();
  if (!pollRes.ok) {
    throw classifyHttpFailure(pollRes.status, sseBody, 'Gradio result polling');
  }

  const sseParsed = parseGradioSseOutput(sseBody);
  if (sseParsed.status === 'error') {
    throw new NaraApiError(
      'QUEUE_ERROR',
      `Nara Mini V1 Gradio queue error: ${sseParsed.errorMessage || 'Unknown error'}`,
      502
    );
  }
  if (sseParsed.status !== 'complete' || !sseParsed.data || sseParsed.data.length === 0) {
    throw new NaraApiError(
      'AUDIO_GENERATION_ERROR',
      'Nara Mini V1 completed without returning audio output metadata.',
      502
    );
  }

  const firstItem = sseParsed.data[0] as { url?: string; path?: string } | null;
  let audioFileUrl = firstItem?.url?.trim() || '';
  if (!audioFileUrl && firstItem?.path) {
    audioFileUrl = `${schema.spaceUrl}/gradio_api/file=${firstItem.path.replace(/^\/+/, '')}`;
  }

  if (!audioFileUrl) {
    throw new NaraApiError(
      'AUDIO_GENERATION_ERROR',
      'Nara Mini V1 output did not include a downloadable audio URL.',
      502
    );
  }

  const fileUrlCheck = validateExternalEndpointUrl(audioFileUrl, { requireHttps: true });
  if (!fileUrlCheck.valid || !fileUrlCheck.parsed) {
    throw new NaraApiError(
      'AUDIO_GENERATION_ERROR',
      `Blocked invalid Nara Mini V1 audio URL: ${fileUrlCheck.error || 'Unsafe URL'}`,
      502
    );
  }

  if (fileUrlCheck.parsed.origin !== schema.spaceUrl) {
    throw new NaraApiError(
      'AUDIO_GENERATION_ERROR',
      'Nara Mini V1 returned an unexpected off-origin audio URL.',
      502
    );
  }

  let audioRes: Response;
  try {
    audioRes = await fetch(fileUrlCheck.parsed.toString(), {
      method: 'GET',
      headers: buildAuthHeaders(),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    if (isAbortTimeoutError(err)) {
      throw new NaraApiError(
        'TIMEOUT_ERROR',
        'Timed out downloading generated WAV audio from Nara Mini V1.',
        504
      );
    }
    throw new NaraApiError(
      'AUDIO_GENERATION_ERROR',
      `Failed downloading Nara Mini V1 WAV audio (${err instanceof Error ? err.message : 'Network error'}).`,
      502
    );
  }

  if (!audioRes.ok) {
    const errText = await audioRes.text().catch(() => '');
    throw classifyHttpFailure(audioRes.status, errText, 'audio file download');
  }

  const arrayBuf = await audioRes.arrayBuffer();
  const audioBuffer = Buffer.from(arrayBuf);
  if (audioBuffer.byteLength < 44) {
    throw new NaraApiError(
      'AUDIO_GENERATION_ERROR',
      'Nara Mini V1 returned an empty or truncated audio file.',
      502
    );
  }

  return {
    audioBuffer,
    voiceUsed,
    schema,
  };
}
