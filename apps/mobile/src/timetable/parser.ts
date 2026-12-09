import { shift, validDate, weekdayIndex, monday, minutesOf } from './calendar';
import { parseDate, weekdayFromText } from './dateParser';
import { splitInlineSessions, extractInlineTime, parseDurationLabel, parseTimeRange, type ParsedTimeRange } from './timeParser';
import { classifyText, cleanSubject, splitSubject } from './semanticParser';
import { normalizeWhitespace, parseWeekNumber } from './normalization';
import type {
  Event,
  FieldConfidence,
  ImportStatus,
  ParsedDocument,
  Quad,
  ReviewItem,
  ScanDocument,
  UnresolvedRegion,
} from './types';
import { foldForMatching, levenshtein, type CorrectionDictionary } from './dictionary';

type TimeSlot = { anchor: ParsedTimeRange; confidence: number; text: string };
type InlineReading = { event: Event; review: ReviewItem; band: number; range: ParsedTimeRange };

type DaySlot = {
  index: number;
  date: string;
  confidence: number;
  weekday: number | null;
  text: string;
  warnings: string[];
};

const STATUS_ORDER: ImportStatus[] = ['READY_FOR_REVIEW', 'NEEDS_CORRECTION', 'UNSUPPORTED_LAYOUT', 'UNREADABLE_IMAGE'];

function worstStatus(a: ImportStatus, b: ImportStatus): ImportStatus {
  return STATUS_ORDER.indexOf(a) >= STATUS_ORDER.indexOf(b) ? a : b;
}

function quadFor(document: ScanDocument, cellId: string): Quad {
  const cell = document.cells.find(candidate => candidate.id === cellId);
  if (!cell) return [];
  const width = Math.max(1, document.source.width);
  const height = Math.max(1, document.source.height);
  return cell.quad.map(([x, y]) => [Math.min(1, Math.max(0, x / width)), Math.min(1, Math.max(0, y / height))]);
}

function resolveWeekNumber(document: ScanDocument, warnings: string[]): number {
  const parsed = parseWeekNumber(document.title.text);
  if (parsed !== null) return parsed;
  warnings.push('The week number was not recognised. Set it before saving.');
  return 1;
}

/**
 * Resolves the seven day anchors to calendar dates.
 *
 * The date printed in each header is preferred; when a header is unreadable the
 * date is derived from the resolved Monday and flagged. When the printed date
 * conflicts with its weekday, present the date from the other headers for review.
 */
function dateColumnOrder(anchors: ScanDocument['days'], defaultYear?: number) {
  const score = (order: 'day-first' | 'month-first') => {
    const weeks = new Map<string, Set<string>>();
    for (const anchor of anchors) {
      const date = parseDate(anchor.text, order, defaultYear)?.date;
      if (!date || !validDate(date)) continue;
      const week = shift(date, -weekdayIndex(date));
      const dates = weeks.get(week) ?? new Set<string>();
      dates.add(date);
      weeks.set(week, dates);
    }
    return Math.max(0, ...[...weeks.values()].map(dates => dates.size));
  };
  const dayFirst = score('day-first');
  const monthFirst = score('month-first');
  if (dayFirst === monthFirst || Math.max(dayFirst, monthFirst) < 2) return undefined;
  return dayFirst > monthFirst ? 'day-first' : 'month-first';
}

