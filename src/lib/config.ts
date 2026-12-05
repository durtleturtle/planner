import { isTestDrive } from './clock';
// Connection settings. They come from the build (GitHub secrets) or can be
// entered on the Setup screen, which saves them on this device.

export interface Connection {
  supabaseUrl: string;
  supabaseAnonKey: string;
  vapidPublicKey: string;
}

const KEY = 'wp.connection';

/** Just the project address: "https://x.supabase.co/rest/v1/" → "https://x.supabase.co". */
export function cleanSupabaseUrl(u: string): string {
  const t = (u || '').trim();
  if (!t) return '';
  try {
    return new URL(t).origin;
  } catch {
    return t.replace(/\/+$/, '');
  }
}

export function getConnection(): Connection {
  let saved: Partial<Connection> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    /* storage unavailable */
  }
  return {
    supabaseUrl: cleanSupabaseUrl(saved.supabaseUrl || import.meta.env.VITE_SUPABASE_URL || ''),
    supabaseAnonKey: saved.supabaseAnonKey || import.meta.env.VITE_SUPABASE_ANON_KEY || '',
    vapidPublicKey: saved.vapidPublicKey || import.meta.env.VITE_VAPID_PUBLIC_KEY || '',
  };
}

export function saveConnection(c: Partial<Connection>): void {
  try {
    const cur = JSON.parse(localStorage.getItem(KEY) || '{}');
    localStorage.setItem(KEY, JSON.stringify({ ...cur, ...c }));
  } catch {
    /* storage unavailable */
  }
}

export const hasCloud = () => {
  // The test drive never touches your cloud copy.
  if (isTestDrive) return false;
  const c = getConnection();
  return !!(c.supabaseUrl && c.supabaseAnonKey);
};
