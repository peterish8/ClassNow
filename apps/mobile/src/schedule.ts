/**
 * App-facing schedule model.
 *
 * Recognition lives in `src/timetable` (date/time parsing, semantics, validation);
 * this module keeps the persisted `Week` shape, the clock helpers the UI needs
 * and the presentation helpers. The storage JSON written by earlier versions
 * (`{ week, startDate, events[] }`) is unchanged.
 */
export type {
  Kind,
  Event,
  Week,
  ImportStatus,
  ParsedDocument,
  ReviewItem,
  UnresolvedRegion,
  ScanDocument,
  ScanCell,
  ScanDay,
  ScanTime,
  ScanRegion,
  FieldConfidence,
  Quad,
} from './timetable/types';

export { KINDS } from './timetable/types';

export {
  pad,
  dateKey,
  dateFrom,
  validDate,
  shift,
  monday,
  stamp,
  formatTime,
  weekdayIndex,
} from './timetable/calendar';

import type { Event, Week } from './timetable/types';
import { pad, shift, stamp, validDate } from './timetable/calendar';

export { classifyText as classify } from './timetable/semanticParser';
export { parseDocument } from './timetable/parser';
export { parseNanoDocument } from './timetable/nano';
export { validateWeek as validate, evaluateImport, isAllDayStatus } from './timetable/validation';
export { CorrectionDictionary } from './timetable/dictionary';

/** Only these event types are worth a class notification. */
export function isClass(e: Event): boolean {
  return e.type === 'CLASS' || e.type === 'VIVA' || e.type === 'INTERVIEW' || e.type === 'EXAM';
}

export function forDay(w: Week | null, date: string): Event[] {
  return (w?.events ?? []).filter(e => e.date === date).sort((a, b) => a.start.localeCompare(b.start));
}

export function stateAt(events: Event[], now: number) {
  const active = events.find(e => stamp(e.date, e.start) <= now && now < stamp(e.date, e.end));
  const next = events.find(e => isClass(e) && stamp(e.date, e.start) > now);
  const done = events.filter(e => isClass(e) && stamp(e.date, e.end) <= now);
  return { active, next, done };
}

export function clock(ms: number): string {
  const date = new Date(ms);
  const hours = date.getHours();
  const minutes = date.getMinutes();
  return `${hours % 12 || 12}:${pad(minutes)} ${hours >= 12 ? 'PM' : 'AM'}`;
}

/** "14:05" -> "2:05 PM". Returns the input unchanged if it is not HH:MM. */
export function to12(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return hhmm;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** "2:05 pm", "2:05PM", "2 pm" or "14:05" -> "14:05"; null when it is not a time. */
export function from12(text: string): string | null {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?\s*m?\.?\s*$/i.exec(text);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? '0');
  if (min > 59) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
  } else if (h > 23 || m[2] === undefined) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function remaining(ms: number): string {
  const n = Math.max(0, Math.ceil(ms / 60000));
  return n >= 60 ? `${Math.floor(n / 60)}h ${n % 60}m` : `${n}m`;
}

export function colorFor(e: Event): string {
  if (e.type === 'BREAK' || e.type === 'LUNCH' || e.type === 'OFF' || e.type === 'REVISION') return '#858C99';
  if (e.type === 'VIVA') return '#E5A0B4';
  if (e.type === 'INTERVIEW') return '#9BA8E9';
  if (e.type === 'EXAM') return '#E9A79B';
  if (/dsa/i.test(e.subject)) return '#A8A1ED';
  if (/english|comms/i.test(e.subject)) return '#E7BC80';
  if (/dbms/i.test(e.subject)) return '#86C5B3';
  if (/system design/i.test(e.subject)) return '#E1C98B';
  if (/full stack/i.test(e.subject)) return '#88B2E7';
  return '#9DAFCD';
}

/** Re-anchors a saved week to a new Monday, keeping each entry on its weekday. */
export function redate(w: Week, newDate: string): Week {
  if (!validDate(newDate) || !validDate(w.startDate)) return { ...w, startDate: newDate };
  return {
    ...w,
    startDate: newDate,
    events: w.events.map(e => {
      const index = Array.from({ length: 7 }, (_, i) => shift(w.startDate, i)).indexOf(e.date);
      return { ...e, date: index < 0 ? e.date : shift(newDate, index) };
    }),
  };
}
