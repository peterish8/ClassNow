import { minutesOf, shift, validDate, weekdayIndex } from '../timetable/calendar';
import { parseWeekNumber } from '../timetable/normalization';
import { classifyText } from '../timetable/semanticParser';
import type { Event, Kind, Week } from '../timetable/types';
import { validateWeek } from '../timetable/validation';

/** What the cloud worker returns in `result` (see cloud-worker/src/normalize.ts). */
export type CloudEvent = {
  day: string;
  date: string | null;
  start: string;
  end: string;
  subject: string;
  faculty: string | null;
  room: string | null;
  kind: string;
};

export type CloudResult = { weekTitle: string | null; weekStart: string | null; events: CloudEvent[] };

export type CloudResponse = { provider: string; model: string; result: CloudResult };

export type CloudDraft = { week: Week; warnings: string[]; provider: string; model: string };

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** Never trust the network: this accepts only the documented shape and returns null otherwise. */
export function parseCloudResponse(value: unknown): CloudResponse | null {
  if (!value || typeof value !== 'object') return null;
  const body = value as { provider?: unknown; model?: unknown; result?: unknown };
  const result = body.result as Partial<CloudResult> | undefined;
  if (typeof body.provider !== 'string' || !result || typeof result !== 'object' || !Array.isArray(result.events)) return null;
  const events: CloudEvent[] = [];
  for (const raw of result.events as unknown[]) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.day !== 'string' || typeof item.start !== 'string' || typeof item.end !== 'string' || typeof item.subject !== 'string') continue;
    events.push({
      day: item.day,
      date: typeof item.date === 'string' ? item.date : null,
      start: item.start,
      end: item.end,
      subject: item.subject,
      faculty: typeof item.faculty === 'string' ? item.faculty : null,
      room: typeof item.room === 'string' ? item.room : null,
      kind: typeof item.kind === 'string' ? item.kind : 'class',
    });
  }
  return {
    provider: body.provider,
    model: typeof body.model === 'string' ? body.model : '',
    result: {
      weekTitle: typeof result.weekTitle === 'string' ? result.weekTitle : null,
      weekStart: typeof result.weekStart === 'string' ? result.weekStart : null,
      events,
    },
  };
}

const PROVIDER_NAMES: Record<string, string> = { gemini: 'Gemini', openrouter: 'OpenRouter', groq: 'Groq' };

function kindOf(event: CloudEvent): Kind {
  switch (event.kind.toLowerCase()) {
    case 'lunch': return 'LUNCH';
    case 'break': return 'BREAK';
    case 'status': {
      const kind = classifyText(event.subject);
      return kind === 'CLASS' ? 'OTHER' : kind;
    }
    default: {
      // A "class" the model labelled plainly can still be a viva, exam or interview.
      const kind = classifyText(event.subject);
      return kind === 'LUNCH' || kind === 'BREAK' || kind === 'OFF' || kind === 'REVISION' ? kind : kind === 'OTHER' ? 'CLASS' : kind;
    }
  }
}

/**
 * Maps a cloud reading into the same `Week` draft the review screen uses, re-checking
 * dates and times locally. A week/date/time the model got wrong is corrected or flagged,
 * never silently accepted, and the existing `validateWeek` rules are applied to the result.
 */
export function cloudToDraft(response: CloudResponse, fallbackMonday: string): CloudDraft {
  const { result } = response;
  const warnings: string[] = [];
  const provider = PROVIDER_NAMES[response.provider] ?? response.provider;

  // The Monday of the week: the printed week start, else the first printed event date, else the app's guess.
  let startDate = fallbackMonday;
  const printed = result.weekStart && validDate(result.weekStart) ? result.weekStart
    : result.events.map(event => event.date).find((date): date is string => !!date && validDate(date));
  if (printed) {
    startDate = shift(printed, -weekdayIndex(printed));
  } else {
    warnings.push('No calendar date was read, so the week starts on the Monday you were shown. Check the date.');
  }

  const weekNumber = parseWeekNumber(result.weekTitle);
  if (weekNumber === null) warnings.push('The week number was not read. Set it before saving.');

  const events: Event[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  result.events.forEach((raw, index) => {
    const dayIndex = DAYS.indexOf(raw.day.trim().toLowerCase());
    const subject = raw.subject.replace(/\s+/g, ' ').trim();
    const start = raw.start.trim();
    const end = raw.end.trim();
    if (dayIndex < 0 || !subject || !TIME.test(start) || !TIME.test(end) || minutesOf(start) >= minutesOf(end)) {
      dropped++;
      return;
    }
    // The weekday name decides the date; a printed date that disagrees is replaced and flagged.
    const date = shift(startDate, dayIndex);
    if (raw.date && validDate(raw.date) && raw.date !== date) {
      warnings.push(`${subject}: the printed date ${raw.date} did not match ${raw.day}; ${date} was used.`);
    }
    const type = kindOf(raw);
    const id = `cloud-${date}-${start.replace(':', '')}-${index}`;
    const key = `${date}|${start}|${subject.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    const event: Event = {
      id,
      date,
      subject,
      faculty: (raw.faculty ?? '').trim(),
      start,
      end,
      type,
    };
    if (raw.room?.trim()) event.room = raw.room.trim();
    events.push(event);
  });
  if (dropped) warnings.push(`${dropped} entr${dropped === 1 ? 'y' : 'ies'} from the cloud reading had an unreadable day or time and ${dropped === 1 ? 'was' : 'were'} left out.`);
  events.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));

  const week: Week = { week: weekNumber ?? 1, startDate, events };
  for (const problem of validateWeek(week)) if (!warnings.includes(problem)) warnings.push(problem);
  warnings.unshift(`Read by cloud (${provider}). Check each day before saving.`);
  return { week, warnings, provider, model: response.model };
}
