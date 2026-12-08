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

test('noon transition with only one meridiem',()=>{
  assert.equal(parseTimeRange('11:45 - 12:30 PM').start,'11:45');
  assert.equal(parseTimeRange('11:45 AM - 12:30').end,'12:30');
});
test('five-day image transcription preserves all 31 timed entries and room',()=>{
  const {parseDocument}=require('../.test-build/timetable/parser.js');
  const {validateWeek}=require('../.test-build/timetable/validation.js');
  const bounds={left:0,top:0,right:1,bottom:1};
  const confidence={text:0.99,geometry:0.99,day:0.99,time:0.99,faculty:null,requiresReview:false};
  const cell=(id,row,col,text)=>({id,row,col,rowSpan:1,colSpan:1,role:'SUBJECT',text,confidence:0.99,geometryConfidence:0.99,bounds,quad:[]});
  const days=['Mon','Tue','Wed','Thu','Fri'].map((name,index)=>({index,weekday:name,text:name+', Dec '+(7+index)+', 26',confidence:0.99,cellId:'d'+index,bounds}));
  const times=['09:30 AM - 11:30 AM','11:30 AM - 11:45 AM','11:45 AM - 01:15 PM','01:15 PM - 02:00 PM','02:00 PM - 04:00 PM','03:30 PM - 06:00 PM'].map((text,index)=>({index,text,confidence:0.99,cellId:'t'+index,bounds}));
  const cells=[cell('roomLabel',2,0,'ROOM'),...days.map(d=>cell(d.cellId,1,d.index+1,d.text)),...days.map(d=>cell('room'+d.index,2,d.index+1,'RC'))];
  const regions=[];
  const add=(day,time,subjectText)=>{
    const id='s'+day+'-'+time;
    cells.push(cell(id,time+3,day+1,subjectText));
    regions.push({id,cellId:id,days:[day],timeFrom:time,timeTo:time,allDay:false,subjectText,subjectConfidence:0.99,facultyText:'',facultyConfidence:null,geometryConfidence:0.99,bounds,confidence,warnings:[]});
  };
  for(let i=0;i<5;i++){
    add(i,0,i===0?'Mathematics for AI/ML - II\n(Manvish Sir)':'DSA\n[Theory + Practice]\n(Biplove Sir)');
    add(i,1,'BREAK\n11:30 AM - 11:45 AM');
    add(i,2,i===0?'Introduction to AI Applications & GenAI Systems\n(Sanat Sir)':i===1?"English Comms\n(Arshina Ma'am)\n11:45 AM - 12:30 PM\nSystem Design\n[Harshit Sir]\n12:30 PM - 01:15 PM":'Full Stack\n[Shivam]');
    add(i,3,'LUNCH\n01:15 PM - 02:00 PM');
    add(i,4,i===0?"Fundamental of Data Science\n(Apoorva Ma'am)":i===1?'Full Stack\n[Shivam]\n02:00 PM - 03:30 PM':i===3?'System Design\n[Harshit Sir]\n02:00 PM - 03:30 PM':'DBMS\n(Rohit Sir)\n02:00 PM - 03:30 PM');
    add(i,5,i===0?'Self - Study\n04:00 PM - 06:00 PM':i===1?'Advanced Programming with GO\nVIVA\n03:30 PM - 04:30 PM':'Mock Interviews\n03:30 PM - 04:30 PM');
  }
  const doc={schemaVersion:2,status:'READY_FOR_REVIEW',engine:'transcribed-fixture',modelVariant:'small',orientation:'days-as-columns',passes:1,rescannedCells:0,source:{width:1,height:1},quality:{warnings:[]},timings:{},title:{text:'Week-19'},warnings:[],days,times,cells,regions};
  const result=parseDocument(doc,'2026-12-07');
  assert.equal(result.week.events.length,31);
  assert.deepEqual(validateWeek(result.week),[]);
  assert.equal(result.unresolved.length,0);
  assert.equal(result.week.events.filter(e=>e.room==='RC').length,31);
  const tue=result.week.events.filter(e=>e.date==='2026-12-08');
  assert.equal(tue.length,7);
  assert.deepEqual(tue.slice(2,4).map(e=>[e.subject,e.faculty,e.start,e.end]),[
    ['English Comms',"Arshina Ma'am",'11:45','12:30'],['System Design','Harshit Sir','12:30','13:15']
  ]);
  assert.equal(result.week.events.find(e=>e.subject==='Self - Study').start,'16:00');
});
