'use strict';
const $ = (id) => document.getElementById(id);
const send = (m) => browser.runtime.sendMessage(m);

async function paint() {
  const r = await send({ type: 'status' });
  const { st, settings } = r;
  const fmt = (m) => fmtMin(m, st.h24);
  $('dot').className = 'dot' + (st.on ? ' on' : '');
  if (!settings.code) {
    $('headline').textContent = 'Not connected';
    $('sub').textContent = 'Paste your connection code in Settings.';
  } else if (st.on) {
    $('headline').textContent = 'Focus mode on';
    $('sub').textContent = st.until != null ? `${st.reason} · until ${fmt(st.until)}` : st.reason;
  } else if (st.onBreak) {
    $('headline').textContent = 'On a break';
    $('sub').textContent = st.reason;
  } else {
    $('headline').textContent = 'No focus block now';
    $('sub').textContent = st.next ? `Next: ${st.next.t} at ${fmt(st.next.s)}` : r.error ? r.error : 'Nothing else today.';
  }
  const box = $('focusBtns');
  box.replaceChildren();
  const btn = (label, fn, cls = '') => {
    const b = document.createElement('button');
    b.textContent = label;
    if (cls) b.className = cls;
    b.addEventListener('click', fn);
    box.append(b);
    return b;
  };
  const r2 = await browser.storage.local.get('state');
  const manual = r2.state && r2.state.manualUntil > Date.now();
  if (manual) btn('End focus session', async () => { await send({ type: 'endFocus' }); paint(); });
  else if (st.on) {
    // A break needs a short wait, so it's a choice rather than a reflex.
    const b = btn(`Break ${settings.breakMinutes} min`, () => {
      let left = settings.breakWait;
      b.disabled = true;
      const t = setInterval(async () => {
        left -= 1;
        b.textContent = left > 0 ? `Break starts in ${left}…` : 'On a break';
        if (left <= 0) { clearInterval(t); await send({ type: 'break' }); paint(); }
      }, 1000);
      b.textContent = `Break starts in ${left}…`;
    });
  } else {
    for (const m of settings.focusLengths) btn(`Focus ${m} min`, async () => { await send({ type: 'focusNow', minutes: m }); paint(); });
  }
}

async function fillPage() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  $('title').value = (tab.title || '').slice(0, 200);
  $('notes').value = /^https?:/.test(tab.url || '') ? tab.url : '';
}

$('addBtn').addEventListener('click', async () => {
  const title = $('title').value.trim();
  if (!title) { $('addMsg').textContent = 'Give it a title.'; return; }
  $('addBtn').disabled = true;
  $('addMsg').textContent = 'Adding…';
  try {
    await send({ type: 'addTask', task: { title, notes: $('notes').value.trim(), due: $('due').value, est: $('est').value } });
    $('addMsg').textContent = 'Added. It shows up in Tasks after the planner syncs.';
  } catch (e) {
    $('addMsg').textContent = String(e.message || e);
    $('addBtn').disabled = false;
  }
});
$('settings').addEventListener('click', (e) => { e.preventDefault(); browser.runtime.openOptionsPage(); window.close(); });

paint();
fillPage();
