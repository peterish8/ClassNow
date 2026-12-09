const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const { parseDocument, parseNanoDocument, validate, forDay, evaluateImport } = require('../.test-build/schedule.js');
const { parseDate } = require('../.test-build/timetable/dateParser.js');
const { parseTimeRange } = require('../.test-build/timetable/timeParser.js');
const { splitSubject, classifyText } = require('../.test-build/timetable/semanticParser.js');
const { CorrectionDictionary } = require('../.test-build/timetable/dictionary.js');
const { weekdayIndex } = require('../.test-build/timetable/calendar.js');

const fixturePath = join(__dirname, 'fixtures', 'ocr', 'week19-document.json');
const document = JSON.parse(readFileSync(fixturePath, 'utf8'));

const parsed = () => parseDocument(document, '2026-12-07');
const confirmedSubjects = new Map([
  ['Mathematics for Al/ML - II', 'Mathematics for AI/ML - II'],
  ['Introduction to Al Applications & GenAl Systems', 'Introduction to AI Applications & GenAI Systems'],
  ['English Camms', 'English Comms'],
]);
const confirmedFaculty = new Map([
  ['Shivar Sir', 'Shivam Sir'],
  ['Rahit Sir', 'Rohit Sir'],
]);
function reviewedWeek() {
  const result = parsed();
  const items = new Map(result.review.map(item => [item.eventId, item]));
  return {
    ...result.week,
    events: result.week.events.map(event => {
      const subject = confirmedSubjects.get(event.subject);
      const faculty = confirmedFaculty.get(event.faculty);
      const item = items.get(event.id);
      if (subject || faculty) assert.equal(item.requiresReview, true);
      if (subject) assert.equal(item.suggestions.subject, subject);
      if (faculty) assert.equal(item.suggestions.faculty, faculty);
      return { ...event, subject: subject ?? event.subject, faculty: faculty ?? event.faculty };
    }),
  };
}
const events = () => reviewedWeek().events;
const count = subject => events().filter(event => event.subject.toLowerCase() === subject.toLowerCase()).length;
const timed = list => list.filter(event => event.type !== 'OFF' && event.type !== 'REVISION');

test('golden Week 19 image extracts all entries and surfaces the text corrections for review', () => {
  const result = parsed();
  const week = reviewedWeek();
  assert.equal(result.week.events.length, 30, 'all entries exist before confirming labels');
  assert.equal(result.status, 'NEEDS_CORRECTION');
  assert.deepEqual(validate(result.week), []);
  const changed = week.events.filter((event, index) => event.subject !== result.week.events[index].subject ||
    event.faculty !== result.week.events[index].faculty);
  assert.equal(changed.length, 7, 'the saved OCR capture has seven event labels that need correction');
  assert.equal(week.week, 19, 'week number from the table heading');
  assert.equal(week.startDate, '2026-12-07');
  assert.equal(new Set(week.events.map(event => event.date)).size, 7, 'seven calendar dates');

  assert.equal(count('LUNCH'), 5, 'five lunch events');
  assert.equal(count('DSA SESSION'), 4);
  assert.equal(count('Full Stack'), 4);
  assert.equal(count('English Comms'), 4);
  assert.equal(count('DBMS'), 2);
  assert.equal(count('System Design'), 2);
  assert.equal(count('Mock Interviews'), 3);
  assert.equal(count('Mathematics for AI/ML - II'), 1);
  assert.equal(count('Introduction to AI Applications & GenAI Systems'), 1);
  assert.equal(count('Fundamental of Data Science'), 1);
  assert.equal(week.events.filter(event => event.type === 'VIVA').length, 1, 'one Go viva');
  assert.equal(week.events.filter(event => event.type === 'REVISION').length, 1, 'one revision day');
  assert.equal(week.events.filter(event => event.type === 'OFF').length, 1, 'one off day');
  assert.equal(timed(week.events).length, 28, '28 timed events including lunch');
  assert.deepEqual(validate(week), []);
  assert.equal(result.unresolved.length, 0, 'no detected region was dropped');
});

