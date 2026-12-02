// Builds a sample backup file (sample winter courses and tasks) for local testing.
import { writeFileSync } from 'node:fs';
import { AREA_IDS, DEFAULT_AREAS, DEFAULT_BREAKS, DEFAULT_ROUTINES, DEFAULT_SETTINGS, DEFAULT_TERMS } from '../src/core/defaults';
import { COURSES, MEETINGS, task } from './fixtures';

const tasks = [
  task({ id: 't-paper', title: 'Final paper', course_id: 'econ', due_date: '2027-01-22', size: 'XL', pages: 8, area_id: AREA_IDS.academics }),
  task({ id: 't-hw', title: 'Homework 2', course_id: 'math', due_date: '2027-01-15', due_min: 23 * 60 + 59, area_id: AREA_IDS.academics }),
  task({ id: 't-essay', title: 'Essay 1: response to the reading', course_id: 'mgt', due_date: '2027-01-13', area_id: AREA_IDS.academics }),
  task({ id: 't-read', title: 'Reading ch. 1-3', type: 'reading', pages: 45, course_id: 'hieu', due_date: '2027-01-12', area_id: AREA_IDS.academics }),
  task({ id: 't-quiz', title: 'Week 2 quiz', type: 'quiz', course_id: 'hieu', due_date: '2027-01-14', area_id: AREA_IDS.academics }),
  task({ id: 't-lsat', title: 'Enroll for the February LSAT', type: 'task', due_date: '2027-01-20', area_id: AREA_IDS.career }),
  task({ id: 't-art', title: 'Guardian article on housing', type: 'writing', due_date: '2027-01-19', area_id: AREA_IDS.writing }),
  task({ id: 't-groc', title: 'Buy groceries', type: 'errand', due_date: '2027-01-12', area_id: AREA_IDS.home }),
  task({ id: 't-mid', title: 'MATH 10C Midterm 1', type: 'exam', course_id: 'math', due_date: '2027-02-01', due_min: 10 * 60, area_id: AREA_IDS.academics }),
  task({ id: 't-done', title: 'Syllabus quiz', type: 'quiz', course_id: 'econ', due_date: '2027-01-08', status: 'done', done_at: '2027-01-08T19:00:00Z', took: 'less' }),
];
const exam = { id: 'e-mid', title: 'MATH 10C Midterm 1', calendar: 'key', date: '2027-02-01', start_min: 600, end_min: 650, source: 'manual', course_id: 'math', location: 'CENTR 101' };
const appt = { id: 'e-adv', title: 'Advisor meeting', calendar: 'key', date: '2027-01-12', start_min: 13 * 60 + 30, end_min: 14 * 60 + 30, source: 'manual', area_id: AREA_IDS.academics };

const data = {
  areas: DEFAULT_AREAS, terms: DEFAULT_TERMS, courses: COURSES, meetings: MEETINGS,
  events: [...DEFAULT_BREAKS, exam, appt], tasks, routines: DEFAULT_ROUTINES, commitments: [], plans: [],
  settings: [{ id: 'settings', data: DEFAULT_SETTINGS }],
};
writeFileSync(process.argv[2], JSON.stringify({ app: 'winter-planner', version: 1, data }, null, 2));
