// The nightly news brief, run by scripts/nightly.ts: read the feeds, group stories, optionally
// have Claude write the summaries (needs the ANTHROPIC_API_KEY secret), save the day's brief
// and return it for the notification.

import type { SupabaseClient } from '@supabase/supabase-js';
import { applyWritten, buildStories, parseFeed, summaryPrompt, topicsOf, type Article, type Brief, type BriefSettings } from '../src/core/brief';

const MODEL = process.env.BRIEF_MODEL || 'claude-haiku-5-5';

async function fetchText(url: string, ms = 12000): Promise<string> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, {
      signal: ctl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (planner news brief)', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' },
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}

async function writeSummaries(prompt: string): Promise<string | null> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 8000, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!r.ok) {
    console.log(`Brief: written summaries skipped (${r.status} ${(await r.text()).slice(0, 200)})`);
    return null;
  }
  const j = (await r.json()) as { content?: { type: string; text?: string }[] };
  return (j.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
}

export async function makeBrief(bs: BriefSettings, day: string, nowMs = Date.now()): Promise<Brief> {
  const articles: Article[] = [];
  const failed: string[] = [];
  let ok = 0;
  await Promise.all(
    bs.sources.filter((s) => s.url.trim()).map(async (src) => {
      try {
        const got = parseFeed(await fetchText(src.url.trim()), { ...src, topic: src.topic.trim() || 'News' });
        if (got.length) ok++;
        articles.push(...got);
      } catch (e) {
        failed.push(src.name);
        console.log(`Brief: couldn't read ${src.name}: ${e instanceof Error ? e.message : e}`);
      }
    }),
  );
  const topics = topicsOf(bs.sources);
  let stories = buildStories(articles, bs, nowMs, topics);
  let written = false;
  if (stories.length) {
    try {
      const reply = await writeSummaries(summaryPrompt(stories, articles));
      if (reply) {
        const r = applyWritten(stories, reply);
        stories = r.stories;
        written = r.used > 0;
        console.log(`Brief: Claude wrote ${r.used} of ${stories.length} summaries.`);
      }
    } catch (e) {
      console.log('Brief: written summaries failed:', e instanceof Error ? e.message : e);
    }
  }
  const outletCount = new Set(stories.flatMap((st) => st.articles.map((a) => a.source))).size;
  console.log(`Brief: ${ok} feeds had articles.`);
  return { v: 1, day, generated: new Date(nowMs).toISOString(), topics, stories, sourceCount: outletCount, written, ...(failed.length ? { failed } : {}) };
}

/** Make and save today's brief unless it exists (or force). Returns it when newly made. */
export async function runBrief(db: SupabaseClient, userId: string, bs: BriefSettings, day: string, force: boolean): Promise<Brief | null> {
  if (!force) {
    const { data } = await db.from('briefs').select('id').eq('user_id', userId).eq('id', day).eq('deleted', false).limit(1);
    if (data?.length) {
      console.log(`Brief for ${day} already made.`);
      return null;
    }
  }
  const brief = await makeBrief(bs, day);
  const { error } = await db.from('briefs').upsert({ id: day, user_id: userId, day, data: brief, deleted: false }, { onConflict: 'id' });
  if (error) {
    console.log(`Brief: couldn't save (${error.message}). Has the news brief SQL been run?`);
    return null;
  }
  // Keep two weeks.
  const cutoff = new Date(Date.parse(day + 'T12:00:00Z') - 14 * 86400_000).toISOString().slice(0, 10);
  await db.from('briefs').delete().eq('user_id', userId).lt('day', cutoff);
  console.log(`Brief for ${day}: ${brief.stories.length} stories from ${brief.sourceCount} sources.`);
  return brief;
}