test('golden Week 19 dates, times and merged cells are exact with confirmed subject and faculty labels', () => {
  const week = reviewedWeek();

  const monday = forDay(week, '2026-12-07');
  assert.deepEqual(
    monday.map(event => [event.subject, event.start, event.end, event.type]),
    [
      ['Mathematics for AI/ML - II', '09:30', '11:15', 'CLASS'],
      ['Introduction to AI Applications & GenAI Systems', '11:45', '13:15', 'CLASS'],
      ['LUNCH', '13:15', '14:00', 'LUNCH'],
      ['Fundamental of Data Science', '14:00', '15:30', 'CLASS'],
    ],
  );
  assert.equal(monday[0].faculty, 'Manvish Sir');
  assert.equal(monday[1].faculty, 'Sanat Sir');
  assert.equal(monday[3].faculty, "Apoorva Ma'am");
  const dataScience = monday[3];
  assert.equal(dataScience.end, '15:30', 'Data Science is one 90-minute event, not two');
  assert.equal(monday.some(event => event.start === '15:30'), false, 'Monday last period is empty');

  const tuesday = forDay(week, '2026-12-08');
  assert.deepEqual(
    tuesday.map(event => [event.subject, event.start, event.end]),
    [
      ['DSA SESSION', '09:30', '11:15'],
      ['Full Stack', '11:45', '13:15'],
      ['LUNCH', '13:15', '14:00'],
      ['English Comms', '14:00', '14:45'],
      ['DBMS', '14:45', '15:30'],
      ['Advanced Programming with GO', '15:30', '16:30'],
    ],
  );
  assert.equal(tuesday[0].faculty, 'Biplove Sir');
  assert.equal(tuesday[0].subtitle, 'Theory + Practice', 'bracketed detail is a subtitle, not a teacher');
  assert.equal(tuesday[1].faculty, 'Shivam Sir');
  assert.equal(tuesday[3].faculty, "Arshina Ma'am");
  assert.equal(tuesday[4].faculty, 'Rohit Sir');
  assert.equal(tuesday[5].type, 'VIVA');
  assert.equal(tuesday[5].faculty, '', 'no faculty is invented for a viva');
  assert.equal(tuesday.some(event => event.start === '11:15'), false, 'the 11:15-11:45 gap stays empty');

  const wednesday = forDay(week, '2026-12-09');
  assert.equal(wednesday.find(event => event.subject === 'System Design').faculty, 'Harshit Sir');
  assert.equal(wednesday.at(-1).type, 'INTERVIEW');

  const saturday = forDay(week, '2026-12-12');
  const sunday = forDay(week, '2026-12-13');
  assert.equal(saturday.length, 1);
  assert.equal(saturday[0].type, 'REVISION');
  assert.equal(sunday.length, 1);
  assert.equal(sunday[0].type, 'OFF');
  assert.equal(week.events.filter(event => event.type === 'INTERVIEW').every(event => ['2026-12-09', '2026-12-10', '2026-12-11'].includes(event.date)), true);
});

test('every extracted event keeps provenance back to the source image', () => {
  const result = parsed();
  assert.equal(result.review.length, result.week.events.length);
  for (const item of result.review) {
    assert.equal(item.quad.length, 4, 'each entry highlights its source cell');
    for (const [x, y] of item.quad) {
      assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1, 'quad is in source-image fractions');
    }
    assert.ok(item.cellId.length > 0);
    assert.equal(typeof item.confidence.text, 'number');
    assert.equal(typeof item.confidence.geometry, 'number');
  }
  assert.equal(document.schemaVersion, 2);
  assert.match(document.engine, /ppocr/);
});

