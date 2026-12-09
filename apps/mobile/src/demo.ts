import { classify, monday, shift, type Event, type Week } from './schedule';

/** An explicit, fictional preview that is never saved or scheduled. */
export function demoWeek(startDate = monday()): Week {
  const events: Event[] = [];
  const add = (day: number, subject: string, faculty: string, start: string, end: string) => {
    events.push({
      id: `demo-${day}-${events.length}`,
      date: shift(startDate, day),
      subject,
      faculty,
      start,
      end,
      type: classify(subject),
    });
  };

  for (let day = 0; day < 5; day++) {
    add(day, day % 2 === 0 ? 'Computer Science' : 'Mathematics', '', '09:00', '10:15');
    add(day, 'Project Workshop', '', '10:45', '12:00');
    add(day, 'Lunch', '', '12:00', '13:00');
    if (day !== 0) add(day, day % 2 === 0 ? 'Design Studio' : 'Study Skills', '', '13:00', '14:15');
  }
  add(5, 'Revision', '', '00:00', '23:59');
  add(6, 'Off', '', '00:00', '23:59');
  return { week: 1, startDate, events };
}