function resolveDays(document: ScanDocument, fallbackStart: string, warnings: string[]): { startDate: string; days: DaySlot[] } {
  const dateRows = document.orientation === 'days-as-rows';
  const defaultYear = validDate(fallbackStart) ? Number(fallbackStart.slice(0, 4)) : undefined;
  const order = dateColumnOrder(document.days, defaultYear);
  const parsed = document.days.map(anchor => ({ anchor, result: parseDate(anchor.text, order, defaultYear) }));

  const starts = parsed
    .filter(entry => entry.result?.consistent && entry.result.date && validDate(entry.result.date))
    .map(({ result }) => shift(result!.date, -weekdayIndex(result!.date)));
  let startDate = fallbackStart;
  if (starts.length) {
    const counts = new Map<string, number>();
    for (const candidate of starts) counts.set(candidate, (counts.get(candidate) ?? 0) + 1);
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    startDate = ranked[0][0];
    if (!validDate(startDate) || weekdayIndex(startDate) !== 0) {
      warnings.push('The week did not start on a Monday; the dates were aligned to Monday.');
      startDate = shift(startDate, -weekdayIndex(startDate));
    }
  } else {
    warnings.push('No calendar date was read from the weekday headers. Check the week start.');
  }

  const firstDatedRow = dateRows ? parsed.find(({ result }) => result?.date && result.consistent &&
    shift(result.date, -weekdayIndex(result.date)) === startDate) : undefined;
  const rowOffset = firstDatedRow ? weekdayIndex(firstDatedRow.result!.date) - firstDatedRow.anchor.index : 0;
  const days: DaySlot[] = [];
  for (const { anchor, result } of parsed) {
    const index = anchor.index;
    const expected = shift(startDate, result?.weekday ?? weekdayFromText(anchor.weekday ?? '') ?? Math.max(0, Math.min(6, index + rowOffset)));
    const dayWarnings: string[] = [];
    let date = expected;
    let confidence = 0.45;
    let weekday: number | null = null;
    if (result && result.date && validDate(result.date)) {
      date = result.date;
      confidence = result.confidence;
      weekday = result.weekday;
      if (result.warning) dayWarnings.push(result.warning);
      if (result.weekday !== null && weekdayIndex(date) !== result.weekday) {
        dayWarnings.push(`The header says ${anchor.weekday ?? 'another weekday'} but the date is ${date}.`);
        if (starts.filter(start => start === startDate).length >= 2) {
          date = expected;
          dayWarnings.push(`The other weekday headers suggest ${expected}. Confirm this date against the image.`);
        }
        confidence = Math.min(confidence, 0.5);
      }
      const dateFits = shift(date, -weekdayIndex(date)) === startDate && (result.weekday === null || date === expected);
      if (!dateFits) {
        dayWarnings.push(`This date does not match the week's Monday (${expected}); check it.`);
        confidence = Math.min(confidence, 0.6);
      }
    } else {
      dayWarnings.push(`No readable date for ${anchor.weekday ?? 'this day'}; ${expected} was assumed.`);
      confidence = 0.35;
      if (result?.weekday != null) weekday = result.weekday;
    }
    for (const warning of dayWarnings) if (!warnings.includes(warning)) warnings.push(warning);
    days[index] = { index, date, confidence, weekday, text: anchor.text, warnings: dayWarnings };
  }

  const recognized = days.filter(Boolean);
  const distinct = new Set(recognized.map(day => day.date));
  if (distinct.size !== recognized.length) {
    warnings.push('Two weekday headers resolved to the same date. Check the dates.');
  }
  return { startDate, days };
}

function resolveTimes(document: ScanDocument, warnings: string[]): TimeSlot[] {
  const slots: TimeSlot[] = [];
  for (const anchor of document.times) {
    const range = parseTimeRange(anchor.text);
    if (!range || range.start >= range.end) continue;
    if (range.warning) warnings.push(`${anchor.text}: ${range.warning}`);
    slots[anchor.index] = {
      anchor: range,
      confidence: Math.min(range.confidence, Math.max(0.4, anchor.confidence)),
      text: anchor.text,
    };
  }
  for (const anchor of document.times) {
    if (slots[anchor.index]) continue;
    const duration = parseDurationLabel(anchor.text);
    const start = slots[anchor.index - 1]?.anchor.end;
    const end = slots[anchor.index + 1]?.anchor.start;
    if (duration && start && end && minutesOf(end) - minutesOf(start) === duration) {
      slots[anchor.index] = {
        anchor: { start, end, explicit: false, inferredMeridiem: false, confidence: 0.93 },
        confidence: anchor.confidence,
        text: anchor.text,
      };
    } else {
      warnings.push(`The time label “${anchor.text}” could not be read.`);
    }
  }
  return slots;
}

function combineConfidence(
  region: ScanDocument['regions'][number],
  day: DaySlot,
  start: TimeSlot,
  end: TimeSlot,
): FieldConfidence {
  const base = region.confidence;
  const dayScore = Math.min(base.day, day.confidence);
  const timeScore = Math.min(base.time, Math.min(start.confidence, end.confidence));
  const text = Math.min(base.text, region.subjectConfidence);
  const requiresReview = base.requiresReview || dayScore < 0.72 || timeScore < 0.72 || text < 0.7;
  return { text, geometry: base.geometry, day: dayScore, time: timeScore, faculty: base.faculty, requiresReview };
}