test('an unrelated timetable is parsed from the same rules, not a lookup table', () => {
  const other = {
    ...document,
    status: 'READY_FOR_REVIEW',
    title: { text: 'Week 3', confidence: 0.99 },
    days: [0, 1, 2].map(index => ({
      index,
      weekday: ['monday', 'tuesday', 'wednesday'][index],
      text: `${['Monday', 'Tuesday', 'Wednesday'][index]}, January ${5 + index}, 2026`,
      confidence: 0.98,
      cellId: `h${index}`,
      bounds: { left: 0, top: 0, right: 1, bottom: 1 },
    })),
    times: [
      { index: 0, text: '8:00 AM - 9:00 AM', confidence: 0.98, cellId: 't0', bounds: { left: 0, top: 0, right: 1, bottom: 1 } },
      { index: 1, text: '9:15 AM - 10:15 AM', confidence: 0.98, cellId: 't1', bounds: { left: 0, top: 0, right: 1, bottom: 1 } },
    ],
    cells: [
      { id: 'c1', row: 1, col: 1, rowSpan: 1, colSpan: 1, role: 'SUBJECT', text: 'Organic Chemistry', confidence: 0.97, geometryConfidence: 0.97, bounds: { left: 0, top: 0, right: 1, bottom: 1 }, quad: [[0, 0], [1, 0], [1, 1], [0, 1]] },
      { id: 'c2', row: 1, col: 2, rowSpan: 1, colSpan: 1, role: 'SUBJECT', text: 'Quantum Mechanics\n(Dr. Rao)', confidence: 0.96, geometryConfidence: 0.96, bounds: { left: 0, top: 0, right: 1, bottom: 1 }, quad: [[0, 0], [1, 0], [1, 1], [0, 1]] },
    ],
    regions: [
      {
        id: 'r1', cellId: 'c1', days: [0, 2], timeFrom: 0, timeTo: 0, allDay: false,
        subjectText: 'Organic Chemistry', subjectConfidence: 0.97, facultyText: 'Dr. Iyer',
        facultyConfidence: 0.95, geometryConfidence: 0.97,
        bounds: { left: 0, top: 0, right: 1, bottom: 1 },
        confidence: { text: 0.97, geometry: 0.97, day: 0.95, time: 0.95, faculty: 0.95, requiresReview: false },
        warnings: [],
      },
      {
        id: 'r2', cellId: 'c2', days: [1], timeFrom: 1, timeTo: 1, allDay: false,
        subjectText: 'Quantum Mechanics\n(Dr. Rao)', subjectConfidence: 0.96, facultyText: '',
        facultyConfidence: null, geometryConfidence: 0.96,
        bounds: { left: 0, top: 0, right: 1, bottom: 1 },
        confidence: { text: 0.96, geometry: 0.96, day: 0.95, time: 0.95, faculty: null, requiresReview: false },
        warnings: [],
      },
    ],
    warnings: [],
  };
  const result = parseDocument(other, '2026-01-05');
  assert.equal(result.week.week, 3);
  assert.equal(result.week.startDate, '2026-01-05');
  assert.deepEqual(
    result.week.events.map(event => [event.date, event.subject, event.start, event.end, event.faculty]),
    [
      ['2026-01-05', 'Organic Chemistry', '08:00', '09:00', 'Dr. Iyer'],
      ['2026-01-06', 'Quantum Mechanics', '09:15', '10:15', 'Dr. Rao'],
      ['2026-01-07', 'Organic Chemistry', '08:00', '09:00', 'Dr. Iyer'],
    ],
  );
  assert.deepEqual(validate(result.week), []);
});

test('days-as-rows layout maps rows to dates and columns to time slots', () => {
  const rows = {
    ...document,
    status: 'READY_FOR_REVIEW',
    orientation: 'days-as-rows',
    title: { text: 'Week 49', confidence: 0.97 },
    days: [0, 1].map(index => ({
      index,
      weekday: ['monday', 'tuesday'][index],
      text: `${['Monday', 'Tuesday'][index]}, 12-0${7 + index}-2026`,
      confidence: 0.9,
      cellId: `d${index}`,
      bounds: { left: 0, top: 0, right: 1, bottom: 1 },
    })),
    times: [
      { index: 0, text: '9:30 AM - 11:30 AM', confidence: 0.9, cellId: 't0', bounds: { left: 0, top: 0, right: 1, bottom: 1 } },
      { index: 1, text: '11:45 AM - 1:15 PM', confidence: 0.9, cellId: 't1', bounds: { left: 0, top: 0, right: 1, bottom: 1 } },
    ],
    cells: [{ id: 'c9', row: 1, col: 1, rowSpan: 1, colSpan: 1, role: 'SUBJECT', text: 'Full Stack', confidence: 0.95, geometryConfidence: 0.95, bounds: { left: 0, top: 0, right: 1, bottom: 1 }, quad: [] }],
    regions: [{
      id: 'r9', cellId: 'c9', days: [0, 1], timeFrom: 1, timeTo: 1, allDay: false,
      subjectText: 'Full Stack', subjectConfidence: 0.95, facultyText: 'Shivam Sir', facultyConfidence: 0.9,
      geometryConfidence: 0.95, bounds: { left: 0, top: 0, right: 1, bottom: 1 },
      confidence: { text: 0.95, geometry: 0.95, day: 0.9, time: 0.9, faculty: 0.9, requiresReview: false },
      warnings: [],
    }],
    warnings: [],
  };
  const result = parseDocument(rows, '2026-12-07');
  assert.equal(result.week.startDate, '2026-12-07');
  assert.deepEqual(
    result.week.events.map(event => [event.date, event.start, event.end, event.faculty]),
    [
      ['2026-12-07', '11:45', '13:15', 'Shivam Sir'],
      ['2026-12-08', '11:45', '13:15', 'Shivam Sir'],
    ],
  );
});

