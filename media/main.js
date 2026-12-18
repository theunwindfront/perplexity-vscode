// Webview UI for a Perplexity chat tab.
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const scroller = $('messages'), thread = $('thread'), input = $('input'), status = $('status');
  let liveEl = null, liveSteps = null, chatModelLabel = '', ctxOn = false, stick = true;
  let state = { selection: {}, models: null, slash: [], attachments: [], settings: {} };
  const S = () => state.settings || {};
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const cap = (x) => (x ? x[0].toUpperCase() + x.slice(1) : x);
  const LOGO = document.body.dataset.logo || '';
  const fmtTime = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

  // ---------------- icons (inline SVG, 16px grid, drawn with the text colour)
  const I = {
    mic: '<rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2"/>',
    attach: '<path d="M13.2 7.3l-5.4 5.4a3.1 3.1 0 0 1-4.4-4.4l5.7-5.7a2.1 2.1 0 0 1 3 3L6.6 11.1a1.1 1.1 0 0 1-1.6-1.6l4.9-4.9"/>',
    at: '<circle cx="8" cy="8" r="2.6"/><path d="M10.6 5.6v3.1a1.6 1.6 0 0 0 3.2 0V8a5.8 5.8 0 1 0-2.4 4.7"/>',
    filecode: '<path d="M9 1.8H4.5a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5.3zM9 1.8v3.5h3.5"/><path d="M6.8 8.4L5.4 9.9l1.4 1.5M9.2 8.4l1.4 1.5-1.4 1.5"/>',
    file: '<path d="M9 1.8H4.5a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5.3zM9 1.8v3.5h3.5"/>',
    image: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.8" cy="6.5" r="1.1"/><path d="M2.5 11.5l3.3-3.1 2.4 2.1 2-1.7 3.3 2.9"/>',
    send: '<path d="M8 13V3.2M3.6 7.4L8 3l4.4 4.4"/>',
    stop: '<rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1.6" fill="currentColor" stroke="none"/>',
    down: '<path d="M8 3v9.8M3.6 8.6L8 13l4.4-4.4"/>',
    history: '<path d="M2.6 8a5.4 5.4 0 1 0 1.7-3.9M2.6 2.6v2.9h2.9M8 5.1v3.1l2.1 1.3"/>',
    newchat: '<path d="M13 8.6v3.2a1.5 1.5 0 0 1-1.5 1.5H4.2a1.5 1.5 0 0 1-1.5-1.5V4.5A1.5 1.5 0 0 1 4.2 3h3.2"/><path d="M11.7 2.3l2 2-5 5-2.6.6.6-2.6z"/>',
    external: '<path d="M9.3 2.8h3.9v3.9M13.2 2.8L7.6 8.4M11.3 9.4v2.5a1.2 1.2 0 0 1-1.2 1.2H4a1.2 1.2 0 0 1-1.2-1.2V5.8A1.2 1.2 0 0 1 4 4.6h2.5"/>',
    copy: '<rect x="5.6" y="5.6" width="7.8" height="7.8" rx="1.5"/><path d="M10.4 5.6V4.1a1.5 1.5 0 0 0-1.5-1.5H4.1a1.5 1.5 0 0 0-1.5 1.5v4.8a1.5 1.5 0 0 0 1.5 1.5h1.5"/>',
    check: '<path d="M3 8.6l3.2 3.2L13 5"/>',
    insert: '<path d="M8 2.4v7.2M5 6.7l3 3 3-3M3 13.4h10"/>',
    newfile: '<path d="M9 1.8H4.5a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5.3zM9 1.8v3.5h3.5M8 7.6v4M6 9.6h4"/>',
    play: '<path d="M5.2 3.4v9.2l7.4-4.6z" fill="currentColor" stroke="none"/>',
    close: '<path d="M4 4l8 8M12 4l-8 8"/>',
    chevdown: '<path d="M4.2 6.2L8 10l3.8-3.8"/>',
    chevright: '<path d="M6.2 4.2L10 8l-3.8 3.8"/>',
    chevleft: '<path d="M9.8 4.2L6 8l3.8 3.8"/>',
    quote: '<path d="M2.8 9.6c0-3 1.2-4.7 3.4-5.6M2.8 9.6h3v3h-3zM9.4 9.6c0-3 1.2-4.7 3.4-5.6M9.4 9.6h3v3h-3z"/>',
    edit: '<path d="M11.2 2.6l2.2 2.2-7.4 7.4-2.9.7.7-2.9z"/>',
    search: '<circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2l3.4 3.4"/>',
    refresh: '<path d="M13.2 8a5.2 5.2 0 1 1-1.6-3.8M13.3 2.6v2.9h-2.9"/>',
    diff: '<path d="M5 2.5v6M2.2 5.5h5.6M2.5 12.5h5M10 5.5h3.8M10 12.5h3.8M11.9 10.6v3.8"/>',
    warn: '<path d="M8 2.4l6 10.6H2zM8 6.6v3M8 11.4v.2"/>',
    info: '<circle cx="8" cy="8" r="5.6"/><path d="M8 7.4v3.4M8 5.2v.2"/>',
    spark: '<path d="M8 1.8l1.5 4.7 4.7 1.5-4.7 1.5L8 14.2 6.5 9.5 1.8 8l4.7-1.5z" fill="currentColor" stroke="none"/>',
    steps: '<path d="M2.6 4h1.2M6 4h7.4M2.6 8h1.2M6 8h7.4M2.6 12h1.2M6 12h7.4"/>',
    lock: '<rect x="3.4" y="7" width="9.2" height="6.4" rx="1.4"/><path d="M5.4 7V5.2a2.6 2.6 0 0 1 5.2 0V7"/>',
    bolt: '<path d="M8.8 1.8L3.6 9h3.6l-.8 5.2L11.8 7H8z"/>',
  };
  const ic = (n) => `<svg class="i" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n] || ''}</svg>`;
  document.querySelectorAll('[data-icon]').forEach((el) => el.insertAdjacentHTML('afterbegin', ic(el.dataset.icon)));
  $('modelBtn').insertAdjacentHTML('beforeend', ic('chevdown'));
  function iconBtn(name, title, onClick, cls = 'ib sm') {
    const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.title = title; b.setAttribute('aria-label', title); b.innerHTML = ic(name);
    b.onclick = (e) => { e.stopPropagation(); onClick(b); }; return b;
  }
  const flashCheck = (b, name) => { b.innerHTML = ic('check'); setTimeout(() => (b.innerHTML = ic(name)), 1200); };

  // ---------------- scrolling: follow the reply unless the reader scrolled up
  const toBottom = (force) => { if (force) stick = true; if (stick) scroller.scrollTop = scroller.scrollHeight; };
  scroller.addEventListener('scroll', () => {
    stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
    $('toBottom').classList.toggle('hidden', stick);
  });
  $('toBottom').onclick = () => toBottom(true);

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
    const close = () => { if (list) { html += `</${list}>`; list = null; } if (table) { html += '</tbody></table></div>'; table = null; } };
    const act = (a, icon, title, i) => `<button type="button" class="ib sm" data-act="${a}" data-ic="${icon}" data-i="${i}" title="${title}" aria-label="${title}">${ic(icon)}</button>`;
    for (const line of src.split('\n')) {
      let m;
      if ((m = line.match(/^\u0000(\d+)\u0000$/))) {
        close(); const b = blocks[+m[1]], i = +m[1], shell = /^(sh|bash|zsh|shell|console|powershell|ps1|cmd)$/i.test(b.lang);
        html += `<div class="code"><div class="code-bar"><span class="lang">${esc(b.lang || 'code')}</span><span class="code-acts">` +
          (shell ? act('runInTerminal', 'play', 'Run in terminal', i) : '') + act('insert', 'insert', 'Insert at cursor', i) + act('newFile', 'newfile', 'Open as new file', i) + act('copy', 'copy', 'Copy', i) +
          `</span></div><pre><code>${esc(b.code)}</code></pre></div>`;
      } else if ((m = line.match(/^(#{1,4})\s+(.*)/))) { close(); html += `<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`; }
      else if (/^\s*\|.*\|\s*$/.test(line)) {
        if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
        const cells = line.trim().slice(1, -1).split('|').map((c) => inline(c.trim()));
        if (!table) { close(); html += '<div class="tablewrap"><table><thead><tr>' + cells.map((c) => `<th>${c}</th>`).join('') + '</tr></thead><tbody>'; table = 1; }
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
    const el = document.createElement('div'); el.className = 'md'; el.innerHTML = html;
    el.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => {
      const blk = blocks[b.dataset.i];
      if (b.dataset.act === 'copy') { navigator.clipboard.writeText(blk.code); flashCheck(b, 'copy'); }
      else { vscode.postMessage({ type: b.dataset.act, text: blk.code, lang: blk.lang }); if (b.dataset.act === 'insert') flashCheck(b, b.dataset.ic); }
    }));
    el.querySelectorAll('a[data-url]').forEach((a) => { a.title = a.dataset.url; a.onclick = (e) => { e.preventDefault(); vscode.postMessage({ type: 'openWeb', url: a.dataset.url }); }; });
    el.querySelectorAll('[data-file]').forEach((c) => { c.title = 'Open ' + c.dataset.file; c.onclick = () => vscode.postMessage({ type: 'openFile', path: c.dataset.file }); });
    return el;
  }

  const dots = () => { const d = document.createElement('div'); d.className = 'dots'; d.setAttribute('aria-label', 'Working'); d.innerHTML = '<i></i><i></i><i></i>'; return d; };
  function fillBody(el, text, live) { el.innerHTML = ''; if (text) el.appendChild(md(text)); else if (live) el.appendChild(dots()); else { el.innerHTML = '<span class="muted">No reply.</span>'; } }

  function stepsEl(steps) {
    const d = document.createElement('details'); d.className = 'steps';
    if (!S().focusView) d.open = true;
    const done = steps.filter((s) => s.status === 'completed').length, last = steps[steps.length - 1];
    d.innerHTML = `<summary>${ic('steps')}<span>${steps.length} step${steps.length === 1 ? '' : 's'}</span><span class="steps-last">${esc(done === steps.length ? 'done' : last.title)}</span>${ic('chevright')}</summary>` +
      '<div class="steps-list">' + steps.map((s) => `<div class="step ${esc(s.status || '')}"><span class="dot"></span><span>${esc(s.title)}</span>${s.detail ? `<pre>${esc(String(s.detail).slice(0, 2000))}</pre>` : ''}</div>`).join('') + '</div>';
    return d;
  }

  // "[voice message] text\n[attached: a, b]\n[+ editor context]" -> text plus tags
  function splitUser(text) {
    const tags = []; let t = String(text || '');
    if (/^\[voice message\]\s?/.test(t)) { tags.push(['mic', 'Voice message']); t = t.replace(/^\[voice message\]\s?/, ''); }
    t = t.replace(/\n?\[attached: ([^\]]*)\]/g, (_, list) => { list.split(',').forEach((f) => tags.push([/\.(png|jpe?g|gif|webp|bmp)$/i.test(f.trim()) ? 'image' : 'file', f.trim()])); return ''; });
    t = t.replace(/\n?\[\+ editor context\]/g, () => { tags.push(['filecode', 'Editor context']); return ''; });
    return { text: t.trim(), tags };
  }

  function addMessage(role, text, extra = {}) {
    const wrap = document.createElement('div'); wrap.className = 'msg ' + role;
    let body;
    if (role === 'user') {
      const u = splitUser(text);
      const bubble = document.createElement('div'); bubble.className = 'bubble';
      if (u.text) { body = document.createElement('div'); body.className = 'utext'; body.textContent = u.text; bubble.appendChild(body); }
      if (u.tags.length) { const row = document.createElement('div'); row.className = 'utags'; u.tags.forEach(([icon, label]) => { const c = document.createElement('span'); c.className = 'chip'; c.innerHTML = ic(icon) + `<span>${esc(label)}</span>`; row.appendChild(c); }); bubble.appendChild(row); }
      const meta = document.createElement('div'); meta.className = 'umeta';
      if (S().timestamps && extra.at) { const t = document.createElement('span'); t.className = 'ts'; t.textContent = fmtTime(extra.at); meta.appendChild(t); }
      meta.appendChild(iconBtn('copy', 'Copy message', (b) => { navigator.clipboard.writeText(u.text); flashCheck(b, 'copy'); }));
      meta.appendChild(iconBtn('edit', 'Edit and resend', () => { input.value = u.text; autoGrow(); input.focus(); }));
      wrap.appendChild(bubble); wrap.appendChild(meta);
      wrap.dataset.text = u.text;
    } else if (role === 'assistant') {
      const who = document.createElement('div'); who.className = 'who';
      who.innerHTML = `<img class="avatar" src="${esc(LOGO)}" alt=""><b>Perplexity</b>`;
      if (!extra.plain) { const tag = document.createElement('span'); tag.className = 'mtag'; tag.textContent = extra.model || chatModelLabel; if (!extra.model) tag.dataset.fb = '1'; who.appendChild(tag); }
      if (S().timestamps && extra.at) { const t = document.createElement('span'); t.className = 'ts'; t.textContent = fmtTime(extra.at); who.appendChild(t); }
      wrap.appendChild(who);
      liveSteps = document.createElement('div'); liveSteps.className = 'steps-wrap'; if (extra.steps && extra.steps.length) liveSteps.appendChild(stepsEl(extra.steps)); wrap.appendChild(liveSteps);
      body = document.createElement('div'); body.className = 'body'; fillBody(body, text, extra.live); wrap.appendChild(body);
      const foot = document.createElement('div'); foot.className = 'afoot';
      foot.appendChild(iconBtn('copy', 'Copy reply', (b) => { navigator.clipboard.writeText(body.dataset.raw || body.innerText); flashCheck(b, 'copy'); }));
      if (extra.credits != null) { const c = document.createElement('span'); c.className = 'ts'; c.textContent = `${extra.credits} credits`; foot.appendChild(c); }
      body.dataset.raw = text || ''; wrap.appendChild(foot);
    } else {
      wrap.innerHTML = `<span class="note-ic">${ic(role === 'error' ? 'warn' : 'info')}</span>`;
      body = document.createElement('div'); body.className = 'body'; body.textContent = text; wrap.appendChild(body);
    }
    thread.appendChild(wrap);
    toBottom();
    return body;
  }

  const SUGGEST = [
    ['filecode', 'Explain the open file', 'Explain what this file does and how its main parts fit together.', true],
    ['warn', 'Find bugs in this file', 'Look for bugs and risky code in this file. List each with its line and a fix.', true],
    ['diff', 'Review my uncommitted changes', 'Review my uncommitted git changes in this project and point out problems.', false],
    ['newfile', 'Write tests for this file', 'Write tests for this file, following the test setup this project already uses.', true],
  ];
  function emptyState() {
    const e = document.createElement('div'); e.className = 'empty';
    e.innerHTML = `<div class="logo"><img src="${esc(LOGO)}" alt=""></div><h2>What can I help with?</h2><p class="muted" id="emptyProject"></p><div class="suggest"></div><p class="muted small" id="emptyModel"></p>`;
    SUGGEST.forEach(([icon, label, prompt, ctx]) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'sug'; b.innerHTML = ic(icon) + `<span>${esc(label)}</span>`;
      b.onclick = () => { input.value = prompt; setCtx(ctx); autoGrow(); input.focus(); }; e.querySelector('.suggest').appendChild(b); });
    return e;
  }

  function load(chat, busy) {
    thread.innerHTML = ''; liveEl = null;
    chatModelLabel = (chat && chat.threadId && chat.model && chat.model.label) || '';
    vscode.setState({ chatId: chat ? chat.threadId || chat.id : null });
    $('title').textContent = (chat && chat.title) || 'New chat';
    if (!chat || !chat.messages.length) { thread.appendChild(emptyState()); renderModel(); return; }
    chat.messages.forEach((m, i) => {
      const lastOne = i === chat.messages.length - 1;
      const el = addMessage(m.role, m.text, Object.assign({}, m, { live: lastOne && busy }));
      if (lastOne && m.role === 'assistant') liveEl = el;
    });
    toBottom(true);
  }

  // ---------------- state / model
  const sel = () => state.selection || {};
  function renderModel() {
    const next = state.modelInfo || { label: 'Default', tip: '' };
    const inUse = (state.hasSession && state.chatModel) || next;
    $('modelLabel').textContent = inUse.label;
    $('modelBtn').title = [inUse.tip, state.hasSession ? 'This chat keeps its model. The picker applies to new chats.' : 'Click to change model, reasoning and speed.'].filter(Boolean).join('\n');
    $('modelNote').textContent = state.hasSession && state.chatModel && next.label !== inUse.label ? 'New chats: ' + next.label : '';
    const show = S().showModel !== false;
    $('chatModel').textContent = show ? inUse.label : '';
    document.body.classList.toggle('no-mtag', !show);
    if (state.hasSession && state.chatModel) { chatModelLabel = state.chatModel.label; document.querySelectorAll('.mtag[data-fb]').forEach((t) => (t.textContent = chatModelLabel)); }
    const em = $('emptyModel'); if (em) em.textContent = show ? 'Model: ' + next.label : '';
    const ep = $('emptyProject'); if (ep) ep.textContent = state.project ? 'Chats here are saved with the project “' + state.project + '”.' : 'Ask about your code, or anything else.';
  }
  function setCtx(on) {
    ctxOn = !!on; $('ctx').classList.toggle('on', ctxOn); $('ctx').setAttribute('aria-pressed', String(ctxOn)); renderChips();
  }
  function renderChips() {
    const chips = $('chips'); chips.innerHTML = '';
    const chip = (icon, t, onx, cls) => { const c = document.createElement('span'); c.className = 'chip ' + (cls || ''); c.innerHTML = ic(icon) + `<span>${esc(t)}</span>`;
      if (onx) c.appendChild(iconBtn('close', 'Remove', onx, 'x')); chips.appendChild(c); };
    (state.attachments || []).forEach((a, i) => chip(a.image ? 'image' : /\.wav$/i.test(a.name) ? 'mic' : 'file', a.name, () => vscode.postMessage({ type: 'removeAttachment', index: i })));
    if (ctxOn) chip('filecode', state.activeFile ? state.activeFile : 'Open file', () => setCtx(false));
    if (state.skill) chip('bolt', 'Skill: ' + state.skill);
    if (state.incognito) chip('lock', 'Incognito');
    chips.classList.toggle('hidden', !chips.children.length);
  }
  function renderState() {
    renderModel(); renderChips();
    $('mic').classList.toggle('rec', !!state.recording);
    $('mic').title = state.recording ? 'Stop recording' : 'Record a voice message'; $('mic').setAttribute('aria-label', $('mic').title);
    $('mic').innerHTML = ic(state.recording ? 'stop' : 'mic');
    $('title').textContent = state.title || 'New chat';
    $('tbWeb').classList.toggle('hidden', !state.url);
    $('send').classList.toggle('hidden', !!state.busy); $('stop').classList.toggle('hidden', !state.busy);
    document.body.classList.toggle('busy', !!state.busy);
    input.placeholder = 'Ask anything about your code';
    $('keys').textContent = (S().ctrlEnter ? 'Ctrl+Enter to send' : 'Enter to send') + '  ·  / commands  ·  @ files';
    if (S().width) document.documentElement.style.setProperty('--w', Math.max(480, +S().width) + 'px');
    if (!$('picker').classList.contains('hidden')) renderPicker();
  }

  // ---------------- model picker
  let pickerView = 'root';
  const setSel = (patch) => vscode.postMessage({ type: 'setModel', selection: Object.assign({}, sel(), patch) });
  function renderPicker() {
    const p = $('picker'); p.innerHTML = '';
    const row = (label, value, on, opt = {}) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'pick-row' + (opt.on ? ' on' : '');
      b.innerHTML = (opt.back ? ic('chevleft') : '') + `<span class="pl">${esc(label)}</span><small>${esc(value || '')}</small>` + (opt.on ? ic('check') : opt.nav ? ic('chevright') : '');
      b.onclick = (e) => { e.stopPropagation(); on(); }; p.appendChild(b); };
    const go = (v) => () => { pickerView = v; renderPicker(); };
    if (!state.models) { p.innerHTML = '<div class="pick-note">Loading models…</div>'; return; }
    const s = sel(), m = state.models.models.find((x) => x.model === s.model), info = state.modelInfo || {};
    if (pickerView === 'root') {
      row('Preset', s.mode ? cap(s.mode) : s.model ? 'None' : (info.head || 'Default'), go('modes'), { nav: 1 });
      row('Model', m ? m.label : (info.name || 'Default'), go('models'), { nav: 1 });
      if (!s.mode) {
        row('Reasoning', cap(s.effort || (m && m.default_effort) || 'default'), go('effort'), { nav: 1 });
        if (m && m.speeds && m.speeds.length) row('Speed', s.speed || 'Normal', go('speed'), { nav: 1 });
      }
      row('Reset to default', '', () => setSel({ mode: '', model: '', effort: '', speed: '' }));
      const n = document.createElement('div'); n.className = 'pick-note'; n.textContent = 'Applies to new chats.'; p.appendChild(n);
    } else {
      row({ modes: 'Preset', models: 'Model', effort: 'Reasoning', speed: 'Speed' }[pickerView], '', go('root'), { back: 1 });
      if (pickerView === 'modes') state.models.modes.forEach((x) => row(x.label, x.description, () => { setSel({ mode: x.mode, model: '', effort: '', speed: '' }); pickerView = 'root'; }, { on: s.mode === x.mode }));
      if (pickerView === 'models') state.models.models.forEach((x) => row(x.label + (x.tag ? ' · ' + x.tag : ''), x.description, () => { setSel({ mode: '', model: x.model, effort: '', speed: '' }); pickerView = 'root'; }, { on: s.model === x.model && !s.mode }));
      if (pickerView === 'effort') ((m && m.efforts) || ['low', 'medium', 'high']).forEach((e) => row(cap(e), m && m.default_effort === e ? 'default' : '', () => { setSel({ effort: e }); pickerView = 'root'; }, { on: (s.effort || (m && m.default_effort)) === e }));
      if (pickerView === 'speed') m.speeds.forEach((x) => row(x.label, x.label === 'Normal' ? 'Normal credit usage' : 'Increased credit usage', () => { setSel({ speed: x.label }); pickerView = 'root'; }, { on: (s.speed || 'Normal') === x.label }));
    }
  }
  const openPicker = () => { $('picker').classList.remove('hidden'); pickerView = 'root'; vscode.postMessage({ type: 'loadModels' }); renderPicker(); };
  $('modelBtn').onclick = (e) => { e.stopPropagation(); if ($('picker').classList.contains('hidden')) openPicker(); else $('picker').classList.add('hidden'); };
  document.addEventListener('click', (e) => { if (!e.target.closest('#picker')) $('picker').classList.add('hidden'); });

  // ---------------- composer tools
  $('attach').onclick = () => vscode.postMessage({ type: 'pickFiles' });
  $('mic').onclick = () => vscode.postMessage({ type: 'mic' });
  $('mention').onclick = () => { insertAtCursor((input.value && !/\s$/.test(input.value.slice(0, input.selectionStart)) ? ' ' : '') + '@'); updatePopup(); };
  $('ctx').onclick = () => setCtx(!ctxOn);
  $('tbNew').onclick = () => vscode.postMessage({ type: 'newChat' });
  $('tbHistory').onclick = () => openHistory('');
  $('tbWeb').onclick = () => state.url && vscode.postMessage({ type: 'openWeb', url: state.url });
  $('composer').addEventListener('click', (e) => { if (e.target === $('composer') || e.target.classList.contains('bar')) input.focus(); });
  input.addEventListener('paste', (e) => {
    for (const it of e.clipboardData.items) if (it.type.startsWith('image/')) {
      e.preventDefault(); const r = new FileReader(); r.onload = () => vscode.postMessage({ type: 'pasteImage', dataUrl: r.result }); r.readAsDataURL(it.getAsFile());
    }
  });
  document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drag'); });
  document.addEventListener('dragleave', () => document.body.classList.remove('drag'));
  document.addEventListener('drop', (e) => {
    e.preventDefault(); document.body.classList.remove('drag');
    for (const f of e.dataTransfer.files || []) if (f.type.startsWith('image/')) { const r = new FileReader(); r.onload = () => vscode.postMessage({ type: 'pasteImage', dataUrl: r.result }); r.readAsDataURL(f); }
    const uris = e.dataTransfer.getData('text/uri-list');
    if (uris) insertAtCursor(uris.split(/\r?\n/).filter(Boolean).map((u) => '@' + decodeURIComponent(u.replace(/^file:\/\//, ''))).join(' ') + ' ');
  });
  function insertAtCursor(t) {
    const a = input.selectionStart, b = input.selectionEnd;
    input.value = input.value.slice(0, a) + t + input.value.slice(b);
    input.selectionStart = input.selectionEnd = a + t.length; input.focus(); autoGrow();
  }
  const autoGrow = () => { input.style.height = 'auto'; input.style.height = Math.min(260, input.scrollHeight) + 'px'; };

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
    if (!popItems.length && popKind !== 'mention') { box.classList.add('hidden'); return; }
    popIdx = Math.min(popIdx, Math.max(0, popItems.length - 1)); box.innerHTML = ''; box.classList.remove('hidden');
    popItems.forEach((it, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'pick-row' + (i === popIdx ? ' on' : '');
      b.innerHTML = (popKind === 'mention' ? ic('file') : '') + `<span class="pl">${esc(it.label)}</span><small>${esc(it.desc || '')}</small>`; b.onmousedown = (e) => { e.preventDefault(); choose(i); }; box.appendChild(b); });
    if (popKind === 'mention') { const b = document.createElement('button'); b.type = 'button'; b.className = 'pick-row'; b.innerHTML = ic('search') + '<span class="pl">Browse…</span><small>pick files or folders</small>';
      b.onmousedown = (e) => { e.preventDefault(); removeMentionToken(); $('slash').classList.add('hidden'); vscode.postMessage({ type: 'pickMention' }); }; box.appendChild(b); }
    const cur = box.querySelector('.on'); if (cur) cur.scrollIntoView({ block: 'nearest' });
  }
  function removeMentionToken() { const tok = currentToken(); if (tok && tok.kind === 'mention') { input.value = input.value.slice(0, tok.start) + input.value.slice(input.selectionStart); input.selectionStart = input.selectionEnd = tok.start; } }
  function choose(i) {
    const it = popItems[i]; if (!it) return;
    if (popKind === 'slash') input.value = it.value;
    else { const tok = currentToken(); const end = input.selectionStart; input.value = input.value.slice(0, tok.start) + '@' + it.value + ' ' + input.value.slice(end); input.selectionStart = input.selectionEnd = tok.start + it.value.length + 2; }
    $('slash').classList.add('hidden'); popItems = []; input.focus(); autoGrow();
  }
  input.addEventListener('input', () => { popIdx = 0; updatePopup(); autoGrow(); });
  input.addEventListener('click', updatePopup);

  // ---------------- send / keys
  function submit() {
    const v = input.value.trim(); if (!v && !(state.attachments || []).length) return;
    if (state.busy) return;
    const m = /^(\/[a-z]+)(?:\s+([\s\S]*))?$/.exec(v);
    if (m && state.slash.some(([c]) => c === m[1])) vscode.postMessage({ type: 'slash', cmd: m[1], arg: (m[2] || '').trim() });
    else { vscode.postMessage({ type: 'send', text: input.value, includeContext: ctxOn }); setCtx(false); }
    input.value = ''; autoGrow(); $('slash').classList.add('hidden'); popItems = [];
    if (S().scrollOnSend !== false) toBottom(true);
  }
  $('composer').onsubmit = (e) => { e.preventDefault(); submit(); };
  input.onkeydown = (e) => {
    if (!$('slash').classList.contains('hidden')) {
      if (popItems.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); popIdx = (popIdx + (e.key === 'ArrowDown' ? 1 : -1) + popItems.length) % popItems.length; drawPopup(); return; }
      if (popItems.length && (e.key === 'Tab' || (e.key === 'Enter' && popKind === 'mention'))) { e.preventDefault(); choose(popIdx); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); $('slash').classList.add('hidden'); popItems = []; return; }
    }
    if (e.key === 'Enter') {
      const ctrl = e.ctrlKey || e.metaKey;
      if (S().ctrlEnter ? ctrl : !e.shiftKey && !ctrl) { e.preventDefault(); submit(); }
    }
    if (e.key === 'ArrowUp' && !input.value) { const u = [...document.querySelectorAll('.msg.user')].pop(); if (u && u.dataset.text) { e.preventDefault(); input.value = u.dataset.text; autoGrow(); } }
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
    if (!t || !s.anchorNode || !thread.contains(s.anchorNode)) { quoteBtn.classList.add('hidden'); return; }
    const r = s.getRangeAt(0).getBoundingClientRect();
    quoteBtn.style.top = Math.max(4, r.top - 32) + 'px'; quoteBtn.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 90)) + 'px'; quoteBtn.classList.remove('hidden');
  });
  function quoteSelection() {
    const t = window.getSelection().toString().trim(); if (!t) return;
    insertAtCursor(t.split('\n').map((l) => '> ' + l).join('\n') + '\n\n'); quoteBtn.classList.add('hidden');
  }
  quoteBtn.onmousedown = (e) => { e.preventDefault(); quoteSelection(); };

  // ---------------- history sheet
  function renderHistory({ local, remote, loading }) {
    const list = $('histList'); list.innerHTML = '';
    const section = (title, items, empty) => {
      const h = document.createElement('div'); h.className = 'hist-sec'; h.textContent = title; list.appendChild(h);
      if (!items.length) { const e = document.createElement('div'); e.className = 'hist-empty'; e.textContent = empty; list.appendChild(e); }
      items.forEach((it) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'hist-item';
        const when = it.updated ? new Date(it.updated).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
        b.innerHTML = `<span class="ht">${esc(it.title || 'Untitled')}</span><small>${esc([when, it.model, it.status && it.status !== 'completed' ? it.status : ''].filter(Boolean).join('  ·  '))}</small>`;
        b.onclick = () => { $('history').classList.add('hidden'); vscode.postMessage(it.source === 'local' ? { type: 'openLocal', id: it.id } : { type: 'openRemote', id: it.id, title: it.title }); };
        list.appendChild(b);
      });
    };
    // Sessions the CLI started in this folder belong with the project too.
    const mine = local.concat((remote || []).filter((r) => r.here)), others = (remote || []).filter((r) => !r.here);
    section(state.project ? 'This project · ' + state.project : 'This window', mine, 'No chats here yet.');
    if (loading) { const l = document.createElement('div'); l.className = 'hist-empty'; l.textContent = 'Loading your other sessions…'; list.appendChild(l); }
    else if (remote) section('Other projects', others, 'None.');
  }
  const openHistory = (q) => { if (typeof q === 'string') $('histSearch').value = q; $('history').classList.remove('hidden'); $('histSearch').focus(); vscode.postMessage({ type: 'history', search: $('histSearch').value.trim() }); };
  $('histClose').onclick = () => $('history').classList.add('hidden');
  $('history').addEventListener('mousedown', (e) => { if (e.target === $('history')) $('history').classList.add('hidden'); });
  let ht; $('histSearch').oninput = () => { clearTimeout(ht); ht = setTimeout(() => openHistory(), 400); };

  function card(cls, icon, html, buttons) {
    const c = document.createElement('div'); c.className = 'card ' + cls; c.innerHTML = `<span class="note-ic">${ic(icon)}</span><div class="card-body"><div>${html}</div><div class="card-btns"></div></div>`;
    const row = c.querySelector('.card-btns');
    buttons.forEach(([label, fn, primary]) => { const b = document.createElement('button'); b.type = 'button'; b.className = primary ? 'btn primary' : 'btn'; b.textContent = label; b.onclick = () => { fn(); c.remove(); }; row.appendChild(b); });
    c.querySelector('.card-body').appendChild(iconBtn('close', 'Dismiss', () => c.remove(), 'ib sm dismiss'));
    thread.appendChild(c); toBottom();
  }

  function setStatus(text) {
    status.innerHTML = text ? `<span class="pulse"></span><span>${esc(text)}</span>` : '';
  }

  // ---------------- messages from the extension
  window.addEventListener('message', ({ data: m }) => {
    switch (m.type) {
      case 'load': load(m.chat, m.busy); break;
      case 'state': state = Object.assign(state, m); renderState(); break;
      case 'stream':
        if (liveEl) { fillBody(liveEl, m.text, true); liveEl.dataset.raw = m.text || ''; }
        if (liveSteps && m.steps && m.steps.length) { const old = liveSteps.querySelector('details'); const open = old ? old.open : !S().focusView; liveSteps.innerHTML = ''; const d = stepsEl(m.steps); d.open = open; liveSteps.appendChild(d); }
        toBottom(); break;
      case 'status': setStatus(m.text); break;
      case 'error': addMessage('error', m.text); break;
      case 'info': addMessage('info', m.text); break;
      case 'side': { const b = addMessage('assistant', `**Side question:** ${m.question}\n\n${m.text}`, { plain: true }); b.parentElement.classList.add('side'); break; }
      case 'busy': state.busy = m.busy; renderState(); if (!m.busy) setStatus(''); break;
      case 'history': renderHistory(m); break;
      case 'openHistory': openHistory(m.search || ''); break;
      case 'openPicker': openPicker(); break;
      case 'mentions': if (popKind === 'mention') { popItems = m.items.map((f) => ({ label: f, value: f })); drawPopup(); } break;
      case 'insertText':
        if (m.replace) input.value = '';
        insertAtCursor(m.text); if (m.send) submit(); break;
      case 'focus': input.focus(); break;
      case 'focusLast': { const l = [...thread.querySelectorAll('.msg')].pop(); if (l) { l.scrollIntoView(); l.tabIndex = -1; l.focus(); } break; }
      case 'navPrompt': navPrompt(m.dir); break;
      case 'quoteSelection': quoteSelection(); break;
      case 'interaction':
        card('warn', 'warn', `<b>Perplexity asked:</b> ${esc(m.title)}<br><span class="muted">${m.mode === 'deny' ? 'It was declined automatically so the turn could continue.' : 'The turn is paused. Answer it on the web, then refresh.'}</span>`,
          [['Open on web', () => vscode.postMessage({ type: 'openWeb', url: m.url }), true], ['Refresh', () => vscode.postMessage({ type: 'refresh' })]]);
        break;
      case 'changes':
        card('ok', 'diff', `<b>${m.count} file${m.count === 1 ? '' : 's'} changed</b> in your project.`, [['Review changes', () => vscode.postMessage({ type: 'review' }), true]]);
        break;
    }
  });
  renderChips();
  vscode.postMessage({ type: 'ready' });
})();
