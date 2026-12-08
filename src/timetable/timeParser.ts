import { minutesOf, pad } from './calendar';
import { normalizeWhitespace } from './normalization';

export type ParsedTimeRange = {
  start: string;
  end: string;
  /** Both meridiem markers were present in the text. */
  explicit: boolean;
  /** At least one AM/PM had to be derived from the timetable's shape. */
  inferredMeridiem: boolean;
  confidence: number;
  warning?: string;
};

export type ParsedClock = {
  time: string | null;
  meridiem: 'AM' | 'PM' | null;
  confidence: number;
};

const TIME_TOKEN = /(\d{1,2})\s*[:;.]+\s*(\d{2})\s*(A\.?\s*M\.?|P\.?\s*M\.?)?/gi;
const INLINE_RANGE = /\b\d{1,2}\s*[:;.]+\s*\d{2}(?:[ \t]*[AP]\.?[ \t]*M\.?)?[ \t]*(?:[-–—]|\bto\b)\s*\d{1,2}\s*[:;.]+\s*\d{2}(?:[ \t]*[AP]\.?[ \t]*M\.?)?/i;
const UNCLEAR_INLINE_RANGE = /\b(\d{1,2}\s*[:;.]+\s*\d{2})[ \t]+[a-z]{1,3}[ \t]*(?:[-–—]|\bto\b)\s*(\d{1,2}\s*[:;.]+\s*\d{2}[ \t]*[AP]\.?[ \t]*M\.?)/i;

function normalizeClockNotation(raw: string): string {
  return raw.replace(/\b([AP])\s*r\s*m\b/gi, '$1m')
    .replace(/\b(1[0-2]|[1-9])[ \t]*([0-5]\d)[ \t]*([AP]\.?)\s*M\.?\b/gi, '$1:$2 $3M');
}

export function parseDurationLabel(raw: string): number | null {
  const match = raw.trim().match(/^(\d{1,3})\s*(?:min(?:ute)?s?|mimns?)\.?$/i);
  return match ? Number(match[1]) : null;
}

function to24(hour: number, minute: number, meridiem: 'AM' | 'PM' | null): string | null {
  if (minute > 59 || hour > 24) return null;
  if (meridiem === null) {
    if (hour > 23) return null;
    return `${pad(hour)}:${pad(minute)}`;
  }
  if (hour < 1 || hour > 12) return null;
  return `${pad((hour % 12) + (meridiem === 'PM' ? 12 : 0))}:${pad(minute)}`;
}

/** One clock value with whatever meridiem the text carried. */
export function parseClock(raw: string): ParsedClock {
  const text = normalizeWhitespace(normalizeClockNotation(raw)).toUpperCase();
  const match = text.match(/(\d{1,2})\s*[:;.]\s*(\d{2})\s*(A\.?\s*M\.?|P\.?\s*M\.?)?/);
  if (!match) return { time: null, meridiem: null, confidence: 0 };
  const meridiem = match[3] ? (match[3].startsWith('P') ? 'PM' : 'AM') : null;
  const time = to24(Number(match[1]), Number(match[2]), meridiem);
  return { time, meridiem, confidence: time ? (meridiem ? 0.97 : 0.7) : 0 };
}

/**
 * Parses a timetable period label such as `9:30 AM -11:15 AM`, `11:45 AM - 1:15 PM`
 * or `14:00 - 15:30`.
 *
 * AM/PM is never invented silently: when the label omits it, the range is
 * resolved from the other endpoint or from school-hours context, and the result
 * is marked `inferredMeridiem` with reduced confidence so the review screen asks
 * the user to confirm.
 */
