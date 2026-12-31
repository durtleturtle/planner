// The nightly news brief: read your sources' feeds, group articles about the same story, and
// turn each group into one card (headline, short summary, key points, who covered it).
// Pure functions: the cloud job (scripts/brief.ts) fetches and stores, the app only reads.

export interface BriefSource {
  name: string;
  url: string; // an RSS or Atom feed
  topic: string; // e.g. "NFL", "Law"
}

export interface BriefSettings {
  enabled: boolean;
  at: number; // minutes after midnight
  notify: boolean;
  sources: BriefSource[];
  perTopic: number; // most stories per topic
  maxStories: number; // most stories in all
  hours: number; // only articles from the last … hours
}

export interface Article {
  source: string;
  topic: string;
  title: string;
  link: string;
  summary: string;
  published: number | null; // ms
}

export interface BriefStory {
  id: string;
  topic: string;
  headline: string;
  summary: string;
  bullets: string[];
  why?: string | null; // why it matters (written summaries only)
  simple?: string | null; // plain-language version (written summaries only)
  sides?: string | null; // how the outlets differ, when they do (written summaries only)
  articles: { source: string; title: string; link: string; published: number | null }[];
  sources: number; // distinct outlets
  newest: number | null;
}

export interface Brief {
  v: 1;
  day: string; // YYYY-MM-DD
  generated: string; // ISO
  topics: string[];
  stories: BriefStory[];
  sourceCount: number; // feeds that returned something
  written: boolean; // summaries written by Claude (else taken from the feeds)
  failed?: string[]; // feeds that couldn't be read
}

export const STARTER_SOURCES: BriefSource[] = [
  { name: 'ESPN', url: 'https://www.espn.com/espn/rss/nfl/news', topic: 'NFL' },
  { name: 'SCOTUSblog', url: 'https://www.scotusblog.com/feed/', topic: 'Law' },
  { name: 'FTC', url: 'https://www.ftc.gov/feeds/press-release-competition.xml', topic: 'Antitrust' },
];

export const BRIEF_DEFAULTS: BriefSettings = {
  enabled: true,
  at: 21 * 60,
  notify: true,
  sources: STARTER_SOURCES,
  perTopic: 4,
  maxStories: 15,
  hours: 26,
};

/* ---------------- reading feeds ---------------- */

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
  mdash: '—', ndash: '–', hellip: '…', copy: '©', reg: '®', trade: '™', eacute: 'é', egrave: 'è', aacute: 'á',
  oacute: 'ó', iacute: 'í', uacute: 'ú', ntilde: 'ñ', ccedil: 'ç', uuml: 'ü', ouml: 'ö', auml: 'ä',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const unCdata = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');

/** Plain text from feed HTML: tags out, entities decoded (twice, for escaped HTML), spaces tidied. */
export function plainText(s: string): string {
  let t = decodeEntities(unCdata(s));
  t = t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
  t = decodeEntities(t);
  return t.replace(/\s+/g, ' ').trim();
}

function tag(block: string, names: string[]): string | null {
  for (const n of names) {
    const re = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i');
    const m = re.exec(block);
    if (m && m[1].trim()) return m[1];
  }
  return null;
}

