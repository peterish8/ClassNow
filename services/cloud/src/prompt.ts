/** One extraction prompt and schema shared by every provider. */

/**
 * System instructions: the job, the output contract and the reading procedure. Kept separate
 * from the per-request context so providers can cache it and the image follows the rules.
 */
export const SYSTEM_PROMPT = `You convert a photo or screenshot of a weekly class timetable into JSON for a student's calendar app. Accuracy matters more than speed: a wrong time sends the student to the wrong class.

OUTPUT
Return exactly one JSON object and nothing else (no markdown, no comments):
{"weekTitle": string|null, "weekStart": "YYYY-MM-DD"|null, "events": [{"day": "monday".."sunday", "date": "YYYY-MM-DD"|null, "start": "HH:MM", "end": "HH:MM", "subject": string, "faculty": string|null, "room": string|null, "kind": "class"|"break"|"lunch"|"status"}]}

HOW TO READ THE TABLE (do these steps in order)
1. Orientation. Find which axis holds the days (usually the header row) and which holds the time periods (usually the first column). Rows can also be days and columns times; handle both.
2. Periods. Read every period label, e.g. "09:30 AM - 11:30 AM". Convert to 24-hour "09:30"-"11:30". Labels like BREAK or LUNCH whose times appear only inside their cells still count as periods.
3. Days. Read each day header, e.g. "Mon, Dec 7, 26" means monday 2026-12-07 (a two-digit year is 20xx). If a header row such as "ROOM: RC" gives a room per day, use it as "room" for that day's events.
4. Cells. Go through ONE day at a time, top to bottom, and read every non-empty cell in that day only. Never copy a cell from a neighbouring day: neighbouring days often differ by one class.
   - A cell can hold several activities stacked on separate lines, each with its own time (e.g. "English Comms (Arshina Ma'am) 11:45 AM - 12:30 PM" then "System Design [Harshit Sir] 12:30 PM - 01:15 PM"). Emit one event per activity.
   - A time printed inside a cell is the real time and overrides the period's time, even when it is shorter than the period.
   - A cell merged across several periods is one event from the first period's start to the last period's end. A cell merged across several days is one event for each day it covers.
5. Check. Before answering, confirm every non-empty cell of every day produced at least one event, every end is after its start, and no event was invented.

FIELDS
- subject: the course or activity name as printed, e.g. "DSA", "Full Stack", "Mock Interviews", "Advanced Programming with GO VIVA". Drop teaching-format notes in brackets such as "[Theory + Practice]" and drop the teacher's name.
- faculty: the teacher's name as printed, usually in brackets or parentheses, e.g. "Biplove Sir", "Shivam". null if none.
- room: a room, lab or hall if printed for the cell or day, else null.
- kind: "break" or "lunch" for break/lunch/recess rows; "status" for a whole-day label such as OFF, Holiday, Revision or Exam leave (start "00:00", end "23:59" unless a time is printed); "class" for everything else, including self-study, mock interviews and vivas.
- date: the date printed in that day's header, else null. weekStart: the Monday of the printed dates, else null.
- weekTitle: a heading such as "Week-19", else null.

Never invent a subject, name, room, date or time that is not visible. Keep the table's spelling. Ignore legends, logos and phone chrome. If no timetable is readable, return {"weekTitle": null, "weekStart": null, "events": []}.`;

/** Kept for callers that still send everything as one user message. */
export const EXTRACTION_PROMPT = SYSTEM_PROMPT;

const STRING_OR_NULL = { type: 'STRING', nullable: true } as const;

/** Gemini `responseSchema` (OpenAPI subset). */
export const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    weekTitle: STRING_OR_NULL,
    weekStart: STRING_OR_NULL,
    events: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          day: { type: 'STRING', enum: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] },
          date: STRING_OR_NULL,
          start: { type: 'STRING' },
          end: { type: 'STRING' },
          subject: { type: 'STRING' },
          faculty: STRING_OR_NULL,
          room: STRING_OR_NULL,
          kind: { type: 'STRING', enum: ['class', 'break', 'lunch', 'status'] },
        },
        required: ['day', 'start', 'end', 'subject', 'kind'],
      },
    },
  },
  required: ['events'],
} as const;

/** Per-request context. The rules live in SYSTEM_PROMPT. */
export function userPrompt(fallbackMonday: string | null): string {
  const hint = fallbackMonday
    ? ` If the headers print no year, assume the week of ${fallbackMonday}; never override printed dates.`
    : '';
  return `Read this timetable image and return the JSON.${hint}`;
}
