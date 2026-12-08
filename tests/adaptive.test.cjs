const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseDate}=require('../.test-build/timetable/dateParser.js');
const {parseTimeRange,splitInlineSessions,extractInlineTime}=require('../.test-build/timetable/timeParser.js');
test('abbreviated dates and morning ranges',()=>{
  assert.equal(parseDate('Mon, Dec 7, 26').date,'2026-12-07');
  assert.equal(parseDate('07-12-26').date,'2026-12-07');
  assert.equal(parseDate('Tue').weekday,1);
  assert.equal(parseTimeRange('09:00 - 10:00').end,'10:00');
});
test('split two explicitly timed sessions',()=>{
  const raw="English Comms\n(Arshina Ma'am)\n11:45 AM - 12:30 PM\nSystem Design\n[Harshit Sir]\n12:30 PM - 01:15 PM";
  const parts=splitInlineSessions(raw);
  assert.equal(parts.length,2);
  assert.deepEqual(parts.map(p=>extractInlineTime(p).range.start),['11:45','12:30']);
  assert.deepEqual(parts.map(p=>extractInlineTime(p).range.end),['12:30','13:15']);
  assert.equal(splitInlineSessions('Math\n9:00 AM - 10:00 AM\n10:00 AM - 11:00 AM'),null);
});
