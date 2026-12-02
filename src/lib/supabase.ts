import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getConnection, hasCloud } from './config';

let client: SupabaseClient | null = null;
let clientKey = '';

/** The Supabase client, or null when the app runs without sync. */
export function sb(): SupabaseClient | null {
  if (!hasCloud()) return null;
  const c = getConnection();
  const key = c.supabaseUrl + c.supabaseAnonKey;
  if (!client || key !== clientKey) {
    client = createClient(c.supabaseUrl, c.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'wp.auth' },
    });
    clientKey = key;
  }
  return client;
}

export async function currentUserId(): Promise<string | null> {
  const c = sb();
  if (!c) return null;
  const { data } = await c.auth.getSession();
  return data.session?.user.id ?? null;
}