export function parseTimeRange(raw: string): ParsedTimeRange | null {
  const text = normalizeWhitespace(normalizeClockNotation(raw)).toUpperCase();
  if (!text) return null;
  const matches = [...text.matchAll(TIME_TOKEN)];
  if (matches.length === 0) return null;

  const tokens = matches.slice(0, 2).map(match => ({
    hour: Number(match[1]),
    minute: Number(match[2]),
    meridiem: match[3] ? ((match[3].startsWith('P') ? 'PM' : 'AM') as 'AM' | 'PM') : null,
    raw: match[0],
  }));

  if (tokens.length === 1) {
    const single = tokens[0];
    const meridiem = single.meridiem ?? (single.hour >= 8 && single.hour <= 11 ? 'AM' : single.hour >= 12 ? 'PM' : null);
    const time = to24(single.hour, single.minute, meridiem);
    if (!time) return null;
    return {
      start: time,
      end: time,
      explicit: !!single.meridiem,
      inferredMeridiem: !single.meridiem,
      confidence: single.meridiem ? 0.9 : 0.5,
      warning: single.meridiem ? undefined : 'Only one time was read; please confirm the period.',
    };
  }

  const [first, second] = tokens;
  let startMeridiem = first.meridiem;
  let endMeridiem = second.meridiem;
  let inferred = false;

  if (startMeridiem && !endMeridiem) {
    endMeridiem = (second.hour % 12) < (first.hour % 12) ? (startMeridiem === 'AM' ? 'PM' : 'AM') : startMeridiem;
    inferred = true;
  } else if (!startMeridiem && endMeridiem) {
    startMeridiem = (first.hour % 12) > (second.hour % 12) ? (endMeridiem === 'PM' ? 'AM' : 'PM') : endMeridiem;
    inferred = true;
  } else if (!startMeridiem && !endMeridiem) {
    if (first.hour >= 13 || second.hour >= 13) {
      // Already 24-hour clock.
    } else {
      const morning = first.hour >= 8 && first.hour <= 11;
      startMeridiem = morning ? 'AM' : 'PM';
      endMeridiem = second.hour > first.hour ? startMeridiem : 'PM';
      // Keep ascending morning ranges in the morning.
      inferred = true;
    }
  }

  const start = to24(first.hour, first.minute, startMeridiem);
  const end = to24(second.hour, second.minute, endMeridiem);
  if (!start || !end) return null;
  if (minutesOf(start) >= minutesOf(end)) {
    if (first.meridiem && second.meridiem) return null;
    // Endpoint ordering is broken: recover only when a plausible afternoon fix exists.
    const fixedEnd = to24(second.hour, second.minute, endMeridiem === 'AM' ? 'PM' : 'AM');
    if (fixedEnd && minutesOf(fixedEnd) > minutesOf(start)) {
      return {
        start,
        end: fixedEnd,
        explicit: false,
        inferredMeridiem: true,
        confidence: 0.55,
        warning: 'The end time looked earlier than the start time; please confirm the period.',
      };
    }
    return null;
  }
  const confidence = first.meridiem && second.meridiem ? 0.97 : inferred ? 0.78 : 0.9;
  return {
    start,
    end,
    explicit: !!(first.meridiem && second.meridiem),
    inferredMeridiem: inferred,
    confidence,
    warning: inferred ? 'AM/PM was inferred for this period; please confirm it.' : undefined,
  };
}

export function extractInlineTime(raw: string): { text: string; range: ParsedTimeRange | null } {
  const normalized = normalizeClockNotation(raw);
  const unclear = UNCLEAR_INLINE_RANGE.exec(normalized);
  const match = INLINE_RANGE.exec(normalized) ?? unclear;
  if (!match) return { text: raw, range: null };
  const uncertainMarker = match === unclear;
  const range = parseTimeRange(uncertainMarker ? `${match[1]} - ${match[2]}` : match[0]);
  if (!range || range.start >= range.end) return { text: raw, range: null };
  if (uncertainMarker) {
    range.confidence = 0.62;
    range.warning = 'Part of the time printed in this session was unclear. Check it against the image.';
  }
  const text = normalized.replace(match[0], '').split('\n')
    .filter(line => line.trim() && !/^[\s()[\]{}]+$/.test(line)).join('\n');
  return text.trim() ? { text, range } : { text: raw, range: null };
}

/** `false` when the label contains no clock at all. */
export function looksLikeTimeLabel(raw: string): boolean {
  return /\d{1,2}\s*[:;.]\s*\d{2}/.test(raw);
}

/** Split explicitly timed sessions; ambiguous groupings require manual review. */
export function splitInlineSessions(raw: string): string[] | null {
  const normalized = normalizeClockNotation(raw);
  const matches = [...normalized.matchAll(new RegExp(INLINE_RANGE.source, 'gi'))];
  if (matches.length < 2) return [raw];
  const before = normalized.slice(0, matches[0].index!).trim();
  const last = matches[matches.length - 1];
  const after = normalized.slice(last.index! + last[0].length).trim();
  if (Boolean(before) === Boolean(after)) return null;
  const result = matches.map((m, i) => before
    ? normalized.slice(i ? matches[i-1].index! + matches[i-1][0].length : 0, m.index! + m[0].length).trim()
    : normalized.slice(m.index!, i+1 < matches.length ? matches[i+1].index! : normalized.length).trim());
  return result.every(part => {
    const reading = extractInlineTime(part);
    return reading.range && /[a-z]/i.test(reading.text) && reading.text !== part;
  }) ? result : null;
}
