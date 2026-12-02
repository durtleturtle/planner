import type { ColorName, Course } from './types';

/**
 * Text before a colon is shown as a highlighted tag, like the Google Calendar
 * extension: "ECON 181: Essay 2" → tag "ECON 181", title "Essay 2".
 * Only short prefixes count, so a sentence with a colon in it is left alone.
 */
export function splitTag(title: string): { tag: string | null; rest: string } {
  const m = /^\s*([^:]{1,32}?)\s*:\s+(.+)$/.exec(title);
  if (!m || /^\d{1,2}$/.test(m[1])) return { tag: null, rest: title }; // "10: 30" isn't a tag
  return { tag: m[1], rest: m[2] };
}

/** Identifier colors for courses, in the order new courses get them. Purple is the class color, so it's last. */
export const COURSE_PALETTE: ColorName[] = ['blue', 'orange', 'green', 'pink', 'teal', 'yellow', 'red', 'brown', 'gray', 'purple'];

/** Each course's identifier color: the one you picked, or the next unused one. */
export function courseColors(courses: Course[]): Map<string, ColorName> {
  const out = new Map<string, ColorName>();
  const byTerm = new Map<string, Course[]>();
  for (const c of courses) {
    if (c.deleted) continue;
    if (c.color) out.set(c.id, c.color);
    else {
      if (!byTerm.has(c.term)) byTerm.set(c.term, []);
      byTerm.get(c.term)!.push(c);
    }
  }
  for (const [term, list] of byTerm) {
    const taken = new Set(courses.filter((c) => c.term === term && c.color).map((c) => c.color!));
    const free = COURSE_PALETTE.filter((p) => !taken.has(p));
    list.sort((a, b) => a.code.localeCompare(b.code)).forEach((c, i) => out.set(c.id, free[i % free.length] ?? 'gray'));
  }
  return out;
}

/** First palette color not used by another course in the same quarter. */
export function nextCourseColor(courses: Course[], term: string): ColorName {
  const used = new Set(courseColors(courses.filter((c) => c.term === term)).values());
  return COURSE_PALETTE.find((p) => !used.has(p)) ?? 'gray';
}
