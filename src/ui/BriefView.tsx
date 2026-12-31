// The nightly news brief, laid out like Particle: one card per story (topic, headline, short
// summary, how many outlets), tap for key points, a simple version, how outlets differ, and
// every article. Text only. Opens from ⋯ › News brief, or the notification (#brief).

import { useEffect, useMemo, useState } from 'react';
import { SAMPLE_BRIEF, type Brief, type BriefStory } from '../core/brief';
import { fmtDay, fmtTime } from '../core/dates';
import { isTestDrive } from '../lib/clock';
import { currentUserId, sb } from '../lib/supabase';
import { Icon } from './common';

const CACHE = 'wp.brief';

function cached(): Brief[] {
  try {
    return JSON.parse(localStorage.getItem(CACHE) || '[]');
  } catch {
    return [];
  }
}

async function loadBriefs(): Promise<{ briefs: Brief[]; error: string | null }> {
  if (isTestDrive) return { briefs: [SAMPLE_BRIEF], error: null };
  const client = sb();
  if (!client || !(await currentUserId())) return { briefs: cached(), error: 'Sign in (Setup › Sync & account) to read your brief.' };
  const { data, error } = await client.from('briefs').select('day,data').eq('deleted', false).order('day', { ascending: false }).limit(7);
  if (error) return { briefs: cached(), error: /briefs/.test(error.message) ? 'The database needs the news brief SQL first (README › News brief).' : "Couldn't load the brief. Showing the last one saved." };
  const briefs = (data ?? []).map((r: { data: Brief }) => r.data).filter((b) => b && Array.isArray(b.stories));
  try {
    localStorage.setItem(CACHE, JSON.stringify(briefs.slice(0, 2)));
  } catch {
    /* storage full */
  }
  return { briefs, error: null };
}

const ago = (ms: number | null) => {
  if (!ms) return '';
  const h = Math.round((Date.now() - ms) / 3600_000);
  return h < 1 ? 'just now' : h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

const outlets = (s: BriefStory) => [...new Set(s.articles.map((a) => a.source))];

export function BriefView({ onClose }: { onClose: () => void }) {
  const [briefs, setBriefs] = useState<Brief[]>(cached);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dayIdx, setDayIdx] = useState(0);
  const [topic, setTopic] = useState<string | null>(null);
  const [open, setOpen] = useState<BriefStory | null>(null);

  useEffect(() => {
    void loadBriefs().then((r) => {
      setBriefs(r.briefs);
      setError(r.error);
      setLoading(false);
    });
  }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (open ? setOpen(null) : onClose());
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, onClose]);

  const brief = briefs[dayIdx] ?? null;
  const topics = brief ? brief.topics.filter((t) => brief.stories.some((s) => s.topic === t)) : [];
  const stories = useMemo(() => (brief ? brief.stories.filter((s) => !topic || s.topic === topic) : []), [brief, topic]);
  const made = brief ? new Date(brief.generated) : null;

  return (
    <div className="brief" role="dialog" aria-modal="true" aria-label="News brief">
      <div className="brief-col">
        <header className="brief-head">
          {open ? (
            <button className="btn icon ghost" onClick={() => setOpen(null)} aria-label="Back"><Icon name="left" /></button>
          ) : <span className="brief-title">Brief</span>}
          <span className="grow" />
          <button className="btn icon ghost" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </header>

        {open ? <StoryDetail story={open} /> : (
          <>
            {brief && (
              <div className="brief-meta">
                <div className="brief-date">{fmtDay(brief.day, { long: true })}</div>
                <div className="small muted">
                  {brief.stories.length} {brief.stories.length === 1 ? 'story' : 'stories'} from {brief.sourceCount} {brief.sourceCount === 1 ? 'source' : 'sources'}
                  {made ? ` · ${fmtTime(made.getHours() * 60 + made.getMinutes())}` : ''}
                </div>
              </div>
            )}
            {(briefs.length > 1 || topics.length > 1) && (
              <div className="brief-chips">
                {briefs.length > 1 && (
                  <select value={dayIdx} onChange={(e) => { setDayIdx(Number(e.target.value)); setTopic(null); }} aria-label="Day">
                    {briefs.map((b, i) => <option key={b.day} value={i}>{i === 0 ? 'Latest' : fmtDay(b.day)}</option>)}
                  </select>
                )}
                {topics.length > 1 && (
                  <>
                    <button className={`chip click${!topic ? ' on' : ''}`} onClick={() => setTopic(null)}>All</button>
                    {topics.map((t) => <button key={t} className={`chip click${topic === t ? ' on' : ''}`} onClick={() => setTopic(t)}>{t}</button>)}
                  </>
                )}
              </div>
            )}
            {error && <div className="small muted brief-note">{error}</div>}
            {!brief && !loading && !error && <div className="brief-empty muted">No brief yet. The first one comes tonight at your brief time (Setup › News brief).</div>}
            {brief && !brief.stories.length && <div className="brief-empty muted">Quiet night: nothing new from your sources.</div>}
            <div className="brief-list">
              {stories.map((s) => (
                <button key={s.id} className="brief-card" onClick={() => setOpen(s)}>
                  <span className="brief-topic">{s.topic}</span>
                  <span className="brief-headline">{s.headline}</span>
                  <span className="brief-summary">{s.summary}</span>
                  <span className="brief-foot">
                    <b>{s.sources} {s.sources === 1 ? 'source' : 'sources'}</b> · {outlets(s).slice(0, 3).join(', ')}{outlets(s).length > 3 ? '…' : ''}
                    {s.newest ? ` · ${ago(s.newest)}` : ''}
                  </span>
                </button>
              ))}
            </div>
            {brief?.failed?.length ? <div className="tiny muted brief-note">Couldn't read: {brief.failed.join(', ')}</div> : null}
          </>
        )}
      </div>
    </div>
  );
}

type Mode = 'points' | 'simple' | 'sides';

function StoryDetail({ story }: { story: BriefStory }) {
  const modes: { id: Mode; label: string }[] = [
    { id: 'points', label: 'Key points' },
    ...(story.simple ? [{ id: 'simple' as Mode, label: 'Simply put' }] : []),
    ...(story.sides ? [{ id: 'sides' as Mode, label: 'How outlets differ' }] : []),
  ];
  const [mode, setMode] = useState<Mode>('points');
  return (
    <article className="brief-story">
      <span className="brief-topic">{story.topic}</span>
      <h2 className="brief-story-title">{story.headline}</h2>
      <p className="brief-lede">{story.summary}</p>
      {modes.length > 1 && (
        <div className="seg">
          {modes.map((m) => <button key={m.id} className={mode === m.id ? 'on' : ''} onClick={() => setMode(m.id)}>{m.label}</button>)}
        </div>
      )}
      {mode === 'points' && story.bullets.length > 0 && <ul className="brief-points">{story.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>}
      {mode === 'simple' && <p>{story.simple}</p>}
      {mode === 'sides' && <p>{story.sides}</p>}
      {story.why && <p className="brief-why"><b>Why it matters</b> {story.why}</p>}
      <h4 className="brief-cov">Coverage · {story.sources} {story.sources === 1 ? 'source' : 'sources'}</h4>
      <div className="brief-articles">
        {story.articles.map((a) => (
          <a key={a.link} href={a.link} target="_blank" rel="noreferrer" className="brief-article">
            <span className="brief-src">{a.source}{a.published ? ` · ${ago(a.published)}` : ''}</span>
            <span>{a.title}</span>
          </a>
        ))}
      </div>
    </article>
  );
}
