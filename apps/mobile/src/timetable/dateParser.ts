import { dateKey, pad, validDate, weekdayIndex } from './calendar';
import { normalizeWhitespace } from './normalization';

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

export type ParsedDate = {
  date: string;
  /** Weekday named in the text, 0 = Monday. */
  weekday: number | null;
  /** True when the date and the weekday name agree. */
  consistent: boolean;
  confidence: number;
  /** Day/month order had to be chosen from context (numeric labels only). */
  ambiguousOrder: boolean;
  warning?: string;
};

// Abbreviations beyond the first three letters: "Tues", "Thur", "Thurs", "Weds".
const WEEKDAY_ABBREVIATIONS = ['mon', 'tue|tues', 'wed|weds', 'thu|thur|thurs', 'fri', 'sat', 'sun'];

export function weekdayFromText(raw: string): number | null {
  const value = raw.toLowerCase();
  for (let i = 0; i < WEEKDAYS.length; i++) {
    if (new RegExp(`\\b${WEEKDAYS[i]}`, 'i').test(value)) return i;
  }
  for (let i = 0; i < WEEKDAYS.length; i++) {
    if (new RegExp(`\\b(?:${WEEKDAY_ABBREVIATIONS[i]})\\b`, 'i').test(value)) return i;
  }
  return null;
}

function monthFromText(raw: string): number {
  const value = raw.toLowerCase().replace(/\./g, '');
  for (let i = 0; i < MONTHS.length; i++) {
    if (value === MONTHS[i] || value === MONTHS[i].slice(0, 3)) return i;
  }
  return -1;
}

function build(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const value = `${year}-${pad(month)}-${pad(day)}`;
  return validDate(value) ? value : null;
}

/**
 * Parses the date forms a timetable header can contain.
 *
 * Numeric labels are genuinely ambiguous (07/12 is 7 December here, 12 July in
 * US convention). The parser resolves it only when the weekday name or calendar
 * validity decides, and otherwise reports the choice with a warning rather than
 * pretending to be certain.
 */
export function parseDate(
  raw: string,
  numericOrder?: 'day-first' | 'month-first',
  /** Year assumed for labels that print no year ("December 7"). Defaults to the current year. */
  defaultYear?: number,
): ParsedDate | null {
  const text = normalizeWhitespace(raw)
    .replace(/\b([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+)(\d{2})\b(?![:.]\d)/g, (_, prefix, year) => prefix + '20' + year)
    .replace(/\b(\d{1,2}\s+[A-Za-z]{3,9}\.?,?\s+)(\d{2})\b(?![:.]\d)/g, (_, prefix, year) => prefix + '20' + year)
    .replace(/\b(\d{1,2}[-/.]\d{1,2}[-/.])(\d{2})\b(?![-/.]\d)/g, (_, prefix, year) => prefix + '20' + year);
  if (!text) return null;
  const weekday = weekdayFromText(text);
  const suffixConfidence = (base: number) => Math.max(0.35, Math.min(0.98, base));

  let textual: RegExpMatchArray | null = null;
  for (const candidate of text.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})\b/g)) {
    if (monthFromText(candidate[1]) >= 0) { textual = candidate; break; }
  }
  if (textual) {
    const month = monthFromText(textual[1]);
    if (month >= 0) {
      const date = build(Number(textual[3]), month + 1, Number(textual[2]));
      if (date) {
        const consistent = weekday === null ? true : weekdayIndex(date) === weekday;
        return {
          date,
          weekday,
          consistent,
          confidence: suffixConfidence(consistent ? 0.96 : 0.7),
          ambiguousOrder: false,
          warning: consistent ? undefined : 'The weekday and the calendar date disagree.',
        };
      }
    }
  }

  let dayMonthYear: RegExpMatchArray | null = null;
  for (const candidate of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?\s*,?\s*(\d{4})\b/g)) {
    if (monthFromText(candidate[2]) >= 0) { dayMonthYear = candidate; break; }
  }
  if (dayMonthYear) {
    const month = monthFromText(dayMonthYear[2]);
    if (month >= 0) {
      const date = build(Number(dayMonthYear[3]), month + 1, Number(dayMonthYear[1]));
      if (date) {
        const consistent = weekday === null ? true : weekdayIndex(date) === weekday;
        return { date, weekday, consistent, confidence: suffixConfidence(consistent ? 0.95 : 0.7), ambiguousOrder: false };
      }
    }
  }

  // No year printed ("December 7", "7 Dec"): assume the supplied/current year and say so.
  const yearless = findYearlessDate(text);
  if (yearless) {
    const date = build(defaultYear ?? new Date().getFullYear(), yearless.month + 1, yearless.day);
    if (date) {
      const consistent = weekday === null ? true : weekdayIndex(date) === weekday;
      return {
        date,
        weekday,
        consistent,
        confidence: suffixConfidence(consistent ? 0.8 : 0.5),
        ambiguousOrder: false,
        warning: consistent ? 'No year was printed; the current year was assumed.' : 'The weekday and the calendar date disagree.',
      };
    }
  }

  const iso = text.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (iso) {
    const date = build(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (date) {
      const consistent = weekday === null ? true : weekdayIndex(date) === weekday;
      return { date, weekday, consistent, confidence: suffixConfidence(consistent ? 0.94 : 0.68), ambiguousOrder: false };
    }
  }

  const numeric = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/);
  if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    const year = Number(numeric[3]);
    const dayFirst = build(year, second, first);
    const monthFirst = build(year, first, second);
    const candidates: ParsedDate[] = [];
    if (dayFirst) {
      candidates.push({
        date: dayFirst,
        weekday,
        consistent: weekday === null ? true : weekdayIndex(dayFirst) === weekday,
        confidence: weekday !== null && weekdayIndex(dayFirst) === weekday ? 0.92 : 0.78,
        ambiguousOrder: true,
      });
    }
    if (monthFirst && monthFirst !== dayFirst) {
      candidates.push({
        date: monthFirst,
        weekday,
        consistent: weekday === null ? true : weekdayIndex(monthFirst) === weekday,
        confidence: weekday !== null && weekdayIndex(monthFirst) === weekday ? 0.92 : 0.72,
        ambiguousOrder: true,
      });
    }
    if (candidates.length === 1) return candidates[0];
    if (candidates.length === 2) {
      const consistent = candidates.find(candidate => candidate.weekday !== null && weekdayIndex(candidate.date) === candidate.weekday);
      if (consistent) return consistent;
      if (numericOrder && weekday === null) {
        const selected = candidates[numericOrder === 'month-first' ? 1 : 0];
        return { ...selected, confidence: 0.87, ambiguousOrder: false };
      }
      const [preferred] = candidates;
      return {
        ...preferred,
        ambiguousOrder: true,
        warning: 'This numeric date could be read day-first or month-first; please confirm it.',
      };
    }
  }

  if (weekday !== null && !/\d/.test(text)) {
    return { date: '', weekday, consistent: false, confidence: 0.3, ambiguousOrder: false, warning: 'Only the weekday was read.' };
  }
  return null;
}

function findYearlessDate(text: string): { month: number; day: number } | null {
  for (const match of text.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?![:.]?\d)/g)) {
    const month = monthFromText(match[1]);
    if (month >= 0) return { month, day: Number(match[2]) };
  }
  for (const match of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\b/g)) {
    const month = monthFromText(match[2]);
    if (month >= 0) return { month, day: Number(match[1]) };
  }
  return null;
}

export function isoFromParts(year: number, month: number, day: number): string | null {
  return build(year, month, day);
}

export const dateKeyOf = dateKey;
