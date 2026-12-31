// Checks your Supabase database has every table and column in supabase/schema.sql, so a
// block of SQL you were asked to run can be confirmed. Read-only. Runs on its own
// (GitHub Actions: "Check database") whenever schema.sql changes, or by hand.

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

// Only the project address counts, even if the secret was saved with /rest/v1/ on the end.
const url = process.env.SUPABASE_URL ? new URL(process.env.SUPABASE_URL.trim()).origin : undefined;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed.');
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });
const sql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');

const tables = [...new Set([...sql.matchAll(/create table if not exists public\.(\w+)/gi)].map((m) => m[1]))];
const columns = [...sql.matchAll(/alter table public\.(\w+) add column if not exists (\w+)/gi)].map((m) => [m[1], m[2]] as const);

const problems: string[] = [];
for (const t of tables) {
  const { error } = await db.from(t).select('*').limit(1);
  if (error) problems.push(`table ${t}: ${error.message}`);
}
for (const [t, c] of columns) {
  const { error } = await db.from(t).select(c).limit(1);
  if (error) problems.push(`${t}.${c}: ${error.message}`);
}
console.log(`Checked ${tables.length} tables and ${columns.length} added columns.`);
if (problems.length) {
  console.log(`MISSING (${problems.length}):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('All present.');
