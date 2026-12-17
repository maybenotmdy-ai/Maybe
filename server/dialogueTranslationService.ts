import type { AnalyzedCharacter, TranscriptUtterance } from '../src/types.ts';
import { ai, createInteractionWithFreeTierFallback, getGeminiConfigured } from './geminiService.ts';
import { callGroqChat } from './providersService.ts';

export interface TranslatedDialogueItem {
  id: string;
  utteranceIndex: number;
  speakerId: string;
  uncertainSpeaker: boolean;
  startSec: number;
  endSec: number;
  originalDialogue: string;
  translationMm: string;
  emotion: string;
}

const NON_DIALOGUE_ONLY_REGEX =
  /^\s*(?:\[[^\]]*\]|\([^)]*\)|♪+|music|applause|laughter|sfx|sound\s*effect|silence|sighs?|groans?|inaudible|unintelligible|[.,!?;:\-–—…\s]+)\s*$/i;

function cleanSpokenUtteranceText(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/♪+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function sanitizeTranslatedDialogue(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^\s*[-•*]\s+/gm, '')
    .replace(/^\s*(?:Speaker\s*[A-Z0-9]+|Character\s*[A-Z0-9]+|[A-Z])\s*:\s*/gim, '')
    .replace(/^["“「]|["”」]$/g, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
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
    throw new Error('Dialogue translation returned malformed JSON.');
  }
}

