/**
 * Text normalization for OCR output.
 *
 * Only whitespace, dash variants and ligature-style artefacts are repaired
 * globally. Character-level OCR confusions (l/I, 0/O) are *not* rewritten here:
 * they are handled where the context proves them, or surfaced as a dictionary
 * suggestion the user confirms.
 */
export function normalizeWhitespace(raw: string): string {
  return raw
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function normalizeLines(raw: string): string[] {
  return raw
    .split(/\n+/)
    .map(normalizeWhitespace)
    .filter(Boolean);
}

export function stripBrackets(raw: string): string {
  return normalizeWhitespace(raw.replace(/^[([{]+|[)\]}.]+$/g, ''));
}

/** True when the string is only a faculty-style honorific line. */
export function looksLikeFaculty(text: string): boolean {
  return /\b(sir|ma'?am|mam|madam|professor|prof\.?|dr\.?|teacher|faculty)\b/i.test(text);
}

export function hasHonorific(text: string): boolean {
  return looksLikeFaculty(text);
}

export function titleCase(text: string): string {
  return text.replace(/\b[a-z]/g, c => c.toUpperCase());
}

/** "Week-19", "Week 19", "week no 19" -> 19 */
export function parseWeekNumber(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = raw.match(/\bweek\s*(?:no\.?|number)?\s*[-:]?\s*(\d{1,3})\b/i);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isInteger(value) && value >= 1 && value <= 999 ? value : null;
}
