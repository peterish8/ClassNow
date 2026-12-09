export const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
export const KINDS = ['class', 'break', 'lunch', 'status'] as const;

export type CloudEvent = {
  day: (typeof DAYS)[number];
  date: string | null;
  start: string;
  end: string;
  subject: string;
  faculty: string | null;
  room: string | null;
  kind: (typeof KINDS)[number];
};

export type CloudResult = { weekTitle: string | null; weekStart: string | null; events: CloudEvent[] };

const text = (value: unknown, limit = 160): string | null => {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, limit) : null;
};

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value.trim() ? value.trim() : null;
}

/** "9:30", "09:30", "9.30 pm", "21:05:00" -> "HH:MM", or null. */
export function normaliseTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = value.trim().toLowerCase().match(/^(\d{1,2})\s*[:.h]\s*(\d{2})(?::\d{2})?\s*([ap])?\.?m?\.?$/);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59) return null;
  if (match[3]) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (match[3] === 'p' ? 12 : 0);
  }
  if (hours > 23) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function dayOf(value: unknown): CloudEvent['day'] | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return v.length >= 3 ? DAYS.find(day => day.startsWith(v.slice(0, 3))) ?? null : null;
}

/** Extracts the JSON object from a model reply, tolerating code fences and stray prose. */
export function parseModelJson(raw: string): unknown {
  const stripped = raw.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(stripped);
  } catch {
    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('No JSON object in the reply.');
    return JSON.parse(stripped.slice(start, end + 1));
  }
}

/**
 * Validates and normalises a model reply. Returns null when it is not the expected
 * object at all; individual malformed events are dropped rather than repaired.
 */
export function normaliseResult(value: unknown): CloudResult | null {
  if (!value || typeof value !== 'object' || !Array.isArray((value as { events?: unknown }).events)) return null;
  const input = value as { weekTitle?: unknown; weekStart?: unknown; events: unknown[] };
  const events: CloudEvent[] = [];
  const seen = new Set<string>();
  for (const item of input.events) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const day = dayOf(raw.day);
    const subject = text(raw.subject);
    const kind = KINDS.find(candidate => candidate === String(raw.kind ?? 'class').toLowerCase()) ?? 'class';
    let start = normaliseTime(raw.start);
    let end = normaliseTime(raw.end);
    if (kind === 'status' && (!start || !end)) {
      start = '00:00';
      end = '23:59';
    }
    if (!day || !subject || !start || !end || start >= end) continue;
    const event: CloudEvent = {
      day,
      date: isoDate(raw.date),
      start,
      end,
      subject,
      faculty: text(raw.faculty),
      room: text(raw.room, 60),
      kind,
    };
    const key = `${event.day}|${event.start}|${event.end}|${event.subject.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    events.push(event);
  }
  return { weekTitle: text(input.weekTitle), weekStart: isoDate(input.weekStart), events };
}
