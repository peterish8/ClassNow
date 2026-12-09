const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseDate, weekdayFromText } = require('../.test-build/timetable/dateParser.js');

test('month-name headers with a two-digit year', () => {
  const parsed = parseDate('Mon, Dec 7, 26');
  assert.equal(parsed.date, '2026-12-07');
  assert.equal(parsed.weekday, 0);
  assert.equal(parsed.consistent, true);
});

test('month-name headers with a four-digit year, and day-first order', () => {
  assert.equal(parseDate('Mon, Dec 7, 2026').date, '2026-12-07');
  assert.equal(parseDate('7 Dec 2026').date, '2026-12-07');
  assert.equal(parseDate('7 December 26').date, '2026-12-07');
  assert.equal(parseDate('Tuesday, 8 Dec 26').date, '2026-12-08');
});

test('a header with no printed year uses the supplied year and warns', () => {
  const parsed = parseDate('December 7', undefined, 2026);
  assert.equal(parsed.date, '2026-12-07');
  assert.ok(parsed.warning);
  assert.equal(parseDate('7 Dec', undefined, 2026).date, '2026-12-07');
  assert.equal(parseDate('Mon Dec 7', undefined, 2026).consistent, true);
});

test('a weekday that disagrees with the date is flagged', () => {
  assert.equal(parseDate('Tue, Dec 7, 26').consistent, false);
});

test('times next to a month name are not read as years', () => {
  assert.notEqual(parseDate('9 Dec 09:30', undefined, 2026)?.date, '2009-12-09');
});

test('weekday abbreviations beyond three letters', () => {
  assert.equal(weekdayFromText('Tues'), 1);
  assert.equal(weekdayFromText('Thurs, Dec 10'), 3);
  assert.equal(weekdayFromText('Weds'), 2);
});

test('plain subject text is not a date', () => {
  assert.equal(parseDate('Mathematics for AI 2'), null);
});
