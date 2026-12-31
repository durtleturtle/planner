'use strict';
const $ = (id) => document.getElementById(id);

async function fill() {
  const s = await getSettings();
  $('code').value = s.code;
  $('sites').value = s.sites.join('\n');
  $('wholeDay').checked = s.wholeDay;
  for (const k of ['overrideWait', 'overrideMinutes', 'breakMinutes', 'breakWait']) $(k).value = s[k];
  $('focusLengths').value = s.focusLengths.join(', ');
  const box = $('kinds');
  box.replaceChildren();
  for (const [k, label] of Object.entries(KIND_LABELS)) {
    const l = document.createElement('label');
    l.className = 'check';
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.dataset.kind = k;
    c.checked = s.kinds.includes(k);
    l.append(c, ' ' + label);
    box.append(l);
  }
}

$('saveCode').addEventListener('click', async () => {
  const code = $('code').value.trim();
  if (!parseCode(code)) { $('codeMsg').textContent = "That doesn't look like a planner code (it starts with plnr1:)."; return; }
  $('codeMsg').textContent = 'Testing…';
  try {
    const feed = await rpc(code, 'menubar_read', { p_key: parseCode(code).key });
    if (!feed) throw new Error('Code not recognised. Copy it again; making a new code in the planner replaces the old one.');
    await saveSettings({ code });
    const n = (feed.items || []).length;
    $('codeMsg').textContent = `Connected: ${n} blocks in your next 7 days.`;
  } catch (e) {
    $('codeMsg').textContent = String(e.message || e);
  }
});

$('save').addEventListener('click', async () => {
  const num = (id, min) => Math.max(min, Number($(id).value) || min);
  await saveSettings({
    sites: $('sites').value.split('\n').map((x) => x.trim()).filter(Boolean),
    kinds: [...document.querySelectorAll('[data-kind]')].filter((c) => c.checked).map((c) => c.dataset.kind),
    wholeDay: $('wholeDay').checked,
    overrideWait: num('overrideWait', 0),
    overrideMinutes: num('overrideMinutes', 1),
    breakMinutes: num('breakMinutes', 1),
    breakWait: num('breakWait', 0),
    focusLengths: $('focusLengths').value.split(',').map((x) => Number(x.trim())).filter((x) => x > 0).slice(0, 3),
  });
  $('msg').textContent = 'Saved.';
  setTimeout(() => ($('msg').textContent = ''), 2000);
});

fill();
