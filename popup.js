// Element Snip popup.
const $ = id => document.getElementById(id);
let tab = null;
let host = null;
let key = null;

async function sendToTab(msg) {
  try {
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch (e) {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    return await chrome.tabs.sendMessage(tab.id, msg);
  }
}

function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function setMsg(text, id = 'msg') { $(id).textContent = text || ''; }

async function getSite(k = key) {
  const d = await chrome.storage.local.get(k);
  return d[k] || { rules: [], disabled: false };
}

async function putSite(s, k = key) {
  if (!s.rules.length && !s.disabled) await chrome.storage.local.remove(k);
  else await chrome.storage.local.set({ [k]: s });
}

function confirmButton(btn, label, action) {
  let armed = false, timer = null;
  btn.addEventListener('click', async () => {
    if (!armed) {
      armed = true; btn.textContent = 'Click again to confirm';
      timer = setTimeout(() => { armed = false; btn.textContent = label; }, 3000);
      return;
    }
    clearTimeout(timer); armed = false; btn.textContent = label;
    await action();
  });
}

// ---------- This site ----------
async function renderSite() {
  const s = await getSite();
  const { paused } = await chrome.storage.local.get('paused');
  $('siteOff').checked = !!s.disabled;
  $('pauseAll').checked = !!paused;
  $('count').textContent = `Hidden on this site (${s.rules.length})`;
  $('undo').disabled = !s.rules.length;
  $('restoreSite').style.visibility = s.rules.length ? 'visible' : 'hidden';

  let counts = {};
  try { const r = await sendToTab({ type: 'match-counts' }); counts = (r && r.counts) || {}; } catch (e) {}

  const list = $('list');
  list.innerHTML = '';
  if (!s.rules.length) {
    const li = document.createElement('div');
    li.className = 'empty';
    li.textContent = 'Nothing hidden here yet.';
    list.appendChild(li);
    return;
  }
  [...s.rules].sort((a, b) => b.created - a.created).forEach(r => {
    const li = document.createElement('li');
    const label = document.createElement('div'); label.className = 'label'; label.textContent = r.label;
    const sel = document.createElement('div'); sel.className = 'sel'; sel.textContent = r.selector;
    const meta = document.createElement('div'); meta.className = 'meta';
    const info = document.createElement('span');
    const n = counts[r.id];
    info.textContent = fmtDate(r.created) + (n === undefined ? '' : n === 0 ? ' · not on this page' : ` · ${n} on this page`);
    if (n === 0) info.classList.add('nomatch');
    const btns = document.createElement('span'); btns.className = 'btns';
    const peek = document.createElement('button'); peek.className = 'small'; peek.textContent = 'Peek';
    peek.title = 'Show it for 4 seconds with an outline';
    peek.disabled = n === 0;
    peek.addEventListener('click', async () => {
      try {
        const res = await sendToTab({ type: 'peek', id: r.id });
        setMsg(res && res.count ? 'Showing it outlined for 4 seconds.' : 'That item is not on this page.');
      } catch (e) { setMsg('Could not reach this page.'); }
    });
    const restore = document.createElement('button'); restore.className = 'small'; restore.textContent = 'Restore';
    restore.addEventListener('click', async () => {
      const cur = await getSite();
      cur.rules = cur.rules.filter(x => x.id !== r.id);
      await putSite(cur);
      setMsg(`Restored: ${r.label}`);
      renderSite();
    });
    btns.append(peek, restore);
    meta.append(info, btns);
    li.append(label, sel, meta);
    list.appendChild(li);
  });
}

// ---------- All sites ----------
async function renderAll() {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter(k => k.startsWith('site:')).sort();
  const list = $('allList');
  list.innerHTML = '';
  if (!keys.length) {
    const d = document.createElement('div'); d.className = 'empty'; d.textContent = 'No sites have hidden items.';
    list.appendChild(d);
    return;
  }
  for (const k of keys) {
    const s = all[k];
    const li = document.createElement('li');
    const row = document.createElement('div'); row.className = 'site-row';
    const name = document.createElement('span'); name.className = 'label';
    name.textContent = `${k.slice(5)} (${s.rules.length})${s.disabled ? ' · showing everything' : ''}`;
    const btns = document.createElement('span'); btns.className = 'btns';
    const toggle = document.createElement('button'); toggle.className = 'small'; toggle.textContent = 'Details';
    const clear = document.createElement('button'); clear.className = 'small'; clear.textContent = 'Restore all';
    confirmButton(clear, 'Restore all', async () => { await chrome.storage.local.remove(k); renderAll(); });
    btns.append(toggle, clear);
    row.append(name, btns);
    const detail = document.createElement('div'); detail.hidden = true;
    for (const r of [...s.rules].sort((a, b) => b.created - a.created)) {
      const item = document.createElement('div'); item.style.marginTop = '6px';
      const lab = document.createElement('div'); lab.textContent = r.label;
      const sel = document.createElement('div'); sel.className = 'sel'; sel.textContent = r.selector;
      const meta = document.createElement('div'); meta.className = 'meta';
      const when = document.createElement('span'); when.textContent = fmtDate(r.created);
      const rb = document.createElement('button'); rb.className = 'small'; rb.textContent = 'Restore';
      rb.addEventListener('click', async () => {
        const cur = await getSite(k);
        cur.rules = cur.rules.filter(x => x.id !== r.id);
        await putSite(cur, k);
        renderAll();
      });
      meta.append(when, rb);
      item.append(lab, sel, meta);
      detail.appendChild(item);
    }
    toggle.addEventListener('click', () => { detail.hidden = !detail.hidden; toggle.textContent = detail.hidden ? 'Details' : 'Hide details'; });
    li.append(row, detail);
    list.appendChild(li);
  }
}

// ---------- Wiring ----------
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  $('view-site').hidden = t.dataset.view !== 'site';
  $('view-all').hidden = t.dataset.view !== 'all';
  if (t.dataset.view === 'all') renderAll(); else renderSite();
}));

