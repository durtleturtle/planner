import { describe, expect, it } from 'vitest';
import { organizeIcs, parseIcs } from '../src/core/ics';
import { DEFAULT_TERMS } from '../src/core/defaults';

const ics = (events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n');
const ev = (lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n');

describe('calendar file import', () => {
  it('reads repeating classes, merges days, and finds finals', () => {
    const text = ics([
      ev(['SUMMARY:ECON 120 LE', 'DTSTART;TZID=America/Los_Angeles:20270105T080000', 'DTEND;TZID=America/Los_Angeles:20270105T092000',
        'RRULE:FREQ=WEEKLY;UNTIL=20270312T235959Z;BYDAY=TU,TH', 'LOCATION:SOLIS 107', 'DESCRIPTION:Instructor: Grigoryan\\, Aram']),
      ev(['SUMMARY:ECON 120 DI', 'DTSTART;TZID=America/Los_Angeles:20270105T170000', 'DTEND;TZID=America/Los_Angeles:20270105T175000',
        'RRULE:FREQ=WEEKLY;COUNT=10', 'LOCATION:CENTR 214']),
      ev(['SUMMARY:HIST 150 SE', 'DTSTART:20270104T210000Z', 'DTEND:20270104T235000Z', 'RRULE:FREQ=WEEKLY;BYDAY=MO',
        'LOCATION:RWAC 0', 'DESCRIPTION:Professor: Mark Hanna']),
      ev(['SUMMARY:ECON 120 FI', 'DTSTART;TZID=America/Los_Angeles:20270316T080000', 'DTEND;TZID=America/Los_Angeles:20270316T105900',
        'LOCATION:TBA']),
      ev(['SUMMARY:Dentist', 'DTSTART;TZID=America/Los_Angeles:20270120T100000', 'DTEND;TZID=America/Los_Angeles:20270120T110000']),
      ev(['SUMMARY:Spring break trip', 'DTSTART;VALUE=DATE:20270322', 'DTEND;VALUE=DATE:20270325']),
    ]);
    const r = organizeIcs(parseIcs(text), DEFAULT_TERMS);
    expect(r.courses.map((c) => c.code)).toEqual(['ECON 120', 'HIST 150']);
    const econ = r.courses[0];
    expect(econ.term).toBe('Winter 2027');
    expect(econ.instructor).toBe('Grigoryan, Aram');
    expect(econ.meetings).toEqual([
      { kind: 'Lecture', days: ['Tue', 'Thu'], start_min: 480, end_min: 560, location: 'SOLIS 107' },
      { kind: 'Discussion', days: ['Tue'], start_min: 1020, end_min: 1070, location: 'CENTR 214' },
    ]);
    // UTC times converted to Pacific: 21:00Z on Jan 4 = 1:00 pm.
    expect(r.courses[1].meetings[0]).toMatchObject({ kind: 'Seminar', days: ['Mon'], start_min: 780, end_min: 950 });
    expect(r.courses[1].instructor).toBe('Mark Hanna');
    expect(r.exams).toEqual([
      { code: 'ECON 120', kind: 'final', title: 'Final exam', date: '2027-03-16', start_min: 480, end_min: 659, location: 'TBA' },
    ]);
    expect(r.others.map((o) => o.title)).toEqual(['Dentist', 'Spring break trip']);
    expect(r.others[1].endDate).toBe('2027-03-24');
  });

  it('turns one-event-per-week exports into weekly meetings', () => {
    const weeks = [5, 12, 19, 26].map((d) => ev([
      'SUMMARY:MGMT 140 - Lecture', `DTSTART;TZID=America/Los_Angeles:202701${String(d).padStart(2, '0')}T093000`,
      `DTEND;TZID=America/Los_Angeles:202701${String(d).padStart(2, '0')}T105000`, 'LOCATION:WFH 1N108',
    ]));
    const thu = [7, 14, 21, 28].map((d) => ev([
      'SUMMARY:MGMT 140 - Lecture', `DTSTART;TZID=America/Los_Angeles:202701${String(d).padStart(2, '0')}T093000`,
      `DTEND;TZID=America/Los_Angeles:202701${String(d).padStart(2, '0')}T105000`, 'LOCATION:WFH 1N108',
    ]));
    const r = organizeIcs(parseIcs(ics([...weeks, ...thu])), DEFAULT_TERMS);
    expect(r.courses).toHaveLength(1);
    expect(r.courses[0].meetings).toEqual([{ kind: 'Lecture', days: ['Tue', 'Thu'], start_min: 570, end_min: 650, location: 'WFH 1N108' }]);
    expect(r.others).toHaveLength(0);
  });

  it('handles folded lines', () => {
    const text = ics([ev(['SUMMARY:ECON 130 LE', 'DTSTART;TZID=America/Los_Angeles:20270105T123000',
      'DTEND;TZID=America/Los_Angeles:20270105T135000', 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH', 'LOCATION:Hall A', ' 115'])]);
    expect(organizeIcs(parseIcs(text), DEFAULT_TERMS).courses[0].meetings[0].location).toBe('Hall A115');
  });
});
