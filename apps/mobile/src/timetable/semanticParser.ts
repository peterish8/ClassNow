import type { Kind } from './types';
import { hasHonorific, looksLikeFaculty, normalizeLines, normalizeWhitespace, stripBrackets } from './normalization';

export type SubjectSplit = {
  /** Subject wording exactly as read, minus faculty/subtitle fragments. */
  subject: string;
  subtitle: string;
  faculty: string;
  facultySource: 'embedded' | 'cell' | 'none';
  warnings: string[];
};

const SUBTITLE_MARKERS = /[+&/|]|\b(?:theory|practice|lab|tutorial|session)\b/i;

/** Event classification from the recognized wording; deterministic, no model. */
export function classifyText(text: string): Kind {
  const value = normalizeWhitespace(text);
  if (!value) return 'OTHER';
  if (/\bviva\b/i.test(value)) return 'VIVA';
  if (/\binterview/i.test(value)) return 'INTERVIEW';
  if (/\bexam|examination|\btest\b|\bquiz\b/i.test(value)) return 'EXAM';
  if (/\blunch\b/i.test(value)) return 'LUNCH';
  if (/\bbreak\b|\brecess\b/i.test(value)) return 'BREAK';
  if (/\brevision\b/i.test(value)) return 'REVISION';
  if (/\boff\b|\bholiday\b|\bno\s+class/i.test(value)) return 'OFF';
  return 'CLASS';
}

function looksLikeName(value: string): boolean {
  if (/^(?:viva|exam|quiz|test|interview)$/i.test(value)) return false;
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 4) return false;
  if (/\d/.test(value)) return false;
  if (SUBTITLE_MARKERS.test(value) && !hasHonorific(value)) return false;
  return /^[A-Z]/.test(value) || hasHonorific(value);
}

/**
 * Splits a timetable cell into subject, subtitle and faculty.
 *
 * Faculty is extracted from a trailing parenthetical/bracket only when the
 * content supports it (an honorific, or a short capitalised name). A bracketed
 * `Theory + Practice` therefore becomes a subtitle, never a teacher.
 */
export function splitSubject(raw: string, fallbackFaculty = ''): SubjectSplit {
  const warnings: string[] = [];
  let lines = normalizeLines(raw);

  // Inline suffix: "English Comms (Arshina Ma'am)" / "System Design [Harshit Sir]"
  let faculty = '';
  if (lines.length > 0) {
    const last = lines[lines.length - 1];
    const suffix = last.match(/^(.*?)\s*(?:\(([^()]*)\)|\[([^\[\]]*)\])\s*$/);
    if (suffix) {
      const inner = normalizeWhitespace(suffix[2] ?? suffix[3]).replace(/\bMa\s+am\b/gi, "Ma'am");
      const outside = normalizeWhitespace(suffix[1]);
      if (inner && (hasHonorific(inner) || (!SUBTITLE_MARKERS.test(inner) && looksLikeName(inner)))) {
        faculty = stripBrackets(inner);
        lines = outside ? [...lines.slice(0, -1), outside] : lines.slice(0, -1);
      }
    }
  }

  // A whole line that is only a faculty name.
  if (!faculty) {
    const facultyLine = lines.find(line => looksLikeFaculty(line) && normalizeWhitespace(line.replace(/\([^)]*\)/g, '')).split(/\s+/).length <= 5);
    if (facultyLine && lines.length > 1) {
      faculty = stripBrackets(facultyLine);
      lines = lines.filter(line => line !== facultyLine);
    }
  }

  let subtitle = '';
  const textLines: string[] = [];
  for (const line of lines) {
    const bracket = normalizeWhitespace(line);
    const inner = bracket.match(/^[\(\[]\s*(.+?)\s*[\)\]]$/);
    if (inner && !hasHonorific(inner[1])) {
      subtitle = [subtitle, normalizeWhitespace(inner[1])].filter(Boolean).join(' ');
      continue;
    }
    textLines.push(bracket);
  }

  let subject = normalizeWhitespace(textLines.join(' '));
  // Drop a trailing event marker that is classification, not subject wording.
  subject = subject.replace(/\s*[-–—:]?\s*\bVIVA\b\s*$/i, '').trim();
  subject = subject.replace(/\s*[-–—:]\s*$/, '').trim();
  if (!subject && subtitle) {
    subject = subtitle;
    subtitle = '';
  }

  let source: SubjectSplit['facultySource'] = faculty ? 'embedded' : 'none';
  if (!faculty && fallbackFaculty) {
    faculty = stripBrackets(fallbackFaculty);
    source = faculty ? 'cell' : 'none';
  }
  if (!subject) warnings.push('No subject wording was read for this entry.');

  return { subject, subtitle, faculty, facultySource: source, warnings };
}

/** Removes obvious non-subject noise left by OCR (dangling punctuation). */
export function cleanSubject(subject: string): string {
  return normalizeWhitespace(subject.replace(/^[-–—:;,.]+|[-–—:;,]+$/g, ''));
}
