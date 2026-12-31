import { describe, expect, it } from 'vitest';
import { applyWritten, briefMessage, buildStories, parseFeed, plainText, sameStory, titleWords, type Article } from '../src/core/brief';

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Example Sports</title>
<item><title><![CDATA[Browns name Smith offensive coordinator]]></title><link>https://example.com/1</link>
<description>&lt;p&gt;The Browns hired Jane Smith &amp;amp; her staff on Tuesday.&lt;/p&gt;</description><pubDate>Tue, 05 Jan 2027 18:00:00 GMT</pubDate></item>
<item><title>Old story</title><link>https://example.com/old</link><description>Ancient.</description><pubDate>Tue, 29 Dec 2026 18:00:00 GMT</pubDate></item>
<item><title>No link</title></item>
</channel></rss>`;

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Example News</title>
<entry><title type="html">Smith hired as Browns offensive coordinator</title><link rel="alternate" href="https://example.org/a?x=1&amp;y=2"/>
<summary>Cleveland’s new coordinator Jane Smith comes from the college ranks.</summary><updated>2027-01-05T20:00:00Z</updated></entry>
<entry><title>Picture only</title><link href="https://example.org/p"/><summary type="html">&lt;img src="x.jpg"&gt;</summary><content type="html">Real text lives in the content field here.</content></entry>
<entry><title>Court hears merger challenge</title><link href="https://example.org/b"/><content type="html">&lt;b&gt;Judges&lt;/b&gt; heard arguments.</content><published>2027-01-05T15:00:00Z</published></entry>
</feed>`;

const NOW = Date.parse('2027-01-06T05:00:00Z'); // 21:00 Pacific on 5 Jan

describe('news brief', () => {
  it('reads RSS and Atom, skipping items without a link and tidying text', () => {
    const r = parseFeed(RSS, { name: 'Example Sports', url: '', topic: 'NFL' });
    expect(r.map((a) => a.title)).toEqual(['Browns name Smith offensive coordinator', 'Old story']);
    expect(r[0].summary).toBe('The Browns hired Jane Smith & her staff on Tuesday.');
    expect(r[0].published).toBe(Date.parse('2027-01-05T18:00:00Z'));
    const a = parseFeed(ATOM, { name: 'Example News', url: '', topic: 'NFL' });
    expect(a[0].link).toBe('https://example.org/a?x=1&y=2');
    expect(a[1].summary).toBe('Real text lives in the content field here.');
    expect(a[2].summary).toBe('Judges heard arguments.');
    expect(plainText('A &#8217; B &#x2014; C')).toBe('A ’ B — C');
  });

  it('groups articles about the same story across outlets, drops old ones, ranks bigger stories first', () => {
    const arts: Article[] = [
      ...parseFeed(RSS, { name: 'Example Sports', url: '', topic: 'NFL' }),
      ...parseFeed(ATOM, { name: 'Example News', url: '', topic: 'NFL' }),
    ];
    const stories = buildStories(arts, { perTopic: 4, maxStories: 10, hours: 26 }, NOW, ['NFL']);
    expect(stories).toHaveLength(3); // undated articles are kept
    expect(stories[0].sources).toBe(2);
    expect(stories[0].articles.map((x) => x.source).sort()).toEqual(['Example News', 'Example Sports']);
    expect(stories[0].bullets).toHaveLength(1);
    expect(stories.some((s) => s.headline === 'Old story')).toBe(false);
  });

  it('keeps unrelated titles apart', () => {
    expect(sameStory(titleWords('Browns name Smith offensive coordinator'), titleWords('Chiefs beat Raiders in overtime'))).toBe(false);
    expect(sameStory(titleWords('FTC sues to block grocery merger'), titleWords('FTC lawsuit seeks to block grocery merger'))).toBe(true);
  });

  it('caps stories per topic and orders topics like the sources list', () => {
    const mk = (topic: string, i: number): Article => ({ source: 'S' + i, topic, title: ['Senate passes budget', 'Coach fired midseason', 'Court rules on patents', 'Union signs contract', 'Storm hits coast'][i - 1] + ` ${topic.toLowerCase()}`, link: `https://e.com/${topic}/${i}`, summary: '', published: NOW - i * 60000 });
    const arts = [...[1, 2, 3, 4, 5].map((i) => mk('Law', i)), ...[1, 2].map((i) => mk('NFL', i))];
    const st = buildStories(arts, { perTopic: 3, maxStories: 10, hours: 26 }, NOW, ['NFL', 'Law']);
    expect(st.map((s) => s.topic)).toEqual(['NFL', 'NFL', 'Law', 'Law', 'Law']);
  });

  it('uses written summaries when they parse, and keeps feed text otherwise', () => {
    const arts = parseFeed(RSS, { name: 'Example Sports', url: '', topic: 'NFL' });
    const st = buildStories(arts, { perTopic: 4, maxStories: 10, hours: 26 }, NOW, ['NFL']);
    const reply = 'Here you go:\n```json\n' + JSON.stringify([{ id: st[0].id, headline: 'Browns hire Smith to run offense', summary: 'Jane Smith joins.', bullets: ['From college', 7], why: null, simple: 'New coach.', sides: null }]) + '\n```';
    const r = applyWritten(st, reply);
    expect(r.used).toBe(1);
    expect(r.stories[0]).toMatchObject({ headline: 'Browns hire Smith to run offense', bullets: ['From college'], simple: 'New coach.', why: null });
    expect(applyWritten(st, 'not json').used).toBe(0);
    expect(briefMessage({ v: 1, day: '', generated: '', topics: [], stories: r.stories, sourceCount: 1, written: true }).title).toBe('Your brief · 1 story');
  });
});
