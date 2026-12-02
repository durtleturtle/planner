// IDs. Random IDs for things you create; stable IDs (same input -> same ID) for
// rows the planner generates, so the phone and the nightly cloud run produce the
// same row instead of duplicates.

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // Fallback for very old browsers
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function fnv1a(str: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Deterministic UUID-shaped ID from a key string. */
export function stableId(key: string): string {
  const parts = [0x811c9dc5, 0x01234567, 0x89abcdef, 0x13579bdf].map((s) =>
    fnv1a(key, s).toString(16).padStart(8, '0'),
  );
  const hex = parts.join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '5' + hex.slice(13, 16),
    ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16) + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}
