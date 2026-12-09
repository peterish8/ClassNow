import { dateFrom, minutesOf, shift, validDate, weekdayIndex } from './calendar';
import { KINDS, type Event, type ImportStatus, type ParsedDocument, type Week } from './types';
import { looksLikeFaculty, parseWeekNumber } from './normalization';

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const STATUS_ORDER: ImportStatus[] = ['READY_FOR_REVIEW', 'NEEDS_CORRECTION', 'UNSUPPORTED_LAYOUT', 'UNREADABLE_IMAGE'];

export const isAllDayStatus = (event: Event): boolean => event.type === 'OFF' || event.type === 'REVISION';

function worst(a: ImportStatus, b: ImportStatus): ImportStatus {
  return STATUS_ORDER.indexOf(a) >= STATUS_ORDER.indexOf(b) ? a : b;
}

/**
 * Structural validation of a week draft.
 *
 * These checks are what stand between a recognition result and the saved
 * schedule: calendar sanity, time ordering, overlaps, duplicates and entries
 * that are not really classes.
 */
export function validateWeek(week: Week): string[] {
  const errors: string[] = [];
  if (!validDate(week.startDate) || dateFrom(week.startDate).getDay() !== 1) {
    errors.push('Week start must be a valid Monday (YYYY-MM-DD).');
  }
  if (!Number.isInteger(week.week) || week.week < 1 || week.week > 999) {
    errors.push('Enter a valid week number.');
  }
  if (!week.events.length) errors.push('Add at least one entry (or an OFF day).');

  const seen = new Set<string>();
  for (const event of week.events) {
    const label = event.subject?.trim() || 'Entry';
    if (seen.has(event.id)) errors.push('Duplicate entry ID.');
    seen.add(event.id);
    if (!event.subject?.trim()) errors.push('A subject is empty.');
    if (!validDate(event.date) || event.date < week.startDate || (validDate(week.startDate) && event.date > shift(week.startDate, 6))) {
      errors.push(`${label} is outside this week.`);
    }
    if (!TIME.test(event.start) || !TIME.test(event.end) || event.start >= event.end) {
      errors.push(`${label}: invalid start/end time.`);
    } else if (minutesOf(event.end) - minutesOf(event.start) < 5 && !isAllDayStatus(event)) {
      errors.push(`${label}: the class is shorter than five minutes.`);
    }
    if (!KINDS.includes(event.type)) errors.push(`${label}: invalid event type.`);
    if (event.type === 'CLASS' && looksLikeFaculty(event.subject) && !event.subtitle) {
      errors.push(`${label} looks like a faculty name, not a subject.`);
    }
    if (event.type === 'CLASS' && /^week\s*[-:]?\s*\d+$/i.test(event.subject.trim())) {
      errors.push('The week heading was imported as a class.');
    }
    if (event.faculty && !/[a-z]/i.test(event.faculty)) errors.push(`${label}: the faculty name is not readable text.`);
  }

  if (validDate(week.startDate)) {
    for (let i = 0; i < 7; i++) {
      const day = week.events
        .filter(event => event.date === shift(week.startDate, i) && !isAllDayStatus(event))
        .sort((a, b) => a.start.localeCompare(b.start));
      for (let j = 1; j < day.length; j++) {
        if (day[j - 1].end > day[j].start) errors.push(`Overlapping entries: ${day[j - 1].subject} / ${day[j].subject}.`);
      }
      const key = new Set<string>();
      for (const event of day) {
        const signature = `${event.start}|${event.subject.toLowerCase()}`;
        if (key.has(signature)) errors.push(`Duplicate entry: ${event.subject} at ${event.start}.`);
        key.add(signature);
      }
    }
  }
  return [...new Set(errors)];
}

export type ImportEvaluation = { status: ImportStatus; errors: string[]; warnings: string[] };

/**
 * Final gate before the review screen is offered a save.
 *
 * `NEEDS_CORRECTION` does not mean "failed": it means the draft contains fields
 * the user must confirm. `UNREADABLE_IMAGE` and `UNSUPPORTED_LAYOUT` never
 * produce a savable draft, and the existing timetable is left untouched.
 */
export function evaluateImport(parsed: ParsedDocument): ImportEvaluation {
  const errors = validateWeek(parsed.week);
  const warnings = [...parsed.warnings];

  if (parsed.status === 'UNREADABLE_IMAGE' || parsed.status === 'UNSUPPORTED_LAYOUT') {
    return { status: parsed.status, errors, warnings };
  }
  if (!parsed.week.events.length) {
    errors.push('No class could be extracted from this image.');
  }
  if (parsed.unresolved.length) {
    errors.push(`${parsed.unresolved.length} detected region(s) need manual entry.`);
  }
  const uncertain = parsed.review.filter(item => item.requiresReview);
  if (uncertain.length) {
    warnings.push(`${uncertain.length} entr${uncertain.length === 1 ? 'y needs' : 'ies need'} confirmation.`);
  }

  let status: ImportStatus = parsed.status;
  if (errors.length || uncertain.length || parsed.unresolved.length) status = worst(status, 'NEEDS_CORRECTION');
  return { status, errors, warnings };
}

/** Week number parsed from a title, for the review header. */
export function weekNumberFromTitle(title: string | null | undefined): number | null {
  return parseWeekNumber(title);
}

export function weekdayOf(date: string): string {
  return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][weekdayIndex(date)];
}
