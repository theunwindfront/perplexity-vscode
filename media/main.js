// Webview UI for Perplexity Chat (sidebar and editor tabs).
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const messages = $('messages'), input = $('input'), status = $('status');
  let liveEl = null, liveSteps = null;
  let state = { selection: {}, models: null, slash: [], attachments: [], settings: {} };
  const S = () => state.settings || {};
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const cap = (x) => (x ? x[0].toUpperCase() + x.slice(1) : x);
  const fmtTime = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

  // ---------------- Markdown (escape first, then format)
  function md(src) {
    const blocks = [];
    src = String(src || '').replace(/```([\w+-]*)[^\n]*\n([\s\S]*?)(```|$)/g, (_, lang, code) => { blocks.push({ lang, code: code.replace(/\n$/, '') }); return `\u0000${blocks.length - 1}\u0000`; });
    const inline = (t) => esc(t)
      .replace(/`([^`]+)`/g, (m, c) => /^[\w./-]+\.\w{1,6}(#L\d+(-\d+)?|:\d+)?$/.test(c) ? `<code class="file" data-file="${c}">${c}</code>` : `<code>${c}</code>`)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="#" data-url="$2">$1</a>')
      .replace(/(^|\s)@([\w./-]+\.\w{1,6}(?:#L\d+(?:-\d+)?)?)/g, '$1<code class="file" data-file="$2">@$2</code>');
    let html = '', list = null, table = null;
    const close = () => { if (list) { html += `</${list}>`; list = null; } if (table) { html += '</tbody></table>'; table = null; } };
    for (const line of src.split('\n')) {
      let m;
      if ((m = line.match(/^\u0000(\d+)\u0000$/))) {
        close(); const b = blocks[+m[1]], i = +m[1], shell = /^(sh|bash|zsh|shell|console|powershell|ps1|cmd)$/i.test(b.lang);
        html += `<div class="code"><div class="code-bar"><span>${esc(b.lang || 'code')}</span><span>` +
          `<button data-act="copy" data-i="${i}">Copy</button><button data-act="insert" data-i="${i}">Insert</button><button data-act="newFile" data-i="${i}">New file</button>` +
          (shell ? `<button data-act="run" data-i="${i}">Run</button>` : '') + `</span></div><pre><code>${esc(b.code)}</code></pre></div>`;
      } else if ((m = line.match(/^(#{1,4})\s+(.*)/))) { close(); html += `<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`; }
      else if (/^\s*\|.*\|\s*$/.test(line)) {
        if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
        const cells = line.trim().slice(1, -1).split('|').map((c) => inline(c.trim()));
        if (!table) { close(); html += '<table><thead><tr>' + cells.map((c) => `<th>${c}</th>`).join('') + '</tr></thead><tbody>'; table = 1; }
        else html += '<tr>' + cells.map((c) => `<td>${c}</td>`).join('') + '</tr>';
      }
      else if ((m = line.match(/^\s*>\s?(.*)/))) { close(); html += `<blockquote>${inline(m[1])}</blockquote>`; }
      else if ((m = line.match(/^\s*[-*]\s+(.*)/))) { if (list !== 'ul') { close(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
      else if ((m = line.match(/^\s*\d+\.\s+(.*)/))) { if (list !== 'ol') { close(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
      else if (/^\s*---+\s*$/.test(line)) { close(); html += '<hr>'; }
      else if (!line.trim()) close();
      else { close(); html += `<p>${inline(line)}</p>`; }
    }
    close();
    const el = document.createElement('div'); el.innerHTML = html;
    el.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => {
      const blk = blocks[b.dataset.i];
      if (b.dataset.act === 'copy') { navigator.clipboard.writeText(blk.code); b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy'), 1200); }
      else vscode.postMessage({ type: b.dataset.act === 'run' ? 'runInTerminal' : b.dataset.act, text: blk.code, lang: blk.lang });
    }));
    el.querySelectorAll('a[data-url]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); vscode.postMessage({ type: 'openWeb', url: a.dataset.url }); }));
    el.querySelectorAll('[data-file]').forEach((c) => (c.onclick = () => vscode.postMessage({ type: 'openFile', path: c.dataset.file })));
    return el;
  }

  function stepsEl(steps) {
    const d = document.createElement('details'); d.className = 'steps';
    if (!S().focusView) d.open = true;
    d.innerHTML = `<summary>${steps.length} step${steps.length === 1 ? '' : 's'}</summary>` + steps.map((s) =>
      `<div class="step ${esc(s.status || '')}"><span class="dot"></span>${esc(s.title)}${s.detail ? `<pre>${esc(String(s.detail).slice(0, 2000))}</pre>` : ''}</div>`).join('');
    return d;
  }

  function addMessage(role, text, extra = {}) {
    const wrap = document.createElement('div'); wrap.className = 'msg ' + role;
    if (S().timestamps && extra.at) { const t = document.createElement('div'); t.className = 'ts'; t.textContent = fmtTime(extra.at); wrap.appendChild(t); }
    if (role === 'assistant') { liveSteps = document.createElement('div'); liveSteps.className = 'steps-wrap'; if (extra.steps && extra.steps.length) liveSteps.appendChild(stepsEl(extra.steps)); wrap.appendChild(liveSteps); }
    const body = document.createElement('div'); body.className = 'body';
    if (role === 'user') { body.textContent = text; body.title = 'Click to edit and resend'; body.onclick = () => { input.value = text.replace(/\n\[(attached|\+ editor).*$/gm, ''); input.focus(); }; }
    else if (role === 'assistant') body.appendChild(md(text || '…'));
    else body.textContent = text;
    wrap.appendChild(body);
    if (role === 'assistant' && extra.credits != null) { const c = document.createElement('div'); c.className = 'ts'; c.textContent = `~${extra.credits} credits`; wrap.appendChild(c); }
    messages.appendChild(wrap);
    messages.scrollTop = messages.scrollHeight;
    return body;
  }

  function load(chat) {
    messages.innerHTML = ''; liveEl = null;
    $('title').textContent = (chat && chat.title) || 'New chat';
    if (!chat || !chat.messages.length) {
      messages.innerHTML = `<div class="empty"><h3>Perplexity</h3><p>Ask anything about your code.</p><ul>
        <li><b>@</b> mention files, <b>/</b> for commands</li><li>Paste or attach images, record voice with Mic</li>
        <li>Right-click code → Add to Chat, or use Fix with Perplexity on errors</li></ul></div>`;
      return;
    }
    if (chat.url) { const a = document.createElement('a'); a.className = 'weblink'; a.href = '#'; a.textContent = 'Open on perplexity.ai'; a.onclick = (e) => { e.preventDefault(); vscode.postMessage({ type: 'openWeb', url: chat.url }); }; messages.appendChild(a); }
    chat.messages.forEach((m, i) => { const el = addMessage(m.role, m.text, m); if (i === chat.messages.length - 1 && m.role === 'assistant') liveEl = el; });
  }

  // ---------------- state / model picker
  const sel = () => state.selection || {};
  // The model in use: this chat's own model once it has a session, otherwise the picker's choice.
  function renderModel() {
    const next = state.modelInfo || { label: 'Default', tip: '' };
    const inUse = (state.hasSession && state.chatModel) || next;
    $('modelBtn').textContent = inUse.label + ' ▾';
    $('modelBtn').title = [inUse.tip, state.hasSession ? 'This chat keeps its model. The picker applies to new chats.' : 'Click to change model, reasoning and speed.'].filter(Boolean).join('\n');
    $('modelNote').textContent = state.hasSession && state.chatModel && next.label !== inUse.label ? 'New chats: ' + next.label : '';
  }
  function renderState() {
    renderModel();
    $('mic').classList.toggle('rec', !!state.recording); $('mic').textContent = state.recording ? 'Stop rec' : 'Mic';
    $('title').textContent = state.title || 'New chat';
    $('send').disabled = !!state.busy; $('stop').classList.toggle('hidden', !state.busy);
    input.placeholder = S().ctrlEnter ? 'Ask Perplexity… (Ctrl+Enter to send, @ files, / commands)' : 'Ask Perplexity… (Enter to send, Shift+Enter newline, @ files, / commands)';
    const chips = $('chips'); chips.innerHTML = '';
    const chip = (t, onx) => { const c = document.createElement('span'); c.className = 'chip'; c.textContent = t;
      if (onx) { const x = document.createElement('button'); x.textContent = '×'; x.onclick = onx; c.appendChild(x); } chips.appendChild(c); };
    state.attachments.forEach((a, i) => chip((a.image ? 'Image: ' : 'File: ') + a.name, () => vscode.postMessage({ type: 'removeAttachment', index: i })));
    if (state.skill) chip('Skill: ' + state.skill);
    if (state.incognito) chip('Incognito');
    if (!$('picker').classList.contains('hidden')) renderPicker();
  }

  let pickerView = 'root';
  const setSel = (patch) => vscode.postMessage({ type: 'setModel', selection: Object.assign({}, sel(), patch) });
  function renderPicker() {
    const p = $('picker'); p.innerHTML = '';
    const row = (label, value, on, checked) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'pick-row' + (checked ? ' on' : '');
      b.innerHTML = `<span>${esc(label)}${checked ? ' ✓' : ''}</span><small>${esc(value || '')}</small>`; b.onclick = (e) => { e.stopPropagation(); on(); }; p.appendChild(b); };
    const go = (v) => () => { pickerView = v; renderPicker(); };
    if (!state.models) { p.textContent = 'Loading models…'; return; }
    const s = sel(), m = state.models.models.find((x) => x.model === s.model);
    if (pickerView === 'root') {
      const info = state.modelInfo || {};
      row('Presets', s.mode ? cap(s.mode) : s.model ? '—' : (info.head || 'Default'), go('modes'));
      row('Model', m ? m.label : (info.name || 'Default'), go('models'));
      if (!s.mode) {
        row('Reasoning', cap(s.effort || (m && m.default_effort) || 'default'), go('effort'));
        if (m && m.speeds && m.speeds.length) row('Speed', s.speed || 'Normal', go('speed'));
      }
      row('Reset to default', '', () => setSel({ mode: '', model: '', effort: '', speed: '' }));
      const n = document.createElement('div'); n.className = 'pick-note'; n.textContent = 'Applies to new chats.'; p.appendChild(n);
    } else {
      row('‹ Back', '', go('root'));
      if (pickerView === 'modes') state.models.modes.forEach((x) => row(x.label, x.description, () => { setSel({ mode: x.mode, model: '', effort: '', speed: '' }); pickerView = 'root'; }, s.mode === x.mode));
      if (pickerView === 'models') state.models.models.forEach((x) => row(x.label + (x.tag ? ' · ' + x.tag : ''), x.description, () => { setSel({ mode: '', model: x.model, effort: '', speed: '' }); pickerView = 'root'; }, s.model === x.model && !s.mode));
      if (pickerView === 'effort') ((m && m.efforts) || ['low', 'medium', 'high']).forEach((e) => row(cap(e), m && m.default_effort === e ? 'default' : '', () => { setSel({ effort: e }); pickerView = 'root'; }, s.effort === e));
      if (pickerView === 'speed') m.speeds.forEach((x) => row(x.label, x.label === 'Normal' ? 'Normal credit usage' : 'Increased credit usage', () => { setSel({ speed: x.label }); pickerView = 'root'; }, (s.speed || 'Normal') === x.label));
    }
  }
  const openPicker = () => { $('picker').classList.remove('hidden'); pickerView = 'root'; vscode.postMessage({ type: 'loadModels' }); renderPicker(); };
  $('modelBtn').onclick = (e) => { e.stopPropagation(); if ($('picker').classList.contains('hidden')) openPicker(); else $('picker').classList.add('hidden'); };
  document.addEventListener('click', (e) => { if (!e.target.closest('#picker')) $('picker').classList.add('hidden'); });

  // ---------------- composer tools
  $('attach').onclick = () => vscode.postMessage({ type: 'pickFiles' });
  $('mic').onclick = () => vscode.postMessage({ type: 'mic' });
  $('mention').onclick = () => { insertAtCursor('@'); updatePopup(); };
  $('tbNew').onclick = () => vscode.postMessage({ type: 'newChat' });
  $('tbHistory').onclick = () => openHistory('');
  input.addEventListener('paste', (e) => {
    for (const it of e.clipboardData.items) if (it.type.startsWith('image/')) {
      e.preventDefault(); const r = new FileReader(); r.onload = () => vscode.postMessage({ type: 'pasteImage', dataUrl: r.result }); r.readAsDataURL(it.getAsFile());
    }
  });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    for (const f of e.dataTransfer.files || []) if (f.type.startsWith('image/')) { const r = new FileReader(); r.onload = () => vscode.postMessage({ type: 'pasteImage', dataUrl: r.result }); r.readAsDataURL(f); }
    const uris = e.dataTransfer.getData('text/uri-list');
    if (uris) insertAtCursor(uris.split(/\r?\n/).filter(Boolean).map((u) => '@' + decodeURIComponent(u.replace(/^file:\/\//, ''))).join(' ') + ' ');
  });
  function insertAtCursor(t) {
    const a = input.selectionStart, b = input.selectionEnd;
    input.value = input.value.slice(0, a) + t + input.value.slice(b);
    input.selectionStart = input.selectionEnd = a + t.length; input.focus(); autoGrow();
  }
  const autoGrow = () => { input.style.height = 'auto'; input.style.height = Math.min(240, input.scrollHeight) + 'px'; };

  // ---------------- popup: slash commands and @-mentions
  let popIdx = 0, popItems = [], popKind = null, mentionTimer;
  function currentToken() {
    const before = input.value.slice(0, input.selectionStart);
    const m = /(^|\s)@([^\s@]*)$/.exec(before); if (m) return { kind: 'mention', q: m[2], start: before.length - m[2].length - 1 };
    if (/^\/\S*$/.test(input.value)) return { kind: 'slash', q: input.value };
    return null;
  }
  function updatePopup() {
    const tok = currentToken(), box = $('slash');
    if (!tok) { box.classList.add('hidden'); popItems = []; popKind = null; return; }
    popKind = tok.kind;
    if (tok.kind === 'slash') { popItems = state.slash.filter(([c]) => c.startsWith(tok.q)).map(([c, d]) => ({ label: c, desc: d, value: c + ' ' })); drawPopup(); }
    else { clearTimeout(mentionTimer); mentionTimer = setTimeout(() => vscode.postMessage({ type: 'mentionSearch', query: tok.q }), 120); }
  }
  function drawPopup() {
    const box = $('slash');
    if (!popItems.length) { box.classList.add('hidden'); return; }
    popIdx = Math.min(popIdx, popItems.length - 1); box.innerHTML = ''; box.classList.remove('hidden');
    popItems.forEach((it, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'pick-row' + (i === popIdx ? ' on' : '');
      b.innerHTML = `<span>${esc(it.label)}</span><small>${esc(it.desc || '')}</small>`; b.onmousedown = (e) => { e.preventDefault(); choose(i); }; box.appendChild(b); });
    if (popKind === 'mention') { const b = document.createElement('button'); b.type = 'button'; b.className = 'pick-row'; b.innerHTML = '<span>Browse…</span><small>pick files or folders</small>';
      b.onmousedown = (e) => { e.preventDefault(); removeMentionToken(); vscode.postMessage({ type: 'pickMention' }); }; box.appendChild(b); }
  }
  function removeMentionToken() { const tok = currentToken(); if (tok && tok.kind === 'mention') { input.value = input.value.slice(0, tok.start) + input.value.slice(input.selectionStart); input.selectionStart = input.selectionEnd = tok.start; } }
  function choose(i) {
    const it = popItems[i]; if (!it) return;
    if (popKind === 'slash') input.value = it.value;
    else { const tok = currentToken(); const end = input.selectionStart; input.value = input.value.slice(0, tok.start) + '@' + it.value + ' ' + input.value.slice(end); input.selectionStart = input.selectionEnd = tok.start + it.value.length + 2; }
    $('slash').classList.add('hidden'); popItems = []; input.focus();
  }
  input.addEventListener('input', () => { popIdx = 0; updatePopup(); autoGrow(); });
  input.addEventListener('click', updatePopup);

  // ---------------- send / keys
  function submit() {
    const v = input.value.trim(); if (!v && !state.attachments.length) return;
    const m = /^(\/[a-z]+)(?:\s+([\s\S]*))?$/.exec(v);
    if (m && state.slash.some(([c]) => c === m[1])) vscode.postMessage({ type: 'slash', cmd: m[1], arg: (m[2] || '').trim() });
    else { vscode.postMessage({ type: 'send', text: input.value, includeContext: $('ctx').checked }); $('ctx').checked = false; }
    input.value = ''; autoGrow(); $('slash').classList.add('hidden'); popItems = [];
    if (S().scrollOnSend !== false) messages.scrollTop = messages.scrollHeight;
  }
  $('composer').onsubmit = (e) => { e.preventDefault(); submit(); };
  input.onkeydown = (e) => {
    if (popItems.length && !$('slash').classList.contains('hidden')) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); popIdx = (popIdx + (e.key === 'ArrowDown' ? 1 : -1) + popItems.length) % popItems.length; drawPopup(); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && popKind === 'mention')) { e.preventDefault(); choose(popIdx); return; }
      if (e.key === 'Escape') { e.preventDefault(); $('slash').classList.add('hidden'); popItems = []; return; }
    }
    if (e.key === 'Enter') {
      const ctrl = e.ctrlKey || e.metaKey;
      if (S().ctrlEnter ? ctrl : !e.shiftKey && !ctrl) { e.preventDefault(); submit(); }
    }
    if (e.key === 'ArrowUp' && !input.value) { const u = [...document.querySelectorAll('.msg.user .body')].pop(); if (u) { e.preventDefault(); u.click(); } }
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('picker').classList.contains('hidden')) return $('picker').classList.add('hidden');
      if (!$('history').classList.contains('hidden')) return $('history').classList.add('hidden');
      if (state.busy && S().escStops !== false) vscode.postMessage({ type: 'stop' });
    }
    if (e.ctrlKey && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); navPrompt(e.key === 'ArrowDown' ? 1 : -1); }
  });
  $('stop').onclick = () => vscode.postMessage({ type: 'stop' });

  let navIdx = -1;
  function navPrompt(dir) {
    const list = [...document.querySelectorAll('.msg.user')]; if (!list.length) return;
    navIdx = navIdx < 0 ? (dir > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, navIdx + dir));
    list.forEach((x) => x.classList.remove('nav')); list[navIdx].classList.add('nav'); list[navIdx].scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  // ---------------- quote selected reply text
  const quoteBtn = $('quoteBtn');
  document.addEventListener('selectionchange', () => {
    const s = window.getSelection(), t = s && s.toString().trim();
    if (!t || !s.anchorNode || !messages.contains(s.anchorNode)) { quoteBtn.classList.add('hidden'); return; }
    const r = s.getRangeAt(0).getBoundingClientRect();
    quoteBtn.style.top = Math.max(0, r.top - 26) + 'px'; quoteBtn.style.left = Math.max(4, r.left) + 'px'; quoteBtn.classList.remove('hidden');
  });
  function quoteSelection() {
    const t = window.getSelection().toString().trim(); if (!t) return;
    insertAtCursor(t.split('\n').map((l) => '> ' + l).join('\n') + '\n\n'); quoteBtn.classList.add('hidden');
  }
  quoteBtn.onmousedown = (e) => { e.preventDefault(); quoteSelection(); };

  // ---------------- history overlay
  function renderHistory({ local, remote, loading }) {
    const list = $('histList'); list.innerHTML = '';
    const section = (title, items) => {
      const h = document.createElement('div'); h.className = 'hist-sec'; h.textContent = title; list.appendChild(h);
      if (!items.length) { const e = document.createElement('div'); e.className = 'hist-empty'; e.textContent = 'None'; list.appendChild(e); }
      items.forEach((it) => {
        const b = document.createElement('button'); b.className = 'hist-item';
        b.innerHTML = `<span>${esc(it.title || 'Untitled')}</span><small>${it.updated ? new Date(it.updated).toLocaleString() : ''}${it.status ? ' · ' + esc(it.status) : ''}</small>`;
        b.onclick = () => { $('history').classList.add('hidden'); vscode.postMessage(it.source === 'local' ? { type: 'openLocal', id: it.id } : { type: 'openRemote', id: it.id, title: it.title }); };
        list.appendChild(b);
      });
    };
    section('In this editor', local);
    if (loading) { const l = document.createElement('div'); l.className = 'hist-empty'; l.textContent = 'Loading Perplexity sessions…'; list.appendChild(l); }
    else if (remote) section('Perplexity sessions', remote);
  }
  const openHistory = (q) => { if (typeof q === 'string') $('histSearch').value = q; $('history').classList.remove('hidden'); $('histSearch').focus(); vscode.postMessage({ type: 'history', search: $('histSearch').value.trim() }); };
  $('histClose').onclick = () => $('history').classList.add('hidden');
  let ht; $('histSearch').oninput = () => { clearTimeout(ht); ht = setTimeout(() => openHistory(), 400); };

  function card(cls, html, buttons) {
    const c = document.createElement('div'); c.className = 'card ' + cls; c.innerHTML = html;
    const row = document.createElement('div'); row.className = 'card-btns';
    buttons.forEach(([label, fn]) => { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { fn(); c.remove(); }; row.appendChild(b); });
    c.appendChild(row); messages.appendChild(c); messages.scrollTop = messages.scrollHeight;
  }

  // ---------------- messages from the extension
  window.addEventListener('message', ({ data: m }) => {
    switch (m.type) {
      case 'load': load(m.chat); break;
      case 'state': state = Object.assign(state, m); renderState(); break;
      case 'stream':
        if (liveEl) { liveEl.innerHTML = ''; liveEl.appendChild(md(m.text || '…')); }
        if (liveSteps && m.steps && m.steps.length) { const open = liveSteps.querySelector('details') ? liveSteps.querySelector('details').open : !S().focusView; liveSteps.innerHTML = ''; const d = stepsEl(m.steps); d.open = open; liveSteps.appendChild(d); }
        messages.scrollTop = messages.scrollHeight; break;
      case 'status': status.textContent = m.text || ''; break;
      case 'error': addMessage('error', m.text); break;
      case 'info': addMessage('info', m.text); break;
      case 'side': { const b = addMessage('assistant', ''); b.parentElement.classList.add('side'); b.innerHTML = ''; b.appendChild(md(`**Side question:** ${m.question}\n\n${m.text}`)); break; }
      case 'busy': state.busy = m.busy; renderState(); if (!m.busy) status.textContent = ''; break;
      case 'history': renderHistory(m); break;
      case 'openHistory': openHistory(m.search || ''); break;
      case 'openPicker': openPicker(); break;
      case 'mentions': if (popKind === 'mention') { popItems = m.items.map((f) => ({ label: f, value: f })); drawPopup(); } break;
      case 'insertText':
        if (m.replace) input.value = '';
        insertAtCursor(m.text); if (m.send) submit(); break;
      case 'focus': input.focus(); break;
      case 'focusLast': { const l = [...messages.querySelectorAll('.msg')].pop(); if (l) { l.scrollIntoView(); l.tabIndex = -1; l.focus(); } break; }
      case 'navPrompt': navPrompt(m.dir); break;
      case 'quoteSelection': quoteSelection(); break;
      case 'interaction':
        card('warn', `<b>Perplexity asked:</b> ${esc(m.title)}<br><small>${m.mode === 'deny' ? 'It was declined automatically so the turn could continue.' : 'The turn is paused. Answer it on the web, then Refresh.'}</small>`,
          [['Open on web', () => vscode.postMessage({ type: 'openWeb', url: m.url })], ['Refresh', () => vscode.postMessage({ type: 'refresh' })]]);
        break;
      case 'changes':
        card('ok', `<b>${m.count} file${m.count === 1 ? '' : 's'} changed</b> in your workspace.`, [['Review changes', () => vscode.postMessage({ type: 'review' })]]);
        break;
    }
  });
  vscode.postMessage({ type: 'ready' });
})();