function similarReading(first: string, second: string): boolean {
  const a = foldForMatching(first);
  const b = foldForMatching(second);
  if (a.length < 6 || b.length < 6) return false;
  return levenshtein(a, b) <= (Math.min(a.length, b.length) >= 11 ? 2 : 1);
}

function flagConflictingReadings(items: ReviewItem[]) {
  for (const item of items) {
    const peers = items.filter(peer => peer.eventId !== item.eventId && peer.type === item.type &&
      peer.start === item.start && peer.end === item.end);
    const subjectVariants = new Set(peers
      .filter(peer => item.faculty && peer.faculty === item.faculty && peer.subject !== item.subject &&
        similarReading(item.subject, peer.subject))
      .map(peer => peer.subject));
    const facultyVariants = new Set(peers
      .filter(peer => peer.subject === item.subject && item.faculty && peer.faculty !== item.faculty &&
        similarReading(item.faculty, peer.faculty))
      .map(peer => peer.faculty));
    const acronymReading = item.subject.replace(/\bGenAl\b/g, 'GenAI')
      .replace(/\bAl(?=\/ML\b|\s+(?:Applications?|Models?|Systems?)\b)/g, 'AI');
    if (acronymReading !== item.subject) {
      item.suggestions.subject = acronymReading;
      item.warnings.push('Check the AI abbreviation against the image.');
    } else if (subjectVariants.size === 1) {
      item.suggestions.subject ??= [...subjectVariants][0];
      item.warnings.push('A similar subject at this time has a different reading.');
    }
    if (facultyVariants.size === 1) {
      item.suggestions.faculty ??= [...facultyVariants][0];
      item.warnings.push('This subject has similar faculty names. Compare the spelling with the image.');
    }
    if (acronymReading !== item.subject || subjectVariants.size || facultyVariants.size) {
      item.requiresReview = true;
      item.confidence.requiresReview = true;
    }
  }
}

function checkInlineReadings(readings: InlineReading[], events: Event[]) {
  for (const { event, review, band, range } of readings) {
    if (band < 0) continue;
    const neighbors = readings.filter(peer => peer.band === band && peer.event.date !== event.date &&
      peer.range.confidence >= 0.9);
    const sameEnd = neighbors.filter(peer => peer.range.end === range.end);
    const alternateStarts = new Set(sameEnd.map(peer => peer.range.start));
    if (range.confidence < 0.72 && sameEnd.length >= 2 && alternateStarts.size === 1) {
      const start = sameEnd[0].range.start;
      const others = events.filter(peer => peer.id !== event.id && peer.date === event.date);
      const overlaps = (from: string) => others.some(peer => peer.start < event.end && from < peer.end);
      if (start > range.start && start < range.end && overlaps(range.start) && !overlaps(start) &&
        others.some(peer => peer.end === start)) {
        event.start = review.start = start;
        review.warnings.push(`The previous session ends at ${start}, which also matches this column on other days. Confirm the suggested start against the image.`);
        review.confidence.requiresReview = review.requiresReview = true;
      }
    }
    const nearEnd = neighbors.filter(peer => peer.range.start === range.start &&
      peer.range.end !== range.end && Math.abs(minutesOf(peer.range.end) - minutesOf(range.end)) <= 15);
    if (nearEnd.length >= 2 && new Set(nearEnd.map(peer => peer.range.end)).size === 1) {
      review.warnings.push(`Other sessions in this column starting at ${range.start} end at ${nearEnd[0].range.end}. Check this end time against the image.`);
      review.confidence.requiresReview = review.requiresReview = true;
    }
  }
}

/**
 * Turns a native scan document into a validated week draft.
 *
 * Every region either becomes an event or is reported in `unresolved`; nothing
 * is dropped silently and no subject, faculty, date or time is invented.
 */