test('numeric date rows resolve as one week, including duration headers and times printed inside sessions', () => {
  const bounds = { left: 0, top: 0, right: 1, bottom: 1 };
  const region = {
    ...document.regions[0], days: [0], allDay: false, warnings: [], bounds,
    facultyText: '', subjectConfidence: 0.95,
    confidence: { text: 0.95, geometry: 0.95, day: 0.95, time: 0.95, faculty: null, requiresReview: false },
  };
  const rows = {
    ...document,
    status: 'READY_FOR_REVIEW',
    orientation: 'days-as-rows',
    days: [9, 10, 11].map((day, index) => ({
      index, weekday: null, text: `12-${String(day).padStart(2, '0')}-2026`, cellId: `d${index}`, bounds, confidence: 0.9,
    })),
    times: ['9 30 Am - 11 30 Am', '15 Mimns', '11.45 Am - 1:15 Pm', '400 Pm - 600 Prm']
      .map((text, index) => ({ index, text, cellId: `t${index}`, bounds, confidence: 0.9 })),
    regions: [
      { ...region, id: 'break', cellId: 'break', timeFrom: 1, timeTo: 1, subjectText: 'Broak' },
      { ...region, id: 'lab', cellId: 'lab', timeFrom: 2, timeTo: 2, subjectText: 'Physics Lab' },
      { ...region, id: 'interview', cellId: 'interview', days: [0, 2], timeFrom: 3, timeTo: 3,
        subjectText: 'Mock Interviews\n3:30 Pm - 4:30 Pm' },
      { ...region, id: 'design', cellId: 'design', days: [1], timeFrom: -1, timeTo: -1,
        subjectText: 'System Design\n2:45 Pm - 3:30 Pm' },
      { ...region, id: 'viva', cellId: 'viva', days: [1], timeFrom: 3, timeTo: 3,
        subjectText: 'Programming\n(VIVA)\n3:00 Fim - 4:30 Pm' },
    ],
    warnings: [],
  };
  const result = parseDocument(rows, '2026-01-05');
  assert.equal(result.week.startDate, '2026-12-07');
  assert.deepEqual(result.week.events.map(({ date, start, end, type, subject, faculty }) => [date, start, end, type, subject, faculty]), [
    ['2026-12-09', '11:30', '11:45', 'BREAK', 'Broak', ''],
    ['2026-12-09', '11:45', '13:15', 'CLASS', 'Physics Lab', ''],
      ['2026-12-09', '15:30', '16:30', 'INTERVIEW', 'Mock Interviews', ''],
      ['2026-12-10', '14:45', '15:30', 'CLASS', 'System Design', ''],
    ['2026-12-10', '15:30', '16:30', 'VIVA', 'Programming', ''],
    ['2026-12-11', '15:30', '16:30', 'INTERVIEW', 'Mock Interviews', ''],
  ]);
  assert.equal(result.review.find(item => item.type === 'BREAK').suggestions.subject, 'Break');
  assert.ok(result.review.find(item => item.type === 'INTERVIEW').requiresReview);
  assert.ok(result.review.find(item => item.type === 'VIVA').warnings.some(warning => warning.includes('suggested start')));
  assert.deepEqual(result.unresolved, []);
  assert.deepEqual(validate(result.week), []);
});