$('pick').addEventListener('click', async () => {
  try { await sendToTab({ type: 'start-picker' }); window.close(); }
  catch (e) { setMsg('This page does not allow extensions (for example Chrome settings pages or the Web Store).'); }
});

$('undo').addEventListener('click', async () => {
  try { await sendToTab({ type: 'undo' }); }
  catch (e) {
    const s = await getSite();
    if (s.rules.length) { s.rules.sort((a, b) => a.created - b.created).pop(); await putSite(s); }
  }
  renderSite();
});

$('siteOff').addEventListener('change', async e => {
  const s = await getSite(); s.disabled = e.target.checked; await putSite(s); renderSite();
});

$('pauseAll').addEventListener('change', async e => {
  await chrome.storage.local.set({ paused: e.target.checked });
});

confirmButton($('restoreSite'), 'Restore all', async () => {
  const s = await getSite(); s.rules = []; await putSite(s); setMsg('Everything on this site is visible again.'); renderSite();
});

$('export').addEventListener('click', async () => {
  const all = await chrome.storage.local.get(null);
  const blob = new Blob([JSON.stringify({ app: 'element-snip', version: 1, data: all }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `element-snip-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
});

$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const json = JSON.parse(await f.text());
    const data = json && json.app === 'element-snip' ? json.data : null;
    if (!data) throw new Error('not a backup');
    const clean = {};
    for (const [k, v] of Object.entries(data)) {
      if (k === 'paused') clean.paused = !!v;
      else if (k.startsWith('site:') && v && Array.isArray(v.rules)) {
        const cur = await getSite(k);
        const ids = new Set(cur.rules.map(r => r.id));
        cur.rules.push(...v.rules.filter(r => r && typeof r.selector === 'string' && !ids.has(r.id)));
        clean[k] = cur;
      }
    }
    await chrome.storage.local.set(clean);
    setMsg('Backup imported and merged.', 'allMsg');
    renderAll();
  } catch (err) { setMsg('That file is not an Element Snip backup.', 'allMsg'); }
  e.target.value = '';
});

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let url = null;
  try { url = new URL(tab.url); } catch (e) {}
  if (url && /^https?:$|^file:$/.test(url.protocol)) {
    host = url.hostname.replace(/^www\./, '');
  } else if (!url && tab) {
    // URL not exposed to us: ask the page's content script for its host instead.
    try { const r = await chrome.tabs.sendMessage(tab.id, { type: 'ping' }); host = r && r.host; } catch (e) {}
  }
  if (host == null) {
    $('host').textContent = 'This page cannot be changed by extensions';
    $('pick').disabled = true; $('undo').disabled = true;
    $('siteOff').disabled = true; $('restoreSite').style.visibility = 'hidden';
    return;
  }
  key = 'site:' + host;
  $('host').textContent = host || 'local file';
  renderSite();
})();
