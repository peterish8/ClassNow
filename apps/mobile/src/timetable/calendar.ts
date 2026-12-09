export const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

export const pad = (n: number) => String(n).padStart(2, '0');

export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function dateFrom(s: string): Date {
  return new Date(`${s}T12:00:00`);
}

export function validDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = dateFrom(s);
  return !isNaN(+d) && dateKey(d) === s;
}

export function shift(s: string, n: number): string {
  const d = dateFrom(s);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

export function monday(d = new Date()): string {
  return shift(dateKey(d), -((d.getDay() + 6) % 7));
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(date: string): number {
  return (dateFrom(date).getDay() + 6) % 7;
}

export function stamp(date: string, t: string): number {
  return +new Date(`${date}T${t}:00`);
}

export function formatTime(t: string): string {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`;
}

export function minutesOf(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
