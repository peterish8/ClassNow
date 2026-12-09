import { shift, validDate, weekdayIndex } from './calendar';
import { parseDate, weekdayFromText } from './dateParser';
import type { CorrectionDictionary } from './dictionary';
import { classifyText, cleanSubject } from './semanticParser';
import { parseClock } from './timeParser';
import {
  KINDS,
  type Event,
  type Kind,
  type ParsedDocument,
  type ReviewItem,
  type UnresolvedRegion,
  type Week,
} from './types';
import { isAllDayStatus } from './validation';

type NanoRaw = {
  week?: unknown;
  startDate?: unknown;
  events?: unknown[];
};

function extractJson(raw: string): NanoRaw {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw Error('Gemini Nano did not return a JSON timetable.');
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('Gemini Nano returned an invalid timetable object.');
  }
  return parsed as NanoRaw;
}

function resolveDate(raw: unknown, startDate: string): { date: string | null; inferred: boolean } {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { date: null, inferred: false };
  if (validDate(text)) return { date: text, inferred: false };
  const parsed = parseDate(text);
  if (parsed?.date && validDate(parsed.date)) return { date: parsed.date, inferred: !parsed.consistent };
  const weekday = weekdayFromText(text);
  if (weekday !== null) return { date: shift(startDate, weekday), inferred: true };
  return { date: null, inferred: false };
}

function resolveTime(raw: unknown): string | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return null;
  if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) return text;
  return parseClock(text).time;
}

/**
 * Maps raw JSON text returned by Gemini Nano into a standard `ParsedDocument`
 * so the existing Review UI, dictionary suggestions, and `validateWeek` apply unchanged.
 */
export function parseNanoDocument(
  raw: string,
  fallbackMonday: string,
  dictionary?: CorrectionDictionary,
): ParsedDocument {
  const data = extractJson(raw);
  const warnings = ['Extracted using Gemini Nano. Review each day against the image before saving.'];

  const rawWeek = Number(data.week);
  const weekNumber = Number.isInteger(rawWeek) && rawWeek >= 1 && rawWeek <= 999 ? rawWeek : 1;
  if (weekNumber !== rawWeek) warnings.push('The week number was not recognised. Set it before saving.');

  let startDate = fallbackMonday;
  const candidateStart = typeof data.startDate === 'string' ? parseDate(data.startDate)?.date ?? data.startDate.trim() : '';
  if (validDate(candidateStart)) {
    startDate = weekdayIndex(candidateStart) === 0 ? candidateStart : shift(candidateStart, -weekdayIndex(candidateStart));
  } else {
    warnings.push('No week start date was returned. Check Monday’s date before saving.');
  }

  const events: Event[] = [];
  const review: ReviewItem[] = [];
  const unresolved: UnresolvedRegion[] = [];
  const rawEvents = Array.isArray(data.events) ? data.events : [];

  rawEvents.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const entry = item as Record<string, unknown>;
    const subject = cleanSubject(String(entry.subject ?? ''));
    if (!subject) return;

    const rawType = typeof entry.type === 'string' ? entry.type.trim().toUpperCase() : '';
    const type: Kind = (KINDS as string[]).includes(rawType) ? (rawType as Kind) : classifyText(subject);
    const faculty = typeof entry.faculty === 'string' ? entry.faculty.trim() : '';
    const { date, inferred } = resolveDate(entry.date, startDate);

    let start = resolveTime(entry.start);
    let end = resolveTime(entry.end);
    if (isAllDayStatus({ id: '', date: startDate, subject, faculty, start: '00:00', end: '23:59', type })) {
      start = start ?? '00:00';
      end = end ?? '23:59';
    }

    if (!date || date < startDate || date > shift(startDate, 6) || !start || !end || start >= end) {
      unresolved.push({
        regionId: `nano-unresolved-${index}`,
        cellId: `nano-${index}`,
        text: `${subject}${faculty ? ` (${faculty})` : ''}`,
        reason: !date ? 'Date could not be matched to this week.' : 'Time range was missing or invalid.',
        quad: [],
      });
      return;
    }

    const subjectSuggestion = type === 'CLASS' ? dictionary?.suggest(subject, 'subject') : null;
    const facultySuggestion = faculty ? dictionary?.suggest(faculty, 'faculty') : null;
    const suggestions: ReviewItem['suggestions'] = {};
    if (subjectSuggestion) suggestions.subject = subjectSuggestion.value;
    if (facultySuggestion) suggestions.faculty = facultySuggestion.value;

    const itemWarnings: string[] = [];
    if (inferred) itemWarnings.push('Date was inferred from weekday name.');
    if (suggestions.subject) itemWarnings.push(`Did you mean "${suggestions.subject}"?`);
    if (suggestions.faculty) itemWarnings.push(`Did you mean "${suggestions.faculty}"?`);
    const requiresReview = inferred || Boolean(suggestions.subject || suggestions.faculty);

    const id = `nano-${index}-${date}-${start}`;
    events.push({ id, date, subject, faculty, start, end, type });
    review.push({
      eventId: id,
      cellId: `nano-${index}`,
      date,
      subject,
      faculty,
      type,
      start,
      end,
      confidence: {
        text: 0.78,
        geometry: 1,
        day: inferred ? 0.65 : 0.85,
        time: 0.85,
        faculty: faculty ? 0.78 : null,
        requiresReview,
      },
      requiresReview,
      warnings: itemWarnings,
      quad: [],
      suggestions,
    });
  });

  if (unresolved.length) warnings.push(`${unresolved.length} entr${unresolved.length === 1 ? 'y' : 'ies'} could not be placed automatically.`);
  const week: Week = { week: weekNumber, startDate, events };
  return {
    week,
    warnings,
    review,
    unresolved,
    status: events.length ? 'NEEDS_CORRECTION' : 'UNREADABLE_IMAGE',
    engine: 'gemini-nano',
    source: { width: 0, height: 0, exifRotation: 1, perspectiveCorrected: false, deskewDegrees: 0 },
    quality: { score: 1, sharpness: 1, contrast: 1, resolution: 1, warnings: [] },
    timings: { decodeMs: 0, ocrMs: 0, layoutMs: 0, rescanMs: 0, totalMs: 0, coldStartMs: 0 },
    anchors: { startDate, weekNumber, days: [], times: [] },
  };
}