test('date parser handles the documented variants and refuses to guess silently', () => {
  assert.equal(parseDate('Monday, December 7, 2026').date, '2026-12-07');
  assert.equal(parseDate('Mon 07/12/2026').date, '2026-12-07');
  assert.equal(parseDate('07/12/2026').date, '2026-12-07');
  assert.equal(parseDate('2026-12-07').date, '2026-12-07');
  assert.equal(parseDate('7 Dec 2026').date, '2026-12-07');
  assert.equal(weekdayIndex('2026-12-07'), 0);

  const mismatch = parseDate('Tuesday, December 7, 2026');
  assert.equal(mismatch.date, '2026-12-07');
  assert.equal(mismatch.consistent, false);
  assert.ok(mismatch.warning);

  const ambiguous = parseDate('12/07/2026');
  assert.equal(ambiguous.date, '2026-07-12', 'no weekday means the day-first reading is not certain');
  assert.equal(ambiguous.ambiguousOrder, true);
  assert.ok(ambiguous.warning);
});

test('time parser resolves meridiem explicitly and flags inference', () => {
  assert.deepEqual(
    [parseTimeRange('9:30 AM -11:15 AM').start, parseTimeRange('9:30 AM -11:15 AM').end],
    ['09:30', '11:15'],
  );
  assert.deepEqual(
    [parseTimeRange('11:45 AM - 1:15 PM').start, parseTimeRange('11:45 AM - 1:15 PM').end],
    ['11:45', '13:15'],
  );
  assert.deepEqual(
    [parseTimeRange('14:00 - 15:30').start, parseTimeRange('14:00 - 15:30').end],
    ['14:00', '15:30'],
  );
  assert.deepEqual(
    [parseTimeRange('2:00 PM - 2:45 PM').start, parseTimeRange('2:00 PM - 2:45 PM').end],
    ['14:00', '14:45'],
  );
  const inferred = parseTimeRange('9:30 - 11:15');
  assert.equal(inferred.inferredMeridiem, true);
  assert.equal(inferred.confidence < 0.85, true);
  assert.ok(inferred.warning);
  assert.equal(parseTimeRange('Lunch'), null);
});

test('subject split keeps wording and never promotes a subtitle to faculty', () => {
  const english = splitSubject("English Comms\n(Arshina Ma'am)");
  assert.equal(english.subject, 'English Comms');
  assert.equal(english.faculty, "Arshina Ma'am");

  const dsa = splitSubject('DSA SESSION\n[Theory + Practice]');
  assert.equal(dsa.subject, 'DSA SESSION');
  assert.equal(dsa.subtitle, 'Theory + Practice');
  assert.equal(dsa.faculty, '');

  const viva = splitSubject('Advanced Programming with\nGO\nVIVA');
  assert.equal(viva.subject, 'Advanced Programming with GO');
  assert.equal(viva.faculty, '');

  const bracketFaculty = splitSubject('System Design\n[Harshit Sir]');
  assert.equal(bracketFaculty.faculty, 'Harshit Sir');
  assert.equal(bracketFaculty.subject, 'System Design');

  assert.equal(classifyText('Mock Interviews'), 'INTERVIEW');
  assert.equal(classifyText('LUNCH'), 'LUNCH');
  assert.equal(classifyText('REVISION'), 'REVISION');
  assert.equal(classifyText('OFF'), 'OFF');
  assert.equal(classifyText('Full Stack'), 'CLASS');
});

test('local dictionary suggests corrections without replacing recognized text', () => {
  const dictionary = new CorrectionDictionary();
  dictionary.learn('English Comms', 'subject');
  dictionary.learn("Arshina Ma'am", 'faculty');
  const suggestion = dictionary.suggest('Engllsh Camms', 'subject');
  assert.ok(suggestion);
  assert.equal(suggestion.value, 'English Comms');
  const faculty = dictionary.suggest('Arshina Maam', 'faculty');
  assert.ok(faculty);
  assert.equal(faculty.value, "Arshina Ma'am");
  assert.equal(dictionary.suggest('Quantum Mechanics', 'subject'), null, 'unknown subjects are left alone');

  const roundTrip = CorrectionDictionary.fromJSON(dictionary.toJSON());
  assert.equal(roundTrip.suggest('Engllsh Camms', 'subject').value, 'English Comms');
});

