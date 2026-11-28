// Element Snip content script: applies saved hide rules and runs the element picker.
(() => {
  if (window.__elementSnipLoaded) return;
  window.__elementSnipLoaded = true;

  const HOST = location.hostname.replace(/^www\./, '');
  const KEY = 'site:' + HOST;
  let site = { rules: [], disabled: false };
  let paused = false;
  let peekId = null;

  // ---------- Applying rules ----------
  const styleEl = document.createElement('style');
  styleEl.setAttribute('data-element-snip', 'rules');
  const peekStyle = document.createElement('style');
  peekStyle.setAttribute('data-element-snip', 'peek');

  function ensureStyle() {
    const root = document.documentElement;
    if (!root) return;
    if (!styleEl.isConnected) root.appendChild(styleEl);
    if (!peekStyle.isConnected) root.appendChild(peekStyle);
  }

  function render() {
    ensureStyle();
    if (paused || site.disabled) {
      styleEl.textContent = '';
    } else {
      // One CSS rule per selector, so a bad selector only drops itself.
      styleEl.textContent = site.rules
        .filter(r => r.id !== peekId)
        .map(r => `${r.selector}{display:none!important;}`)
        .join('\n');
    }
    try { chrome.runtime.sendMessage({ type: 'count', n: site.disabled || paused ? 0 : site.rules.length }); } catch (e) {}
  }

  // Re-attach our style if a site rewrites the top of the document.
  new MutationObserver(ensureStyle).observe(document.documentElement || document, { childList: true });

  async function load() {
    const d = await chrome.storage.local.get([KEY, 'paused']);
    site = d[KEY] || { rules: [], disabled: false };
    paused = !!d.paused;
    render();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[KEY]) site = changes[KEY].newValue || { rules: [], disabled: false };
    if (changes.paused) paused = !!changes.paused.newValue;
    if (changes[KEY] || changes.paused) render();
  });

  async function saveSite(mutator) {
    const d = await chrome.storage.local.get(KEY);
    const s = d[KEY] || { rules: [], disabled: false };
    mutator(s);
    site = s;
    render();
    if (s.rules.length === 0 && !s.disabled) await chrome.storage.local.remove(KEY);
    else await chrome.storage.local.set({ [KEY]: s });
  }

  // ---------- Selector building ----------
  const STATE_CLASS = /^(is-|has-)?(active|hover|focus|focused|open|opened|selected|visible|show|shown|hidden|expanded|collapsed|loading|loaded)$/i;

  function cssStr(s) { return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"'); }

  function idPart(id) {
    if (!id || id.length > 80) return null;
    const unstable = /\d{3,}/.test(id) || /[0-9a-f]{8,}/i.test(id) || /^[^a-z]/i.test(id);
    if (!unstable) return '#' + CSS.escape(id);
    const prefix = id.split(/\d{3,}|[0-9a-f]{8,}/i)[0];
    if (prefix.length >= 5) return `[id^="${cssStr(prefix)}"]`;
    return null;
  }

  function classParts(node) {
    const out = [];
    const list = typeof node.className === 'string' ? node.className.trim().split(/\s+/) : [];
    for (const c of list) {
      if (!c || STATE_CLASS.test(c)) continue;
      // CSS-module style names (Name-module__hash__part): match the stable pieces only.
      const m = c.match(/^(.+?)__[A-Za-z0-9_-]{4,10}__(.+)$/);
      if (m) { out.push(`[class*="${cssStr(m[1])}__"][class*="__${cssStr(m[2])}"]`); continue; }
      // Skip names that look generated (short random hashes).
      if (/^[a-z0-9_-]{4,10}$/i.test(c) && /\d/.test(c) && /[a-z]/i.test(c) && !/[-_]/.test(c)) continue;
      if (/^(css|sc|jsx|emotion)-[a-z0-9]+$/i.test(c)) continue;
      out.push('.' + CSS.escape(c));
      if (out.length >= 2) break;
    }
    return out;
  }

  function partFor(node) {
    const tag = node.tagName.toLowerCase();
    const id = idPart(node.id);
    if (id) return tag + id;
    return tag + classParts(node).join('');
  }

  function matches(sel) {
    try { return document.querySelectorAll(sel); } catch (e) { return []; }
  }

  function buildSelector(el) {
    const parts = [];
    let node = el;
    let depth = 0;
    while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement && depth < 7) {
      const p = partFor(node);
      parts.unshift(p);
      const sel = parts.join(' > ');
      const found = matches(sel);
      if (found.length === 1 && found[0] === el) return sel;
      if (p.includes('#')) break; // a stable id is as good as it gets
      node = node.parentElement;
      depth++;
    }
    // Next try: the same chain with the clicked element's position among its siblings.
    if (parts.length) {
      let i = 1, sib = el;
      while ((sib = sib.previousElementSibling)) if (sib.tagName === el.tagName) i++;
      const withPos = [...parts.slice(0, -1), parts[parts.length - 1] + `:nth-of-type(${i})`].join(' > ');
      const found = matches(withPos);
      if (found.length === 1 && found[0] === el) return withPos;
    }
    // Fallback: positional path from body. Precise, but can break if the site changes layout.
    const path = [];
    node = el;
    while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement) {
      const tag = node.tagName.toLowerCase();
      const id = idPart(node.id);
      if (id && id.startsWith('#')) { path.unshift(tag + id); break; }
      let i = 1, sib = node;
      while ((sib = sib.previousElementSibling)) if (sib.tagName === node.tagName) i++;
      path.unshift(`${tag}:nth-of-type(${i})`);
      node = node.parentElement;
    }
    if (node === document.body) path.unshift('body');
    return path.join(' > ');
  }

  function describe(el) {
    const tag = el.tagName.toLowerCase();
    const r = el.getBoundingClientRect();
    const size = `${Math.round(r.width)}x${Math.round(r.height)}`;
    let what = '';
    if (tag === 'iframe' || tag === 'img' || tag === 'video') {
      try { what = new URL(el.src || el.currentSrc, location.href).hostname; } catch (e) {}
    }
    if (!what) {
      const t = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
      what = t.slice(0, 48) + (t.length > 48 ? '...' : '');
    }
    if (!what && el.id) what = '#' + el.id.slice(0, 40);
    return `${tag}${what ? ' "' + what + '"' : ''} (${size})`;
  }

  function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  // ---------- Hide / undo ----------
  async function hideElement(el) {
    const rule = {
      id: newId(),
      selector: buildSelector(el),
      label: describe(el),
      page: location.origin + location.pathname,
      created: Date.now()
    };
    await saveSite(s => { s.rules.push(rule); });
    toast(`Hidden: ${rule.label}`, true);
    return rule;
  }

  async function undoLast() {
    let removed = null;
    await saveSite(s => {
      if (!s.rules.length) return;
      let idx = 0;
      s.rules.forEach((r, i) => { if (r.created >= s.rules[idx].created) idx = i; });
      removed = s.rules.splice(idx, 1)[0];
    });
    toast(removed ? `Restored: ${removed.label}` : 'Nothing to undo on this site', false);
    return removed;
  }

  // ---------- Picker UI ----------
  let ui = null;
  let target = null;
  let narrowStack = [];
  let lastX = -1, lastY = -1;
  let toastTimer = null;

  function buildUI() {
    const host = document.createElement('element-snip-ui');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        *{box-sizing:border-box;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
        .shield{position:fixed;inset:0;pointer-events:auto;cursor:crosshair;background:transparent;display:none}
        .hl{position:fixed;pointer-events:none;border:2px solid #ff3b6b;background:rgba(255,59,107,.16);border-radius:3px;display:none;transition:all .05s}
        .tip{position:fixed;pointer-events:none;max-width:460px;background:#14151c;color:#f2f3f7;font-size:12px;line-height:1.35;padding:7px 9px;border-radius:7px;box-shadow:0 6px 24px rgba(0,0,0,.45);display:none}
        .tip b{color:#ff8aa6;font-weight:600}
        .tip code{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:#a9b4ff;word-break:break-all}
        .bar{position:fixed;top:10px;left:50%;transform:translateX(-50%);pointer-events:auto;gap:8px;align-items:center;background:#14151c;color:#f2f3f7;font-size:13px;padding:8px 10px 8px 14px;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.5);border:1px solid #2c2f3d;display:none;white-space:nowrap}
        .bar .dot{width:8px;height:8px;border-radius:50%;background:#ff3b6b;box-shadow:0 0 0 4px rgba(255,59,107,.25)}
        .bar .keys{color:#9aa0b4;font-size:12px}
        button{all:unset;cursor:pointer;font-size:12px;font-weight:600;padding:6px 10px;border-radius:7px;background:#2a2d3b;color:#f2f3f7}
        button:hover{background:#3a3e52}
        button.primary{background:#ff3b6b;color:#fff}
        button.primary:hover{background:#ff5c84}
        .toast{position:fixed;top:64px;left:50%;transform:translateX(-50%);pointer-events:auto;display:none;gap:10px;align-items:center;background:#14151c;color:#f2f3f7;font-size:13px;padding:9px 10px 9px 14px;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.5);border:1px solid #2c2f3d;max-width:90vw}
        .toast span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:60vw}
      </style>
      <div class="shield"></div>
      <div class="hl"></div>
      <div class="tip"></div>
      <div class="bar"><span class="dot"></span><span>Click an element to hide it</span>
        <span class="keys">&uarr; wider &nbsp; &darr; narrower &nbsp; Esc done</span>
        <button class="undo">Undo last</button><button class="primary done">Done</button></div>
      <div class="toast"><span class="msg"></span><button class="tundo">Undo</button></div>`;
    const q = s => root.querySelector(s);
    return { host, root, shield: q('.shield'), hl: q('.hl'), tip: q('.tip'), bar: q('.bar'), toast: q('.toast'), toastMsg: q('.toast .msg'), toastUndo: q('.tundo'), picking: false };
  }

  function getUI() {
    if (!ui) {
      ui = buildUI();
      ui.bar.querySelector('.done').addEventListener('click', e => { e.stopPropagation(); stopPicker(); });
      ui.bar.querySelector('.undo').addEventListener('click', e => { e.stopPropagation(); undoLast(); });
      ui.toastUndo.addEventListener('click', e => { e.stopPropagation(); undoLast(); });
      const block = e => { e.preventDefault(); e.stopPropagation(); };
      ['pointerdown', 'mousedown', 'mouseup', 'pointerup', 'dblclick', 'contextmenu', 'auxclick'].forEach(t => ui.shield.addEventListener(t, block));
      ui.shield.addEventListener('mousemove', onMove);
      ui.shield.addEventListener('click', onClick);
    }
    if (!ui.host.isConnected) document.documentElement.appendChild(ui.host);
    return ui;
  }

  function elementAt(x, y) {
    ui.shield.style.pointerEvents = 'none';
    const el = document.elementFromPoint(x, y);
    ui.shield.style.pointerEvents = 'auto';
    if (!el || el === document.body || el === document.documentElement || el === ui.host) return null;
    return el;
  }

  function update() {
    if (!ui || !ui.picking) return;
    if (!target || !target.isConnected) { ui.hl.style.display = 'none'; ui.tip.style.display = 'none'; return; }
    const r = target.getBoundingClientRect();
    Object.assign(ui.hl.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    const sel = buildSelector(target);
    const n = matches(sel).length;
    ui.tip.innerHTML = '';
    const b = document.createElement('b'); b.textContent = describe(target);
    const c = document.createElement('code'); c.textContent = sel;
    const extra = document.createElement('div'); extra.textContent = n > 1 ? `Matches ${n} elements on this page` : '';
    ui.tip.append(b, document.createElement('br'), c, extra);
    ui.tip.style.display = 'block';
    const tw = ui.tip.offsetWidth, th = ui.tip.offsetHeight;
    let tx = Math.min(Math.max(8, r.left), innerWidth - tw - 8);
    let ty = r.bottom + 8;
    if (ty + th > innerHeight - 8) ty = r.top - th - 8;
    if (ty < 8) ty = Math.min(innerHeight - th - 8, Math.max(8, lastY + 18));
    ui.tip.style.left = tx + 'px';
    ui.tip.style.top = ty + 'px';
  }

  function onMove(e) {
    lastX = e.clientX; lastY = e.clientY;
    const el = elementAt(e.clientX, e.clientY);
    if (el !== target && !(narrowStack.length && el && target && target.contains(el))) {
      target = el;
      narrowStack = [];
    }
    update();
  }

  async function onClick(e) {
    e.preventDefault(); e.stopPropagation();
    if (!target) return;
    const el = target;
    target = null; narrowStack = [];
    await hideElement(el);
    if (lastX >= 0) target = elementAt(lastX, lastY);
    update();
  }

  function onKey(e) {
    if (!ui || !ui.picking) return;
    const k = e.key;
    if (k === 'Escape') { stopPicker(); }
    else if (k === 'ArrowUp' || k === 'w' || k === 'W') {
      if (target && target.parentElement && target.parentElement !== document.body && target.parentElement !== document.documentElement) {
        narrowStack.push(target); target = target.parentElement; update();
      }
    } else if (k === 'ArrowDown' || k === 's' || k === 'S') {
      if (narrowStack.length) target = narrowStack.pop();
      else if (target && target.firstElementChild) target = target.firstElementChild;
      update();
    } else if (k === 'Enter') { onClick(e); }
    else if (k.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey)) { undoLast(); }
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }

  function onScroll() {
    if (lastX >= 0 && ui && ui.picking) { const el = elementAt(lastX, lastY); if (el && !narrowStack.length) target = el; update(); }
  }

  function startPicker() {
    const u = getUI();
    if (u.picking) return;
    u.picking = true;
    u.shield.style.display = 'block';
    u.bar.style.display = 'flex';
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', update, true);
  }

  function stopPicker() {
    if (!ui || !ui.picking) return;
    ui.picking = false;
    target = null; narrowStack = [];
    ui.shield.style.display = 'none';
    ui.bar.style.display = 'none';
    ui.hl.style.display = 'none';
    ui.tip.style.display = 'none';
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', update, true);
  }

  function toast(msg, withUndo) {
    const u = getUI();
    u.toastMsg.textContent = msg;
    u.toastUndo.style.display = withUndo ? '' : 'none';
    u.toast.style.display = 'flex';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { u.toast.style.display = 'none'; }, 6000);
  }

  // ---------- Peek (temporarily show a hidden item, outlined) ----------
  let peekTimer = null;
  function peek(id) {
    const rule = site.rules.find(r => r.id === id);
    if (!rule) return 0;
    clearTimeout(peekTimer);
    peekId = id;
    render();
    peekStyle.textContent = `${rule.selector}{outline:3px dashed #ff3b6b!important;outline-offset:-3px!important;}`;
    const found = matches(rule.selector);
    if (found[0]) found[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    peekTimer = setTimeout(() => { peekId = null; peekStyle.textContent = ''; render(); }, 4000);
    return found.length;
  }

  // ---------- Messages ----------
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    switch (msg && msg.type) {
      case 'toggle-picker': (ui && ui.picking) ? stopPicker() : startPicker(); reply({ ok: true }); break;
      case 'start-picker': startPicker(); reply({ ok: true }); break;
      case 'stop-picker': stopPicker(); reply({ ok: true }); break;
      case 'undo': undoLast().then(r => reply({ ok: true, removed: r })); return true;
      case 'peek': reply({ ok: true, count: peek(msg.id) }); break;
      case 'match-counts': reply({ ok: true, counts: Object.fromEntries(site.rules.map(r => [r.id, matches(r.selector).length])) }); break;
      case 'ping': reply({ ok: true, host: HOST }); break;
    }
  });

  load();
})();
