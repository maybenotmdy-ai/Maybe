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

function splitMyanmarPhrases(text: string): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  // Split cleanly on Myanmar sentence/clause delimiters while preserving delimiters
  const rawParts = cleaned
    .split(/(?<=[။၊\n])/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const part of rawParts) {
    if (part.length <= 58) {
      chunks.push(part);
    } else {
      // Break long phrase by spaces or roughly equal Unicode grapheme slices
      const words = part.split(/\s+/).filter(Boolean);
      if (words.length > 1) {
        let current = '';
        for (const w of words) {
          if ((current + ' ' + w).trim().length > 52 && current) {
            chunks.push(current.trim());
            current = w;
          } else {
            current = (current + ' ' + w).trim();
          }
        }
        if (current) chunks.push(current.trim());
      } else {
        const segmenter =
          typeof Intl !== 'undefined' && 'Segmenter' in Intl
            ? new Intl.Segmenter('my', { granularity: 'grapheme' })
            : null;
        const graphemes = segmenter
          ? Array.from(segmenter.segment(part), (s) => s.segment)
          : Array.from(part);
        const mid = Math.ceil(graphemes.length / 2);
        chunks.push(graphemes.slice(0, mid).join(''));
        chunks.push(graphemes.slice(mid).join(''));
      }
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
      const dur =
        idx === phrases.length - 1
          ? Math.max(0.35, seg.timelineStart! + activeSpeechDuration - tCursor)
          : Math.max(0.4, activeSpeechDuration * share);

      const startTime = Number(tCursor.toFixed(3));
      const endTime = Number(Math.min(seg.timelineStart! + activeSpeechDuration, tCursor + dur).toFixed(3));
      tCursor = endTime;

      cues.push({
        id: `sub_${seg.id}_${idx + 1}`,
        segmentId: seg.id,
        index: cueIndex++,
        startTime,
        endTime: Math.max(startTime + 0.3, endTime),
        textMm: phrase,
      });
    });
  }

  return cues;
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