export function parseDocument(document: ScanDocument, fallbackStart = monday(), dictionary?: CorrectionDictionary): ParsedDocument {
  const warnings = [...document.warnings, ...(document.quality?.warnings ?? [])];
  const weekNumber = resolveWeekNumber(document, warnings);
  const { startDate, days } = resolveDays(document, fallbackStart, warnings);
  const times = resolveTimes(document, warnings);

  const events: Event[] = [];
  const review: ReviewItem[] = [];
  const inlineReadings: InlineReading[] = [];
  const unresolved: UnresolvedRegion[] = [];
  const seen = new Set<string>();

  const labels = document.cells.filter(cell => /^\s*(?:room|classroom|venue)\s*:?\s*$/i.test(cell.text));
  const rooms = document.cells.filter(cell => labels.some(label =>
    document.orientation === 'days-as-rows' ? cell.col === label.col && cell.row > label.row : cell.row === label.row && cell.col > label.col));
  const roomIds = new Set(rooms.map(cell => cell.id));
  const roomFor = (dayIndex: number) => {
    const anchor = document.days.find(day => day.index === dayIndex);
    const header = document.cells.find(cell => cell.id === anchor?.cellId);
    if (!header) return undefined;
    const values = [...new Set(rooms.filter(cell => document.orientation === 'days-as-rows'
      ? cell.row <= header.row && header.row < cell.row + cell.rowSpan
      : cell.col <= header.col && header.col < cell.col + cell.colSpan).map(cell => cell.text.trim()).filter(Boolean))];
    return values.length === 1 ? values[0] : undefined;
  };
  const regions = document.regions.flatMap(region => {
    if (roomIds.has(region.cellId)) return [];
    const sessions = splitInlineSessions(region.subjectText);
    if (!sessions) {
      unresolved.push({regionId: region.id, cellId: region.cellId, text: region.subjectText,
        reason: 'Multiple time ranges could not be assigned to individual sessions.', quad: quadFor(document, region.cellId)});
      return [];
    }
    return sessions.map((subjectText, i) => ({...region, subjectText,
      sessionIndex: sessions.length > 1 ? i : null, facultyText: sessions.length > 1 ? '' : region.facultyText}));
  });
  for (const region of regions) {
    const inline = extractInlineTime(region.subjectText);
    const rawText = normalizeWhitespace(inline.text.replace(/\n+/g, ' '));
    if (!rawText) continue;
    const split = splitSubject(inline.text, region.facultyText);
    const subject = cleanSubject(split.subject);
    const faculty = split.faculty;

    if (!subject) {
      unresolved.push({
        regionId: region.id,
        cellId: region.cellId,
        text: rawText,
        reason: 'No subject wording could be isolated from this cell.',
        quad: quadFor(document, region.cellId),
      });
      continue;
    }

    if (!region.days.length) {
      unresolved.push({
        regionId: region.id,
        cellId: region.cellId,
        text: rawText,
        reason: 'The weekday for this cell could not be determined.',
        quad: quadFor(document, region.cellId),
      });
      continue;
    }

    const headerStart = times[region.timeFrom];
    const headerEnd = times[region.timeTo];
    const shortGap = headerStart && headerStart === headerEnd && parseDurationLabel(headerStart.text);
    const breakReading = !!shortGap && shortGap <= 30 && /^[a-z]{3,7}$/i.test(subject) &&
      levenshtein(subject.toLowerCase(), 'break') <= 2 && subject.toLowerCase() !== 'break';
    const type = breakReading ? 'BREAK' :
      classifyText(/\bviva\b\s*[)\]]?\s*$/i.test(rawText) ? rawText : `${subject} ${split.subtitle}`);
    const printed = inline.range ? { anchor: inline.range, confidence: inline.range.confidence, text: '' } : undefined;
    const start = printed ?? headerStart;
    const end = printed ?? headerEnd;
    const allDayStatus = region.allDay && (type === 'REVISION' || type === 'OFF' || type === 'OTHER');
    if (!allDayStatus && (!start || !end)) {
      unresolved.push({
        regionId: region.id,
        cellId: region.cellId,
        text: rawText,
        reason: 'The time slot for this cell could not be read.',
        quad: quadFor(document, region.cellId),
      });
      continue;
    }

    for (const dayIndex of region.days) {
      const day = days[dayIndex];
      if (!day) {
        unresolved.push({
          regionId: region.id,
          cellId: region.cellId,
          text: rawText,
          reason: `Weekday ${dayIndex + 1} has no date anchor.`,
          quad: quadFor(document, region.cellId),
        });
        continue;
      }
      const startTime = allDayStatus ? '00:00' : start.anchor.start;
      const endTime = allDayStatus ? '23:59' : end.anchor.end;
      const id = `x${region.cellId.replace(/[^a-zA-Z0-9]/g, '')}-${day.date}${region.sessionIndex === null ? '' : '-s' + region.sessionIndex}`;
      if (seen.has(id)) continue;
      seen.add(id);

      const confidence = allDayStatus
        ? { ...region.confidence, requiresReview: region.confidence.requiresReview || day.confidence < 0.72 }
        : combineConfidence(region, day, start, end);

      const itemWarnings = [...(region.warnings ?? []), ...split.warnings];
      if (breakReading) {
        itemWarnings.push('This looks like a break. Confirm the label against the image.');
        confidence.requiresReview = true;
      }
      if (inline.range?.warning) {
        itemWarnings.push(inline.range.warning);
        confidence.requiresReview = true;
      }
      if (printed && headerStart && headerEnd &&
        (printed.anchor.start < headerStart.anchor.start || printed.anchor.end > headerEnd.anchor.end)) {
        itemWarnings.push('The time printed in this session differs from its column. Check it against the image.');
        confidence.requiresReview = true;
      }
      if (day.warnings.length) { itemWarnings.push(...day.warnings); confidence.requiresReview = true; }
      if (region.sessionIndex !== null) { confidence.requiresReview = true; itemWarnings.push('Confirm the sessions sharing this source cell.'); }
      if (!faculty && (type === 'CLASS' || type === 'VIVA' || type === 'INTERVIEW')) {
        itemWarnings.push('No faculty name was read for this entry.');
      }

      const subjectSuggestion = dictionary?.suggest(subject, 'subject') ?? null;
      const facultySuggestion = faculty && dictionary ? dictionary.suggest(faculty, 'faculty') : null;
      if (subjectSuggestion && subjectSuggestion.distance > 0) {
        itemWarnings.push(`Possible spelling: “${subjectSuggestion.value}”.`);
      }
      if (facultySuggestion && facultySuggestion.distance > 0) {
        itemWarnings.push(`Possible name: “${facultySuggestion.value}”.`);
      }

      const room = roomFor(dayIndex);
      const event = {
        id,
        date: day.date,
        subject,
        faculty,
        start: startTime,
        end: endTime,
        type,
        ...(split.subtitle ? { subtitle: split.subtitle } : {}),
        ...(room ? { room } : {}),
      };
      const item = {
        eventId: id,
        cellId: region.cellId,
        date: day.date,
        subject,
        faculty,
        ...(room ? { room } : {}),
        type,
        start: startTime,
        end: endTime,
        confidence,
        requiresReview: confidence.requiresReview,
        warnings: [...new Set(itemWarnings)],
        quad: quadFor(document, region.cellId),
        suggestions: {
          ...(breakReading ? { subject: 'Break' } :
            subjectSuggestion && subjectSuggestion.distance > 0 ? { subject: subjectSuggestion.value } : {}),
          ...(facultySuggestion && facultySuggestion.distance > 0 ? { faculty: facultySuggestion.value } : {}),
        },
      };
      events.push(event);
      review.push(item);
      if (inline.range) inlineReadings.push({ event, review: item, band: region.timeFrom, range: inline.range });
    }
  }

  checkInlineReadings(inlineReadings, events);
  flagConflictingReadings(review);
  events.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));

  let status = document.status;
  if (!document.cells.length) status = 'UNREADABLE_IMAGE';
  else if (!document.days.length || !events.length) status = 'UNSUPPORTED_LAYOUT';
  else if (status === 'UNSUPPORTED_LAYOUT') status = 'NEEDS_CORRECTION';
  else if (unresolved.length || review.some(item => item.requiresReview)) status = worstStatus(status, 'NEEDS_CORRECTION');
  if (unresolved.length) {
    warnings.push(`${unresolved.length} detected region${unresolved.length === 1 ? '' : 's'} could not be converted into an event.`);
  }

  return {
    week: { week: weekNumber, startDate, events },
    warnings: [...new Set(warnings)],
    review,
    unresolved,
    status,
    engine: document.engine,
    source: document.source,
    quality: document.quality,
    timings: document.timings,
    anchors: { startDate, weekNumber, days: document.days, times: document.times },
  };
}