export async function translateDialogueUtterances(params: {
  utterances: TranscriptUtterance[];
  storySummaryMm?: string;
  characters?: AnalyzedCharacter[];
}): Promise<{ dialogues: TranslatedDialogueItem[] }> {
  const filtered = params.utterances
    .map((u, idx) => {
      const cleaned = cleanSpokenUtteranceText(u.text || '');
      const isNonDialogue = !cleaned || NON_DIALOGUE_ONLY_REGEX.test(u.text || '');
      const speakerRaw = String(u.speaker || '').trim();
      const speakerId = speakerRaw || 'unknown';
      const uncertainSpeaker =
        !speakerRaw ||
        speakerRaw.toLowerCase() === 'unknown' ||
        cleaned.split(/\s+/).length <= 1;

      return {
        utteranceIndex: idx,
        speakerId,
        uncertainSpeaker,
        startSec: Number((Number(u.startSec) || 0).toFixed(2)),
        endSec: Number(Math.max((Number(u.startSec) || 0) + 0.4, Number(u.endSec) || 0.5).toFixed(2)),
        originalDialogue: cleaned,
        isNonDialogue,
      };
    })
    .filter((item) => !item.isNonDialogue)
    .sort((a, b) => a.startSec - b.startSec);

  if (filtered.length === 0) {
    throw new Error(
      'မူရင်း Video ထဲတွင် ဇာတ်ကောင်များ ပြောဆိုထားသော Dialogue မတွေ့ရှိပါ (Sound/Music သာ ဖြစ်နိုင်ပါသည်)။'
    );
  }

  const systemPrompt = `You are an expert Burmese Film Dialogue Dubbing Translator.
Translate ONLY the provided character dialogue lines into natural, expressive, everyday spoken Myanmar (မြန်မာစကားပြော) suitable for AI dubbing/voiceover.

STRICT RULES:
1. DIALOGUE ONLY: Translate ONLY what each character actually says in originalDialogue. NEVER add narrator commentary ("သူကပြောလိုက်တယ်", "အဲဒီနောက်..."), scene descriptions, background music notes, or un-spoken words.
2. NATURAL SPOKEN BURMESE: Use everyday colloquial Burmese speech in clean Myanmar Unicode (never Zawgyi). Avoid formal/literary wording ("သည်", "၏", "၌", "၍") and avoid stiff word-for-word literal translation.
3. NATURAL PARTICLES & EMOTION: Use natural Burmese conversational endings where appropriate (ပါ, နော်, လေ, ပေါ့, လား, လဲ, ဟာ, ကွာ, တယ်) and Myanmar punctuation (။ ၊) matching the speaker's emotion (anger, urgency, sadness, affection, casual talk) and relationship context.
4. PRESERVE MEANING & LENGTH: Keep exact intent and meaning faithfully. Keep translations concise enough to fit naturally inside the original durationSec window without rushing.
5. NO SPEAKER LABELS: NEVER include "Speaker A:", "Speaker B:", "A:", or character prefixes inside translationMm. Use speakerId only internally to maintain consistent character tone across turns.
6. NO MARKDOWN OR EXTRA TEXT: Output ONLY valid JSON matching the schema.`;

  const promptPayload = filtered.map((d) => ({
    utteranceIndex: d.utteranceIndex,
    speakerId: d.speakerId,
    durationSec: Number((d.endSec - d.startSec).toFixed(2)),
    originalDialogue: d.originalDialogue,
  }));

  const prompt = `${params.storySummaryMm ? `Story Context: ${params.storySummaryMm}\n` : ''}${
    params.characters?.length
      ? `Characters Context: ${JSON.stringify(params.characters.map((c) => ({ name: c.name, role: c.role })))}\n`
      : ''
  }Spoken Dialogue Utterances in Chronological Order:
${JSON.stringify(promptPayload, null, 2)}

Translate each utteranceIndex faithfully into natural spoken Myanmar dubbing dialogue.`;

  let rawJsonText = '';

  if (getGeminiConfigured()) {
    const schemaFormat = {
      type: 'text' as const,
      mime_type: 'application/json' as const,
      schema: {
        type: 'object',
        properties: {
          dialogues: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                utteranceIndex: { type: 'integer' },
                translationMm: { type: 'string' },
                emotion: { type: 'string' },
                uncertainSpeaker: { type: 'boolean' },
              },
              required: ['utteranceIndex', 'translationMm', 'emotion'],
            },
          },
        },
        required: ['dialogues'],
      },
    };

    try {
      const fastInteraction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: systemPrompt,
        input: prompt,
        response_format: schemaFormat,
        store: false,
      });
      rawJsonText = fastInteraction.output_text?.trim() || '';
    } catch {
      try {
        const fallbackInteraction = await createInteractionWithFreeTierFallback({
          system_instruction: systemPrompt,
          input: prompt,
          response_format: schemaFormat,
        });
        rawJsonText = fallbackInteraction.output_text?.trim() || '';
      } catch (err) {
        console.warn('Gemini dialogue translation failed; falling back to Groq:', err);
      }
    }
  }

  if (!rawJsonText) {
    const res = (await callGroqChat({
      systemPrompt,
      prompt,
      jsonMode: true,
      temperature: 0.25,
    })) as { choices?: Array<{ message?: { content?: string } }> };
    rawJsonText = res.choices?.[0]?.message?.content || '';
  }

  if (!rawJsonText) {
    throw new Error('Dialogue translation returned empty response.');
  }

  const parsed = extractJsonObject(rawJsonText);
  const rawList = Array.isArray(parsed.dialogues) ? parsed.dialogues : [];
  const byIdx = new Map<
    number,
    { translationMm: string; emotion: string; uncertainSpeaker?: boolean }
  >();

  for (const item of rawList) {
    const row = item as Record<string, unknown>;
    const idx = Number(row.utteranceIndex);
    if (!Number.isNaN(idx)) {
      byIdx.set(idx, {
        translationMm: sanitizeTranslatedDialogue(String(row.translationMm || '')),
        emotion: String(row.emotion || 'natural'),
        uncertainSpeaker: typeof row.uncertainSpeaker === 'boolean' ? row.uncertainSpeaker : undefined,
      });
    }
  }

  const dialogues: TranslatedDialogueItem[] = filtered.map((src, seqIdx) => {
    const tr = byIdx.get(src.utteranceIndex);
    return {
      id: `dlg_${seqIdx + 1}_${src.utteranceIndex}`,
      utteranceIndex: src.utteranceIndex,
      speakerId: src.speakerId,
      uncertainSpeaker: tr?.uncertainSpeaker ?? src.uncertainSpeaker,
      startSec: src.startSec,
      endSec: src.endSec,
      originalDialogue: src.originalDialogue,
      translationMm: tr?.translationMm || src.originalDialogue,
      emotion: tr?.emotion || 'natural',
    };
  });

  return { dialogues };
}
