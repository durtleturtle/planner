'use strict';
const $ = (id) => document.getElementById(id);
const target = new URLSearchParams(location.search).get('u') || '';
let host = '';
try { host = new URL(target).hostname.replace(/^www\./, ''); } catch { /* no address */ }

async function paint() {
  const r = await browser.runtime.sendMessage({ type: 'status' });
  const { st, settings } = r;
  // Focus ended while this page was open: go where you were going.
  if (!st.on && target) return location.replace(target);
  const fmt = (m) => fmtMin(m, st.h24);
  $('site').textContent = host;
  $('what').textContent = st.until != null ? `${st.reason} · until ${fmt(st.until)}` : st.reason || '';
  const after = st.next && st.current && st.next.s > st.current.e ? `Free from ${fmt(st.current.e)} until ${st.next.t} at ${fmt(st.next.s)}.` : '';
  $('next').textContent = after;
  $('planner').onclick = () => { if (r.feedUrl) location.href = r.feedUrl; };
  $('planner').style.display = r.feedUrl ? '' : 'none';
  $('need').textContent = `I need this site for this block (${settings.overrideMinutes} min)`;
  $('need').onclick = () => {
    $('need').style.display = 'none';
    $('why').style.display = 'grid';
    $('reason').focus();
    let left = settings.overrideWait;
    const ready = () => left <= 0 && $('reason').value.trim().length > 0;
    const show = () => {
      $('go').textContent = left > 0 ? `Open ${host} in ${left}` : `Open ${host}`;
      $('go').disabled = !ready();
    };
    show();
    const t = setInterval(() => { left -= 1; show(); if (left <= 0) clearInterval(t); }, 1000);
    $('reason').oninput = show;
    $('go').onclick = async () => {
      if (!ready()) return;
      await browser.runtime.sendMessage({ type: 'allow', host });
      location.replace(target);
    };
  };
}
paint();
setInterval(async () => {
  const r = await browser.runtime.sendMessage({ type: 'status' });
  if (!r.st.on && target) location.replace(target);
}, 15000);