test('validation rejects overlaps, duplicates, bad times and faculty-only entries', () => {
  const week = parsed().week;
  const broken = { ...week, events: week.events.map(event => ({ ...event })) };
  broken.events[0].end = '13:00';
  assert.ok(validate(broken).some(message => message.includes('Overlapping')));
  broken.events[0].start = '25:00';
  assert.ok(validate(broken).some(message => message.includes('invalid start')));
  const duplicate = { ...week, events: [...week.events, { ...week.events[0], id: 'duplicate' }] };
  assert.ok(validate(duplicate).some(message => message.includes('Duplicate')));
  const facultyOnly = { ...week, events: [...week.events, { ...week.events[0], id: 'fac', subject: 'Rohit Sir', type: 'CLASS' }] };
  assert.ok(validate(facultyOnly).some(message => message.includes('faculty name')));
});

test('unreadable and unsupported documents never produce a savable week', () => {
  const unreadable = parseDocument({ ...document, cells: [], regions: [], status: 'UNREADABLE_IMAGE' }, '2026-12-07');
  assert.equal(unreadable.status, 'UNREADABLE_IMAGE');
  assert.equal(unreadable.week.events.length, 0);
  assert.equal(evaluateImport(unreadable).status, 'UNREADABLE_IMAGE');

  const unsupported = parseDocument({ ...document, days: [], times: [], regions: [], status: 'UNSUPPORTED_LAYOUT' }, '2026-12-07');
  assert.equal(unsupported.status, 'UNSUPPORTED_LAYOUT');
  assert.equal(unsupported.week.events.length, 0);

  const uncertain = parseDocument(
    {
      ...document,
      status: 'READY_FOR_REVIEW',
      regions: [{
        ...document.regions[0],
        confidence: { text: 0.4, geometry: 0.4, day: 0.4, time: 0.4, faculty: null, requiresReview: true },
        subjectConfidence: 0.4,
        warnings: ['Low confidence reading.'],
      }],
    },
    '2026-12-07',
  );
  assert.equal(uncertain.status, 'NEEDS_CORRECTION');
  assert.equal(evaluateImport(uncertain).status, 'NEEDS_CORRECTION');
  assert.ok(uncertain.review.every(item => item.requiresReview));
});

test('a region without a readable time is reported, never silently dropped', () => {
  const broken = {
    ...document,
    times: document.times.map((time, index) => (index === 0 ? { ...time, text: '?' } : time)),
  };
  const result = parseDocument(broken, '2026-12-07');
  assert.ok(result.unresolved.length > 0);
  assert.ok(result.unresolved.every(region => region.reason.length > 0 && region.quad.length === 4));
  assert.ok(result.warnings.some(message => message.includes('could not be read')));
});

test('parseNanoDocument maps Gemini Nano JSON output into a reviewable week', () => {
  const dictionary = new CorrectionDictionary();
  dictionary.learn('English Comms', 'subject');
  const raw = '```json\n' + JSON.stringify({
    week: 19,
    startDate: '2026-12-07',
    events: [
      { date: '2026-12-07', start: '9:30 AM', end: '11:15 AM', subject: 'Engllsh Camms', faculty: 'Arshina', type: 'CLASS' },
      { date: 'Tuesday', start: '13:15', end: '14:00', subject: 'LUNCH', faculty: '', type: 'LUNCH' },
      { date: '2026-12-12', start: '', end: '', subject: 'Revision Day', faculty: '', type: 'REVISION' },
      { date: '2026-12-08', start: 'bad', end: '10:00', subject: 'Broken Slot', faculty: '', type: 'CLASS' },
    ],
  }) + '\n```';

  const result = parseNanoDocument(raw, '2026-12-07', dictionary);
  assert.equal(result.engine, 'gemini-nano');
  assert.equal(result.week.week, 19);
  assert.equal(result.week.events.length, 3);
  assert.deepEqual(validate(result.week), []);
  assert.equal(result.week.events[0].start, '09:30');
  assert.equal(result.review[0].requiresReview, true);
  assert.equal(result.review[0].suggestions.subject, 'English Comms');
  assert.equal(result.week.events[1].date, '2026-12-08');
  assert.equal(result.review[1].requiresReview, true);
  assert.equal(result.week.events[2].type, 'REVISION');
  assert.equal(result.unresolved.length, 1);
  assert.throws(() => parseNanoDocument('not json', '2026-12-07'), /JSON/);
});
