const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cloudToDraft, parseCloudResponse } = require('../.test-build/cloud/mapping.js');
const { needsCloudReading } = require('../.test-build/cloud/policy.js');
const { validateWeek } = require('../.test-build/timetable/validation.js');

const response = (events, extra = {}) => ({
  provider: 'gemini',
  model: 'gemini-3.8-flash',
  result: { weekTitle: 'Week-19', weekStart: '2026-12-07', events, ...extra },
});
const event = (over = {}) => ({
  day: 'monday', date: '2026-12-07', start: '09:30', end: '11:30', subject: 'DSA Session', faculty: 'Rohit Sir', room: null, kind: 'class', ...over,
});
const draftOf = (events, extra) => cloudToDraft(parseCloudResponse(response(events, extra)), '2026-12-14');

test('a cloud reading becomes a valid week draft with an honest warning', () => {
  const draft = draftOf([
    event(),
    event({ day: 'monday', start: '11:30', end: '12:15', subject: 'Lunch', faculty: null, kind: 'lunch' }),
    event({ day: 'tuesday', date: '2026-12-08', start: '09:30', end: '10:30', subject: 'Viva', kind: 'class' }),
    event({ day: 'sunday', date: null, start: '00:00', end: '23:59', subject: 'OFF', faculty: null, kind: 'status' }),
  ]);
  assert.equal(draft.week.week, 19);
  assert.equal(draft.week.startDate, '2026-12-07');
  assert.equal(draft.week.events.length, 4);
  assert.equal(draft.warnings[0], 'Read by cloud (Gemini). Check each day before saving.');
  assert.deepEqual(validateWeek(draft.week), []);
  const byDate = Object.fromEntries(draft.week.events.map(e => [e.subject, e]));
  assert.equal(byDate['DSA Session'].type, 'CLASS');
  assert.equal(byDate['DSA Session'].faculty, 'Rohit Sir');
  assert.equal(byDate.Lunch.type, 'LUNCH');
  assert.equal(byDate.Viva.type, 'VIVA');
  assert.equal(byDate.OFF.type, 'OFF');
  assert.equal(byDate.OFF.date, '2026-12-13');
});

test('the weekday name wins over a contradicting printed date, and it is flagged', () => {
  const draft = draftOf([event({ day: 'tuesday', date: '2026-12-10' })]);
  assert.equal(draft.week.events[0].date, '2026-12-08');
  assert.ok(draft.warnings.some(w => w.includes('did not match')));
});

test('week start is the Monday of the first printed date when weekStart is missing', () => {
  const draft = draftOf([event({ day: 'wednesday', date: '2026-12-09' })], { weekStart: null });
  assert.equal(draft.week.startDate, '2026-12-07');
});

test('without any printed date the app guess is used and the user is told', () => {
  const draft = draftOf([event({ date: null })], { weekStart: null, weekTitle: null });
  assert.equal(draft.week.startDate, '2026-12-14');
  assert.equal(draft.week.week, 1);
  assert.ok(draft.warnings.some(w => w.includes('No calendar date')));
  assert.ok(draft.warnings.some(w => w.includes('week number')));
});

test('unreadable days and times are dropped and counted, never guessed', () => {
  const draft = draftOf([
    event(),
    event({ day: 'someday', subject: 'Ghost' }),
    event({ start: '9:30', subject: 'Loose time' }),
    event({ start: '12:00', end: '11:00', subject: 'Backwards' }),
    event({ subject: '   ' }),
  ]);
  assert.deepEqual(draft.week.events.map(e => e.subject), ['DSA Session']);
  assert.ok(draft.warnings.some(w => w.includes('4 entries')));
});

test('duplicates collapse and overlaps are surfaced by validateWeek', () => {
  const draft = draftOf([event(), event(), event({ start: '10:30', end: '11:30', subject: 'Other' })]);
  assert.equal(draft.week.events.length, 2);
  assert.ok(draft.warnings.some(w => w.startsWith('Overlapping entries')));
});

test('malformed responses are rejected', () => {
  assert.equal(parseCloudResponse(null), null);
  assert.equal(parseCloudResponse({ provider: 'gemini', result: {} }), null);
  assert.equal(parseCloudResponse({ result: { events: [] } }), null);
  const parsed = parseCloudResponse(response([event(), { day: 5 }, null, 'x']));
  assert.equal(parsed.result.events.length, 1);
});

test('cloud is only suggested when the on-device reading is poor', () => {
  const week = n => ({ week: 1, startDate: '2026-12-07', events: Array.from({ length: n }, (_, i) => ({ id: String(i) })) });
  const item = requiresReview => ({ requiresReview });
  const parsed = (events, review, unresolved, status = 'NEEDS_CORRECTION') => ({ week: week(events), review, unresolved, status, warnings: [] });
  const evaluation = status => ({ status, errors: [], warnings: [] });
  assert.equal(needsCloudReading(parsed(0, [], new Array(12).fill({})), evaluation('NEEDS_CORRECTION')), true, 'no events');
  assert.equal(needsCloudReading(parsed(5, [], []), evaluation('UNSUPPORTED_LAYOUT')), true, 'unsupported');
  assert.equal(needsCloudReading(parsed(5, [], []), evaluation('UNREADABLE_IMAGE')), true, 'unreadable');
  assert.equal(needsCloudReading(parsed(10, [item(true), item(true), item(false)], []), evaluation('NEEDS_CORRECTION')), false, 'mostly fine');
  assert.equal(needsCloudReading(parsed(4, Array(4).fill(item(true)), new Array(2).fill({})), evaluation('NEEDS_CORRECTION')), true, 'mostly flagged');
  assert.equal(needsCloudReading(parsed(10, [], []), evaluation('READY_FOR_REVIEW')), false);
});
