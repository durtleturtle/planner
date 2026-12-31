// Prints what tonight's news brief would hold, using your sources from the app. Saves nothing
// and sends nothing: use it to try new sources (Actions › Preview news brief › Run workflow).

import { createClient } from '@supabase/supabase-js';
import { withDefaults } from '../src/core/defaults';
import { nowIn } from '../src/core/dates';
import { makeBrief } from './brief';

const url = process.env.SUPABASE_URL ? new URL(process.env.SUPABASE_URL.trim()).origin : undefined;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function main() {
  let settings: unknown = null;
  if (url && key) {
    const db = createClient(url, key, { auth: { persistSession: false } });
    const { data } = await db.from('settings').select('data').eq('deleted', false).limit(1);
    settings = data?.[0]?.data ?? null;
  }
  const s = withDefaults(settings as never);
  console.log(`Sources (${s.brief.sources.length}): ${s.brief.sources.map((x) => `${x.name} [${x.topic}]`).join(', ')}`);
  console.log(`Written summaries: ${process.env.ANTHROPIC_API_KEY ? 'on' : 'off (no ANTHROPIC_API_KEY secret)'}\n`);
  const brief = await makeBrief(s.brief, nowIn(s.timezone, new Date()).date);
  for (const st of brief.stories) {
    console.log(`[${st.topic}] ${st.headline}  (${st.sources} source${st.sources === 1 ? '' : 's'}: ${[...new Set(st.articles.map((a) => a.source))].join(', ')})`);
    console.log(`    ${st.summary}`);
    for (const b of st.bullets) console.log(`    • ${b}`);
  }
  console.log(`\n${brief.stories.length} stories from ${brief.sourceCount} sources.${brief.failed ? ` Couldn't read: ${brief.failed.join(', ')}` : ''}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