function atomLink(block: string): string | null {
  const links = [...block.matchAll(/<link\b([^>]*?)\/?>/gi)].map((m) => m[1]);
  const pick = links.find((a) => /rel=["']alternate["']/i.test(a)) ?? links.find((a) => !/rel=/i.test(a)) ?? links[0];
  const href = pick && /href=["']([^"']+)["']/i.exec(pick);
  return href ? decodeEntities(href[1]) : null;
}

/** Articles from an RSS 2.0 or Atom feed. */
export function parseFeed(xml: string, source: BriefSource): Article[] {
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? [];
  const out: Article[] = [];
  for (const it of items) {
    const title = plainText(tag(it, ['title']) ?? '');
    const rssLink = tag(it, ['link']);
    const link = (rssLink && plainText(rssLink)) || atomLink(it) || plainText(tag(it, ['guid']) ?? '');
    if (!title || !/^https?:\/\//.test(link)) continue;
    // The first field with real text (some feeds put only a picture in the description).
    let summary = '';
    for (const f of ['description', 'summary', 'content:encoded', 'content']) {
      summary = plainText(tag(it, [f]) ?? '');
      if (summary.length > 20) break;
    }
    if (summary.length > 600) summary = summary.slice(0, 600).replace(/\s+\S*$/, '') + '…';
    const when = tag(it, ['pubDate', 'published', 'updated', 'dc:date']);
    const t = when ? Date.parse(plainText(when)) : NaN;
    out.push({ source: source.name, topic: source.topic, title, link, summary, published: Number.isFinite(t) ? t : null });
  }
  return out;
}

/* ---------------- grouping into stories ---------------- */

const STOP = new Set(
  ('the a an and or but of in on at to for from with by as is are was were be been it its this that these those his her ' +
    'their our your after before over into out up down new says said say will would could can may about than then they he she ' +
    'we you who what when where why how not no more most just also amid vs via report reports week year day today why what').split(' '),
);

export function titleWords(title: string): Set<string> {
  const words = title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/'s\b/g, '').split(/[^a-z0-9]+/);
  const out = new Set<string>();
  for (const w of words) {
    if (w.length < 3 || STOP.has(w)) continue;
    out.add(w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
  }
  return out;
}

function shared(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
}

/** Two titles are about the same story when they share enough distinctive words. */
export function sameStory(a: Set<string>, b: Set<string>): boolean {
  const n = shared(a, b);
  if (n >= 3) return true;
  const union = a.size + b.size - n;
  return n >= 2 && union > 0 && n / union >= 0.3;
}

function firstSentences(s: string, max = 280): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return end > 80 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
}

function storyId(a: Article): string {
  let h = 0;
  for (const ch of a.link) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return 's' + (h >>> 0).toString(36);
}

/** Group articles into stories and pick the brief's stories. */
export function buildStories(articles: Article[], s: Pick<BriefSettings, 'perTopic' | 'maxStories' | 'hours'>, nowMs: number, topicOrder: string[]): BriefStory[] {
  const since = nowMs - s.hours * 3600_000;
  // Same link from two feeds counts once.
  const seen = new Set<string>();
  const recent = articles
    .filter((a) => (a.published == null || (a.published >= since && a.published <= nowMs + 3600_000)))
    .filter((a) => (seen.has(a.link) ? false : (seen.add(a.link), true)))
    .sort((a, b) => (b.published ?? 0) - (a.published ?? 0));

  const groups: { arts: Article[]; words: Set<string>[] }[] = [];
  for (const a of recent) {
    const w = titleWords(a.title);
    const g = groups.find((x) => x.words.some((y) => sameStory(w, y)));
    if (g) {
      g.arts.push(a);
      g.words.push(w);
    } else groups.push({ arts: [a], words: [w] });
  }

  const stories: BriefStory[] = groups.map((g) => {
    // The most typical title (shares the most words with the rest) heads the story.
    const scores = g.words.map((w, i) => g.words.reduce((n, y, j) => n + (i === j ? 0 : shared(w, y)), 0));
    const lead = g.arts[scores.indexOf(Math.max(...scores))];
    const topicCount = new Map<string, number>();
    for (const a of g.arts) topicCount.set(a.topic, (topicCount.get(a.topic) ?? 0) + 1);
    const topic = [...topicCount.entries()].sort((x, y) => y[1] - x[1] || topicOrder.indexOf(x[0]) - topicOrder.indexOf(y[0]))[0][0];
    const bestSummary = [lead, ...g.arts].map((a) => a.summary).find((x) => x.length > 40) ?? lead.summary;
    const others = g.arts.filter((a) => a !== lead).map((a) => a.title);
    return {
      id: storyId(lead),
      topic,
      headline: lead.title,
      summary: firstSentences(bestSummary),
      bullets: [...new Set(others)].slice(0, 3),
      articles: g.arts.map((a) => ({ source: a.source, title: a.title, link: a.link, published: a.published })),
      sources: new Set(g.arts.map((a) => a.source)).size,
      newest: Math.max(...g.arts.map((a) => a.published ?? 0)) || null,
    };
  });

  // More outlets first (a bigger story), then the newest.
  stories.sort((a, b) => b.sources - a.sources || b.articles.length - a.articles.length || (b.newest ?? 0) - (a.newest ?? 0));
  const perTopic = new Map<string, number>();
  const picked: BriefStory[] = [];
  for (const st of stories) {
    const n = perTopic.get(st.topic) ?? 0;
    if (n >= s.perTopic) continue;
    perTopic.set(st.topic, n + 1);
    picked.push(st);
    if (picked.length >= s.maxStories) break;
  }
  // Shown topic by topic, in the order of your sources.
  const rank = (t: string) => (topicOrder.indexOf(t) === -1 ? 99 : topicOrder.indexOf(t));
  return picked.sort((a, b) => rank(a.topic) - rank(b.topic));
}

export function topicsOf(sources: BriefSource[]): string[] {
  return [...new Set(sources.map((x) => x.topic.trim() || 'News'))];
}

/* ---------------- written summaries (optional, Claude) ---------------- */

export interface Written {
  id: string;
  headline: string;
  summary: string;
  bullets: string[];
  why?: string | null;
  simple?: string | null;
  sides?: string | null;
}

export function summaryPrompt(stories: BriefStory[], articles: Article[]): string {
  const byLink = new Map(articles.map((a) => [a.link, a]));
  const payload = stories.map((s) => ({
    id: s.id,
    topic: s.topic,
    articles: s.articles.map((a) => ({ source: a.source, title: a.title, text: byLink.get(a.link)?.summary ?? '' })),
  }));
  return [
    'You write a calm, neutral evening news brief. For each story below, using ONLY the article titles and text given',
    '(never add facts, numbers, names or quotes that are not in them), write:',
    '- "headline": a plain, specific headline, at most 12 words, no clickbait',
    '- "summary": one or two sentences saying what happened',
    '- "bullets": two to four short key points (each under 20 words)',
    '- "why": one sentence on why it matters, or null if the text does not say',
    '- "simple": two or three sentences explaining it to someone new to the topic',
    '- "sides": if the outlets frame it differently, one or two sentences on how; otherwise null',
    'Paraphrase; do not copy sentences from the articles. Reply with only a JSON array of objects with "id" and those fields.',
    '',
    JSON.stringify(payload),
  ].join('\n');
}

/** Merge Claude's JSON reply into the stories; anything malformed keeps the feed text. */
export function applyWritten(stories: BriefStory[], reply: string): { stories: BriefStory[]; used: number } {
  const m = /\[[\s\S]*\]/.exec(reply);
  if (!m) return { stories, used: 0 };
  let rows: Written[];
  try {
    rows = JSON.parse(m[0]);
  } catch {
    return { stories, used: 0 };
  }
  const byId = new Map(rows.filter((r) => r && typeof r.id === 'string').map((r) => [r.id, r]));
  let used = 0;
  const str = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : null);
  const out = stories.map((s) => {
    const w = byId.get(s.id);
    if (!w || !str(w.headline) || !str(w.summary)) return s;
    used++;
    return {
      ...s,
      headline: str(w.headline)!,
      summary: str(w.summary)!,
      bullets: Array.isArray(w.bullets) ? w.bullets.map(str).filter((x): x is string => !!x).slice(0, 4) : s.bullets,
      why: str(w.why),
      simple: str(w.simple),
      sides: str(w.sides),
    };
  });
  return { stories: out, used };
}

/* ---------------- the notification ---------------- */

export function briefMessage(b: Brief): { title: string; body: string } {
  if (!b.stories.length) return { title: 'Your brief', body: 'Quiet night: nothing new from your sources.' };
  const n = b.stories.length;
  return { title: `Your brief · ${n} ${n === 1 ? 'story' : 'stories'}`, body: b.stories.slice(0, 2).map((s) => s.headline).join(' · ') };
}

/** Made-up stories for the test drive. */
export const SAMPLE_BRIEF: Brief = {
  v: 1,
  day: '2027-01-05',
  generated: '2027-01-05T21:07:00-08:00',
  topics: ['NFL', 'Law', 'Antitrust'],
  sourceCount: 3,
  written: true,
  stories: [
    {
      id: 'demo1', topic: 'NFL', headline: 'Sample: Team announces new head coach search committee',
      summary: 'A made-up story for the test drive. The team says the search will start after the season ends.',
      bullets: ['Committee of four, led by the general manager', 'Interviews expected in mid-January', 'Owner says no candidate is ruled out'],
      why: 'The choice shapes next season’s roster plans.', simple: 'The team is picking a new coach and has named who will choose.', sides: 'One outlet focuses on the owner, another on the timeline.',
      articles: [
        { source: 'Example Sports', title: 'Team forms coach search committee', link: 'https://example.com/a', published: null },
        { source: 'Example News', title: 'Search committee named for coach hunt', link: 'https://example.com/b', published: null },
      ],
      sources: 2, newest: null,
    },
    {
      id: 'demo2', topic: 'Law', headline: 'Sample: Court agrees to hear a contract dispute',
      summary: 'A made-up story for the test drive about a court taking up a case.', bullets: [], why: null, simple: null, sides: null,
      articles: [{ source: 'Example Law', title: 'Court takes up contract case', link: 'https://example.com/c', published: null }],
      sources: 1, newest: null,
    },
    {
      id: 'demo3', topic: 'Antitrust', headline: 'Sample: Regulator blocks a merger of two suppliers',
      summary: 'A made-up story: the regulator says the deal would raise prices.', bullets: ['Deal would have joined the two largest suppliers'], why: 'Shows how closely mergers are being checked.', simple: null, sides: null,
      articles: [{ source: 'Example Gov', title: 'Merger blocked', link: 'https://example.com/d', published: null }],
      sources: 1, newest: null,
    },
  ],
};
