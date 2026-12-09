const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const {
  parseDocument,
  forDay,
  validate,
  stateAt,
  stamp,
  redate,
  shift,
  monday,
  validDate,
  isClass,
  isAllDayStatus,
  colorFor,
  clock,
  remaining,
} = require('../.test-build/schedule.js');
const { demoWeek } = require('../.test-build/demo.js');

const document = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'ocr', 'week19-document.json'), 'utf8'));
const week = () => parseDocument(document, '2026-12-07').week;

test('schedule helpers resolve the live class, the next one and the gap', () => {
  const d = '2026-12-08';
  const events = forDay(week(), d);
  assert.equal(stateAt(events, stamp(d, '09:30')).active.subject, 'DSA SESSION');
  assert.equal(stateAt(events, stamp(d, '11:15')).active, undefined);
  assert.equal(stateAt(events, stamp(d, '11:15')).next.subject, 'Full Stack');
  assert.equal(stateAt(events, stamp(d, '13:15')).active.type, 'LUNCH');
  assert.equal(stateAt(events, stamp(d, '14:45')).active.subject, 'DBMS');
  assert.equal(stateAt(events, stamp(d, '16:30')).active, undefined);
});

test('only teaching events are class notifications', () => {
  const events = week().events;
  assert.equal(isClass({ type: 'CLASS' }), true);
  assert.equal(isClass({ type: 'VIVA' }), true);
  assert.equal(isClass({ type: 'INTERVIEW' }), true);
  assert.equal(isClass({ type: 'LUNCH' }), false);
  assert.equal(isClass({ type: 'OFF' }), false);
  assert.equal(isClass({ type: 'REVISION' }), false);
  assert.equal(isClass({ type: 'BREAK' }), false);
  assert.equal(events.filter(event => event.type === 'REVISION' && isAllDayStatus(event)).length, 1);
  assert.equal(events.filter(event => event.type === 'OFF' && isAllDayStatus(event)).length, 1);
  assert.equal(events.filter(event => event.type === 'LUNCH').every(event => !isClass(event)), true);
});

test('redate moves the week and keeps every weekday aligned', () => {
  const moved = redate(week(), '2026-12-14');
  assert.equal(forDay(moved, '2026-12-15').length, 6);
  assert.deepEqual(validate(moved), []);
  assert.equal(monday(new Date(2026, 11, 8)), '2026-12-07');
  assert.equal(shift('2026-12-07', 6), '2026-12-13');
  assert.equal(validDate('2026-02-30'), false);
});

test('the sample preview is a valid, non-scheduled week', () => {
  const demo = demoWeek('2026-12-07');
  assert.deepEqual(validate(demo), []);
  assert.equal(demo.events.every(event => event.id.startsWith('demo-')), true);
});

test('presentation helpers stay stable', () => {
  assert.equal(colorFor({ type: 'VIVA', subject: 'Go' }), '#E5A0B4');
  assert.equal(colorFor({ type: 'CLASS', subject: 'DBMS' }), '#86C5B3');
  assert.equal(colorFor({ type: 'LUNCH', subject: 'LUNCH' }), '#858C99');
  assert.equal(remaining(90_000), '2m');
  assert.equal(remaining(3_600_000), '1h 0m');
  assert.match(clock(new Date(2026, 11, 7, 14, 5).getTime()), /2:05 PM|14:05 PM/);
});

test('12-hour times convert both ways', () => {
  const { to12, from12 } = require('../.test-build/schedule.js');
  assert.equal(to12('09:30'), '9:30 AM');
  assert.equal(to12('00:15'), '12:15 AM');
  assert.equal(to12('12:00'), '12:00 PM');
  assert.equal(to12('14:05'), '2:05 PM');
  assert.equal(from12('2:05 PM'), '14:05');
  assert.equal(from12('2:05pm'), '14:05');
  assert.equal(from12('12:30 am'), '00:30');
  assert.equal(from12('12 PM'), '12:00');
  assert.equal(from12('9:30 AM'), '09:30');
  assert.equal(from12('14:05'), '14:05');
  assert.equal(from12('13:00 PM'), null);
  assert.equal(from12('9:75 AM'), null);
  assert.equal(from12('soon'), null);
});
