export type DictionaryKind = 'subject' | 'faculty' | 'label';

export type DictionaryEntry = {
  value: string;
  kind: DictionaryKind;
  count: number;
  updatedAt: number;
};

export type DictionaryFile = { version: 1; entries: DictionaryEntry[] };

const OCR_FOLD: Record<string, string> = { l: 'i', '1': 'l', '0': 'o', '5': 's', '8': 'b', '|': 'i' };

/** Fold characters OCR commonly confuses, so near-misses cluster together. */
export function foldForMatching(value: string): string {
  return value
    .toLowerCase()
    .replace(/rn/g, 'm')
    .replace(/[^a-z0-9]/g, '')
    .split('')
    .map(character => OCR_FOLD[character] ?? character)
    .join('');
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
}

function tolerance(value: string): number {
  const length = foldForMatching(value).length;
  if (length <= 4) return 0;
  if (length <= 7) return 1;
  if (length <= 12) return 2;
  return 3;
}

export type Suggestion = { value: string; distance: number; confidence: number };

/**
 * Local correction dictionary.
 *
 * It learns only from values the user confirmed, lives on the device, and is
 * used exclusively to *suggest* a spelling. A suggestion never replaces a
 * recognized subject or faculty name on its own, because a genuine new teacher
 * can look similar to an old one.
 */
export class CorrectionDictionary {
  private entries = new Map<string, DictionaryEntry>();

  static fromJSON(raw: string | null | undefined): CorrectionDictionary {
    const dictionary = new CorrectionDictionary();
    if (!raw) return dictionary;
    try {
      const parsed = JSON.parse(raw) as DictionaryFile | DictionaryEntry[];
      const entries = Array.isArray(parsed) ? parsed : parsed.entries;
      for (const entry of entries ?? []) {
        if (!entry || typeof entry.value !== 'string' || !entry.value.trim()) continue;
        const kind: DictionaryKind = entry.kind === 'faculty' || entry.kind === 'label' ? entry.kind : 'subject';
        dictionary.entries.set(`${kind}:${foldForMatching(entry.value)}`, {
          value: entry.value.trim(),
          kind,
          count: Number.isFinite(entry.count) ? entry.count : 1,
          updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0,
        });
      }
    } catch {
      // A corrupt dictionary must never block an import.
    }
    return dictionary;
  }

  toJSON(): string {
    const file: DictionaryFile = { version: 1, entries: [...this.entries.values()].sort((a, b) => b.count - a.count) };
    return JSON.stringify(file);
  }

  get size(): number {
    return this.entries.size;
  }

  learn(value: string, kind: DictionaryKind): void {
    const clean = value.trim();
    if (clean.length < 3) return;
    const key = `${kind}:${foldForMatching(clean)}`;
    const existing = this.entries.get(key);
    this.entries.set(key, {
      value: clean,
      kind,
      count: (existing?.count ?? 0) + 1,
      updatedAt: Date.now(),
    });
    // Keep the on-device dictionary bounded.
    if (this.entries.size > 400) {
      const oldest = [...this.entries.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt).slice(0, 50);
      for (const [entryKey] of oldest) this.entries.delete(entryKey);
    }
  }

  suggest(value: string, kind: DictionaryKind): Suggestion | null {
    const clean = value.trim();
    if (clean.length < 4) return null;
    const folded = foldForMatching(clean);
    if (!folded) return null;
    let best: Suggestion | null = null;
    for (const entry of this.entries.values()) {
      if (entry.kind !== kind) continue;
      if (entry.value === clean) return null;
      const candidate = foldForMatching(entry.value);
      if (!candidate) continue;
      if (Math.abs(candidate.length - folded.length) > 4) continue;
      const distance = levenshtein(folded, candidate);
      if (distance === 0) return { value: entry.value, distance: 0, confidence: 0.9 };
      if (distance > tolerance(clean)) continue;
      if (!best || distance < best.distance) {
        best = { value: entry.value, distance, confidence: Math.max(0.3, 1 - distance / Math.max(4, folded.length)) };
      }
    }
    return best;
  }
}
