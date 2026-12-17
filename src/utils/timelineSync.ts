import type { RecapSegment, SubtitleCue } from '../types.ts';

export function recalculateTimeline(segments: RecapSegment[]): RecapSegment[] {
  let cursor = 0;
  return segments.map((seg, idx) => {
    if (!seg.keep) {
      return {
        ...seg,
        index: idx + 1,
        timelineStart: undefined,
        timelineEnd: undefined,
      };
    }
    const clipDur = Math.max(0.5, seg.sourceEnd - seg.sourceStart);
    const audioDur =
      seg.measuredAudioDurationSec && seg.measuredAudioDurationSec > 0
        ? seg.measuredAudioDurationSec
        : 0;

    const slotDur =
      audioDur > 0
        ? Math.max(audioDur + 0.25, Math.min(clipDur, audioDur + 0.8))
        : clipDur;

    const start = Number(cursor.toFixed(3));
    const end = Number((cursor + slotDur).toFixed(3));
    cursor = end;

    return {
      ...seg,
      index: idx + 1,
      timelineStart: start,
      timelineEnd: end,
    };
  });
}

function segmentMyanmarUnits(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    try {
      const wordSeg = new Intl.Segmenter('my', { granularity: 'word' });
      const units = Array.from(wordSeg.segment(text), (s) => s.segment).filter(Boolean);
      if (units.length > 0) return units;
    } catch {
      // Fallback to grapheme segmenter
    }
    try {
      const graphSeg = new Intl.Segmenter('my', { granularity: 'grapheme' });
      return Array.from(graphSeg.segment(text), (s) => s.segment).filter(Boolean);
    } catch {
      // Fallback below
    }
  }
  return Array.from(text);
}

function splitMyanmarPhrases(text: string): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  // Split cleanly on Myanmar sentence/clause delimiters while preserving delimiters
  const rawParts = cleaned
    .split(/(?<=[။၊!?\n])/)
    .map((p) => p.trim())
    .filter(Boolean);

  const MAX_LINE_CHARS = 32; // Ideal width for 9:16 (720x1280) vertical readability
  const chunks: string[] = [];

  for (const part of rawParts) {
    const units = segmentMyanmarUnits(part);
    if (part.length <= MAX_LINE_CHARS) {
      chunks.push(part);
      continue;
    }

    let current = '';
    for (const unit of units) {
      if ((current + unit).length > MAX_LINE_CHARS && current.trim().length > 0) {
        chunks.push(current.trim());
        current = unit.trimStart();
      } else {
        current += unit;
      }
    }
    if (current.trim()) {
      chunks.push(current.trim());
    }
  }
  return chunks.filter(Boolean);
}

export function generateSubtitlesFromSegments(segments: RecapSegment[]): SubtitleCue[] {
  const synced = recalculateTimeline(segments);
  const cues: SubtitleCue[] = [];
  let cueIndex = 1;

  for (const seg of synced) {
    if (!seg.keep || seg.timelineStart === undefined || seg.timelineEnd === undefined) {
      continue;
    }
    const text = seg.narrationMm.trim();
    if (!text) continue;

    // Anchor subtitles strictly to measured audio duration (never extending beyond real speech end)
    const activeSpeechDuration =
      seg.measuredAudioDurationSec && seg.measuredAudioDurationSec > 0
        ? seg.measuredAudioDurationSec
        : Math.max(0.5, seg.timelineEnd - seg.timelineStart);

    const phrases = splitMyanmarPhrases(text);
    const totalChars = phrases.reduce((acc, p) => acc + p.length, 0) || 1;
    let tCursor = seg.timelineStart;

    phrases.forEach((phrase, idx) => {
      const share = phrase.length / totalChars;
      const isLast = idx === phrases.length - 1;
      const segEndCap = seg.timelineStart! + activeSpeechDuration;
      const dur = isLast
        ? Math.max(0.3, segEndCap - tCursor)
        : Math.max(0.35, activeSpeechDuration * share);

      const startTime = Number(tCursor.toFixed(3));
      const endTime = Number(
        Math.min(segEndCap, Math.max(startTime + 0.3, tCursor + dur)).toFixed(3)
      );
      tCursor = endTime;

      cues.push({
        id: `sub_${seg.id}_${idx + 1}`,
        segmentId: seg.id,
        index: cueIndex++,
        startTime,
        endTime,
        textMm: phrase,
      });
    });
  }

  return cues;
}

export interface SubtitleTimingValidation {
  valid: boolean;
  overlapCount: number;
  invalidRangeCount: number;
  emptyTextCount: number;
  warnings: string[];
}

export function validateSubtitleCues(
  cues: SubtitleCue[],
  totalTimelineDurationSec?: number
): SubtitleTimingValidation {
  const sorted = [...cues].sort((a, b) => a.startTime - b.startTime);
  let overlapCount = 0;
  let invalidRangeCount = 0;
  let emptyTextCount = 0;
  const warnings: string[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    if (!c.textMm || !c.textMm.trim()) {
      emptyTextCount++;
    }
    if (c.endTime <= c.startTime || c.startTime < 0) {
      invalidRangeCount++;
    }
    if (i > 0 && c.startTime < sorted[i - 1].endTime - 0.02) {
      overlapCount++;
    }
    if (
      totalTimelineDurationSec &&
      totalTimelineDurationSec > 0 &&
      c.endTime > totalTimelineDurationSec + 0.5
    ) {
      warnings.push(
        `စာတန်း #${c.index} ၏ End Time (${c.endTime.toFixed(2)}s) သည် Voiceover စုစုပေါင်းအချိန် (${totalTimelineDurationSec.toFixed(2)}s) ထက် ကျော်လွန်နေပါသည်။`
      );
    }
  }

  if (overlapCount > 0) {
    warnings.unshift(`စာတန်း ${overlapCount} ခု အချိန်ချင်း ထပ်နေပါသည် (Overlap ရှင်းလင်းရန် နှိပ်ပါ)။`);
  }
  if (invalidRangeCount > 0) {
    warnings.unshift(`စာတန်း ${invalidRangeCount} ခု၏ Start/End Time မှားယွင်းနေပါသည်။`);
  }
  if (emptyTextCount > 0) {
    warnings.push(`စာသားမပါသော Subtitle Cue ${emptyTextCount} ခု ရှိနေပါသည်။`);
  }

  return {
    valid: overlapCount === 0 && invalidRangeCount === 0 && warnings.length === 0,
    overlapCount,
    invalidRangeCount,
    emptyTextCount,
    warnings,
  };
}

export function fixSubtitleCueOverlaps(cues: SubtitleCue[]): SubtitleCue[] {
  const sorted = [...cues]
    .sort((a, b) => a.startTime - b.startTime || a.index - b.index)
    .map((c) => ({ ...c }));

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    cur.startTime = Number(Math.max(0, cur.startTime).toFixed(3));
    if (i > 0 && cur.startTime < sorted[i - 1].endTime) {
      cur.startTime = sorted[i - 1].endTime;
    }
    if (cur.endTime <= cur.startTime + 0.25) {
      cur.endTime = Number((cur.startTime + 0.35).toFixed(3));
    }
    cur.index = i + 1;
  }
  return sorted;
}

export function formatTime(seconds: number, showTenths = false): string {
  const safe = Math.max(0, seconds || 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return showTenths ? `${base}.${tenths}` : base;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}
