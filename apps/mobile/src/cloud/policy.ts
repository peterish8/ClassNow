import type { ImportEvaluation } from '../timetable/validation';
import type { ParsedDocument } from '../timetable/types';

/**
 * True when the on-device reading is too poor to rely on, so the opt-in cloud reader
 * is worth offering: nothing usable was extracted, the layout was not understood, or
 * most of what was found still needs the user to rescue it.
 */
export function needsCloudReading(parsed: ParsedDocument, evaluation: ImportEvaluation): boolean {
  if (!parsed.week.events.length) return true;
  if (evaluation.status === 'UNREADABLE_IMAGE' || evaluation.status === 'UNSUPPORTED_LAYOUT') return true;
  const flagged = parsed.review.filter(item => item.requiresReview).length + parsed.unresolved.length;
  const total = parsed.week.events.length + parsed.unresolved.length;
  return flagged / Math.max(1, total) > 0.5;
}
