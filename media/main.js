// Webview UI for a Perplexity chat tab.
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const scroller = $('messages'), thread = $('thread'), input = $('input'), status = $('status');
  let liveEl = null, liveWrap = null, liveIdx = -1, chatModelLabel = '', ctxOn = false, stick = true;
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
    sliders: '<path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6"/><circle cx="10" cy="4.5" r="1.5"/><circle cx="6" cy="11.5" r="1.5"/>',
    rewind: '<path d="M2.8 8a5.2 5.2 0 1 0 1.6-3.8M2.6 2.4v3.2h3.2"/>',
    undo: '<path d="M5.2 6.4H10a3.2 3.2 0 0 1 0 6.4H6.4M5.2 6.4l2.4-2.4M5.2 6.4l2.4 2.4"/>',
    globe: '<circle cx="8" cy="8" r="5.8"/><path d="M2.2 8h11.6M8 2.2c1.7 1.6 2.5 3.5 2.5 5.8S9.7 12.2 8 13.8C6.3 12.2 5.5 10.3 5.5 8S6.3 3.8 8 2.2z"/>',
    question: '<circle cx="8" cy="8" r="5.8"/><path d="M6.3 6.3a1.8 1.8 0 1 1 2.5 1.7c-.5.2-.8.6-.8 1.1v.4M8 11.3v.2"/>',
    clock: '<circle cx="8" cy="8" r="5.6"/><path d="M8 5v3.2l2.1 1.3"/>',
    agent: '<rect x="3" y="5" width="10" height="7.5" rx="2"/><path d="M8 2.5V5M6 8.4v.6M10 8.4v.6"/>',
    plan: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><path d="M2.4 4l.7.7 1.2-1.4M2.4 8l.7.7 1.2-1.4M2.4 12l.7.7 1.2-1.4"/>',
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
      '<div class="steps-list">' + steps.map((s) => `<div class="step ${esc(s.status || '')} ${esc(s.kind || '')}">${s.kind ? ic(s.kind === 'subagent' ? 'agent' : s.kind === 'update' ? 'clock' : 'info') : '<span class="dot"></span>'}<span>${esc(s.title)}</span>` +
        (s.url ? ` <a href="#" data-url="${esc(s.url)}">open</a>` : '') + (s.detail ? `<pre>${esc(String(s.detail).slice(0, 2000))}</pre>` : '') + '</div>').join('') + '</div>';
    d.querySelectorAll('a[data-url]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); vscode.postMessage({ type: 'openWeb', url: a.dataset.url }); }));
    return d;
  }

  // ---------------- the parts of a reply besides its text
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const btn = (label, fn, cls = 'btn', icon) => { const b = el('button', cls, (icon ? ic(icon) : '') + `<span>${esc(label)}</span>`); b.type = 'button'; b.onclick = (e) => { e.stopPropagation(); fn(b); }; return b; };
  /** One card per question or approval Perplexity raised during the turn. */
  function askEl(a, live) {
    const c = el('div', 'card ask ' + (a.state || 'open'));
    const body = el('div', 'card-body');
    c.appendChild(el('span', 'note-ic', ic(a.kind === 'questions' ? 'question' : 'lock'))); c.appendChild(body);
    if (a.kind === 'questions') {
      body.appendChild(el('div', 'ask-head', `<b>${esc(a.title || 'Perplexity has a question')}</b>`));
      if (a.state === 'answered') { body.appendChild(el('div', 'muted ask-reply', 'You answered: ' + esc(a.reply || ''))); return c; }
      if (a.state === 'declined' || a.state === 'settled') { body.appendChild(el('div', 'muted', a.state === 'declined' ? 'Skipped automatically. Reply below if you want to answer it.' : 'Answered elsewhere.')); return c; }
      const answers = (a.questions || []).map(() => new Set()), texts = [];
      (a.questions || []).forEach((q, i) => {
        const box = el('div', 'q'); if (q.prompt) box.appendChild(el('div', 'q-prompt', esc(q.prompt)));
        const opts = el('div', 'q-opts');
        (q.options || []).forEach((o) => {
          const b = btn(o.label, () => {
            if (q.multiple) { if (answers[i].has(o.label)) answers[i].delete(o.label); else answers[i].add(o.label); }
            else { answers[i].clear(); answers[i].add(o.label); if ((a.questions || []).length === 1 && !texts[i].value) return send(); }
            opts.querySelectorAll('.opt').forEach((x) => x.classList.toggle('on', answers[i].has(x.dataset.v)));
          }, 'btn opt'); b.dataset.v = o.label; if (o.description) b.title = o.description; opts.appendChild(b);
        });
        if ((q.options || []).length) box.appendChild(opts);
        const t = el('input', 'q-text'); t.type = q.masked ? 'password' : 'text'; t.placeholder = q.options && q.options.length ? 'Or type an answer' : 'Type your answer'; t.setAttribute('aria-label', q.prompt || 'Answer');
        t.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } };
        texts[i] = t; if (q.freeText !== false || !(q.options || []).length) box.appendChild(t);
        if (q.masked) box.appendChild(el('div', 'muted small', 'Hidden: the answer is sent to Perplexity but not shown or saved in this chat.'));
        body.appendChild(box);
      });
      const send = () => {
        const out = (a.questions || []).map((q, i) => (texts[i] && texts[i].value.trim()) || [...answers[i]].join(', '));
        if (!out.some(Boolean)) return;
        vscode.postMessage({ type: 'answer', ask: a.id, answers: out });
      };
      const row = el('div', 'card-btns'); row.appendChild(btn('Send answer', send, 'btn primary')); body.appendChild(row);
      return c;
    }
    // approvals, sign-ins and other requests that only perplexity.ai can settle
    const what = { approval: 'needs your approval', connector_sign_in: 'needs you to sign in to a service', credential: 'needs a credential' }[a.kind] || 'is waiting for you';
    const head = a.state === 'open' ? 'Perplexity ' + what : a.kind === 'approval' ? 'Perplexity asked for approval' : 'Perplexity asked for input';
    body.appendChild(el('div', 'ask-head', `<b>${esc(head)}</b>${a.title ? ': ' + esc(a.title) : ''}`));
    if (a.detail) body.appendChild(el('div', 'muted ask-detail', esc(a.detail)));
    const row = el('div', 'card-btns');
    if (a.state === 'declined') {
      body.appendChild(el('div', 'muted', 'Declined automatically, so the turn kept going. Turn on “Pause for approvals” in chat options to approve requests like this on perplexity.ai.'));
      row.appendChild(btn('Pause for approvals', () => vscode.postMessage({ type: 'option', key: 'approvals', value: true }), 'btn'));
    } else if (a.state === 'settled') body.appendChild(el('div', 'muted', 'Settled on perplexity.ai.'));
    else {
      body.appendChild(el('div', 'muted', 'The editor cannot grant this. Approve it on perplexity.ai and this chat picks up the result by itself.'));
      if (state.url) row.appendChild(btn('Approve on perplexity.ai', () => { vscode.postMessage({ type: 'openWeb', url: state.url }); vscode.postMessage({ type: 'watch' }); }, 'btn primary', 'external'));
      if (!live) row.appendChild(btn('Check again', () => vscode.postMessage({ type: 'watch' }), 'btn', 'refresh'));
    }
    if (row.children.length) body.appendChild(row);
    return c;
  }
  /** The files a turn changed, compared with the checkpoint taken before it. */
  function filesEl(m, idx) {
    const files = m.files || [], review = new Set(state.review || []);
    const d = el('details', 'files'); d.open = true; d.dataset.key = 'files';
    const add = files.reduce((n, f) => n + (f.added || 0), 0), del = files.reduce((n, f) => n + (f.removed || 0), 0);
    const open = files.filter((f) => review.has(f.path));
    d.appendChild(el('summary', '', `${ic('diff')}<span><b>${files.length} file${files.length === 1 ? '' : 's'} changed</b></span><span class="plus">+${add}</span><span class="minus">−${del}</span>` +
      `<span class="files-state muted">${open.length ? open.length + ' to review' : 'reviewed'}</span>${ic('chevright')}`));
    const list = el('div', 'files-list');
    files.forEach((f) => {
      const r = el('div', 'frow'); r.dataset.path = f.path;
      const name = el('button', 'fname', `<span class="fst ${f.status}">${f.status === 'A' ? 'new' : f.status === 'D' ? 'deleted' : ''}</span><span class="fp">${esc(f.path)}</span>`); name.type = 'button'; name.title = 'Show the changes';
      name.onclick = () => vscode.postMessage({ type: 'fileAction', action: 'diff', path: f.path, index: idx });
      r.appendChild(name);
      r.appendChild(el('span', 'fnum', f.binary ? 'binary' : `<span class="plus">+${f.added}</span> <span class="minus">−${f.removed}</span>`));
      const acts = el('span', 'facts');
      if (review.has(f.path)) {
        acts.appendChild(iconBtn('check', 'Keep this file', () => vscode.postMessage({ type: 'fileAction', action: 'keep', path: f.path, index: idx })));
        acts.appendChild(iconBtn('undo', 'Undo this file', () => vscode.postMessage({ type: 'fileAction', action: 'undo', path: f.path, index: idx })));
      } else acts.appendChild(el('span', 'muted small', 'kept'));
      r.appendChild(acts); list.appendChild(r);
    });
    d.appendChild(list);
    if (open.length) {
      const row = el('div', 'card-btns');
      const paths = open.map((f) => f.path);
      row.appendChild(btn('Keep all', () => vscode.postMessage({ type: 'fileAction', action: 'keepAll', paths, index: idx }), 'btn primary', 'check'));
      row.appendChild(btn('Undo all', () => vscode.postMessage({ type: 'fileAction', action: 'undoAll', paths, index: idx }), 'btn', 'undo'));
      row.appendChild(btn('Review in editor', () => vscode.postMessage({ type: 'review' }), 'btn', 'diff'));
      d.appendChild(row);
    }
    return d;
  }
  function diffsEl(diffs) {
    const wrap = el('div', 'diffs');
    diffs.forEach((x) => {
      const d = el('details', 'diff'); d.dataset.key = 'diff:' + x.id;
      const add = x.lines.filter((l) => l[0] === '+').length, del = x.lines.filter((l) => l[0] === '-').length;
      d.appendChild(el('summary', '', `${ic('diff')}<span class="fp">${esc(x.path)}</span><span class="plus">+${add}</span><span class="minus">−${del}</span>${ic('chevright')}`));
      const pre = el('pre', 'diff-body');
      pre.innerHTML = x.lines.map((l) => `<span class="dl ${l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : ''}"><i>${l[2] || ''}</i>${esc(l[0] + ' ' + l[1])}</span>`).join('') + (x.omitted ? `<span class="dl muted">… ${x.omitted} more lines</span>` : '');
      d.appendChild(pre);
      d.querySelector('summary .fp').onclick = (e) => { e.preventDefault(); vscode.postMessage({ type: 'openFile', path: x.path }); };
      wrap.appendChild(d);
    });
    return wrap;
  }
  function partsEl(m, idx, live) {
    const box = document.createDocumentFragment();
    (m.notices || []).forEach((n) => box.appendChild(el('div', 'notice ' + esc(n.level), ic('warn') + `<span>${esc(n.text)}</span>`)));
    if (m.diffs && m.diffs.length && !(m.files && m.files.length)) box.appendChild(diffsEl(m.diffs));
    if (m.sources && m.sources.length) {
      const d = el('details', 'sources'); d.dataset.key = 'sources';
      d.appendChild(el('summary', '', `${ic('globe')}<span>${m.sources.length} source${m.sources.length === 1 ? '' : 's'}</span>${ic('chevright')}`));
      const list = el('ol', 'src-list');
      m.sources.forEach((x) => { const li = el('li', '', `<a href="#" title="${esc(x.url)}">${esc(x.title)}</a> <span class="muted">${esc(x.host)}</span>`); li.querySelector('a').onclick = (e) => { e.preventDefault(); vscode.postMessage({ type: 'openWeb', url: x.url }); }; list.appendChild(li); });
      d.appendChild(list); box.appendChild(d);
    }
    if (m.artifacts && m.artifacts.length) {
      const row = el('div', 'artifacts');
      m.artifacts.forEach((x) => row.appendChild(btn(x.title + (x.label && x.label !== x.title ? ' · ' + x.label : ''), () => x.url && vscode.postMessage({ type: 'openWeb', url: x.url }), 'chip art', 'file')));
      box.appendChild(row);
    }
    (m.asks || []).forEach((a) => box.appendChild(askEl(a, live)));
    if (m.files && m.files.length) box.appendChild(filesEl(m, idx));
    if (m.plan && !live && m.text && idx === lastIdx()) {
      const row = el('div', 'card-btns plan-go');
      row.appendChild(btn('Carry out the plan', () => vscode.postMessage({ type: 'approvePlan' }), 'btn primary', 'play'));
      row.appendChild(btn('Change the plan', () => { input.focus(); }, 'btn', 'edit'));
      box.appendChild(row);
    }
    return box;
  }
  let lastMessages = [];
  const lastIdx = () => lastMessages.length - 1;
  /** Fill (or refill while streaming) an assistant message, keeping open/closed panels as they were. */
  function fillAssistant(wrap, m, idx, live) {
    const opened = {}; wrap.querySelectorAll('details[data-key]').forEach((d) => (opened[d.dataset.key] = d.open));
    const stepsBox = wrap.querySelector('.steps-wrap'), old = stepsBox.querySelector('details'), was = old ? old.open : !S().focusView;
    stepsBox.innerHTML = ''; if (m.steps && m.steps.length) { const d = stepsEl(m.steps); d.open = live ? was : (old ? was : !S().focusView); stepsBox.appendChild(d); }
    const body = wrap.querySelector('.body'), waiting = (m.asks || []).some((a) => a.state === 'open');
    if (m.text || !waiting) fillBody(body, m.text, live); else body.innerHTML = '';
    body.dataset.raw = m.text || '';
    const parts = wrap.querySelector('.parts'); parts.innerHTML = ''; parts.appendChild(partsEl(m, idx, live));
    parts.querySelectorAll('details[data-key]').forEach((d) => { if (d.dataset.key in opened) d.open = opened[d.dataset.key]; });
    const cr = wrap.querySelector('.credits'); if (cr) cr.textContent = m.credits != null ? `${m.credits} credits` : '';
    const tag = wrap.querySelector('.mtag'); if (tag && m.model) { tag.textContent = m.model; delete tag.dataset.fb; }
  }
  /** Redraw the change lists after a file was kept or undone. */
  function refreshFiles() { lastMessages.forEach((m, i) => { if (!m.files || !m.files.length) return; const w = thread.querySelector(`.msg.assistant[data-idx="${i}"]`); if (!w) return;
    const d = w.querySelector('details.files'); if (d) { const open = d.open; const n = filesEl(m, i); n.open = open; d.replaceWith(n); } }); }

  // "[voice message] text\n[attached: a, b]\n[+ editor context]" -> text plus tags
  function splitUser(text) {
    const tags = []; let t = String(text || '');
    if (/^\[voice message\]\s?/.test(t)) { tags.push(['mic', 'Voice message']); t = t.replace(/^\[voice message\]\s?/, ''); }
    t = t.replace(/\n?\[attached: ([^\]]*)\]/g, (_, list) => { list.split(',').forEach((f) => tags.push([/\.(png|jpe?g|gif|webp|bmp)$/i.test(f.trim()) ? 'image' : 'file', f.trim()])); return ''; });
    t = t.replace(/\n?\[\+ editor context\]/g, () => { tags.push(['filecode', 'Editor context']); return ''; });
    t = t.replace(/\n?\[plan first\]/g, () => { tags.push(['plan', 'Plan first']); return ''; });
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
      if (extra.cp && extra.idx != null) meta.appendChild(iconBtn('rewind', 'Rewind files to before this message', () => vscode.postMessage({ type: 'rewind', index: extra.idx })));
      wrap.appendChild(bubble); wrap.appendChild(meta);
      wrap.dataset.text = u.text;
    } else if (role === 'assistant') {
      const who = document.createElement('div'); who.className = 'who';
      who.innerHTML = `<img class="avatar" src="${esc(LOGO)}" alt=""><b>Perplexity</b>`;
      if (!extra.plain) { const tag = document.createElement('span'); tag.className = 'mtag'; tag.textContent = extra.model || chatModelLabel; if (!extra.model) tag.dataset.fb = '1'; who.appendChild(tag); }
      if (S().timestamps && extra.at) { const t = document.createElement('span'); t.className = 'ts'; t.textContent = fmtTime(extra.at); who.appendChild(t); }
      wrap.appendChild(who);
      if (extra.idx != null) wrap.dataset.idx = extra.idx;
      wrap.appendChild(el('div', 'steps-wrap'));
      body = el('div', 'body'); wrap.appendChild(body);
      wrap.appendChild(el('div', 'parts'));
      const foot = el('div', 'afoot');
      foot.appendChild(iconBtn('copy', 'Copy reply', (b) => { navigator.clipboard.writeText(body.dataset.raw || body.innerText); flashCheck(b, 'copy'); }));
      foot.appendChild(el('span', 'ts credits'));
      wrap.appendChild(foot);
      fillAssistant(wrap, Object.assign({ text }, extra), extra.idx, extra.live);
    } else if (role === 'note') {
      wrap.innerHTML = `<span class="rule"></span><span class="note-t">${ic('spark')}${esc(text)}</span><span class="rule"></span>`;
      thread.appendChild(wrap); return wrap;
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
    thread.innerHTML = ''; liveEl = null; liveWrap = null; liveIdx = -1; lastMessages = (chat && chat.messages) || [];
    chatModelLabel = (chat && chat.threadId && chat.model && chat.model.label) || '';
    vscode.setState({ chatId: chat ? chat.threadId || chat.id : null });
    $('title').textContent = (chat && chat.title) || 'New chat';
    if (!chat || !chat.messages.length) { thread.appendChild(emptyState()); renderModel(); return; }
    chat.messages.forEach((m, i) => {
      const lastOne = i === chat.messages.length - 1;
      const b = addMessage(m.role, m.text, Object.assign({}, m, { live: lastOne && busy, idx: i }));
      if (lastOne && m.role === 'assistant') { liveEl = b; liveWrap = b.parentElement; liveIdx = i; }
    });
    toBottom(true);
  }

  // ---------------- state / model
  const sel = () => state.selection || {};
  function renderModel() {
    const next = state.modelInfo || { label: 'Default', tip: '' };
    const inUse = (state.hasSession && state.chatModel) || next, sw = state.switchTo;
    $('modelLabel').textContent = sw ? sw.label : inUse.label;
    $('modelBtn').classList.toggle('pending', !!sw);
    $('modelBtn').title = [(sw || inUse).tip, state.hasSession ? 'Change the model, reasoning or speed at any time. It applies from your next message.' : 'Click to change model, reasoning and speed.'].filter(Boolean).join('\n');
    $('modelNote').textContent = sw ? `Next message switches from ${inUse.label}` : '';
    $('modelNote').title = sw ? 'The chat continues in a copy of this session on the new model. The first reply after a switch costs more, because the new model reads the whole conversation once.' : '';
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
    if (!$('opts').classList.contains('hidden')) renderOpts();
    $('optsBtn').classList.toggle('on', !!(state.options && (state.options.plan || state.options.worktree || state.options.approvals)));
    renderQueue(); refreshFiles();
    input.placeholder = state.busy ? 'Type your next message. It is sent when this reply finishes.' : 'Ask anything about your code';
  }
  function renderQueue() {
    const q = $('queue'), items = state.queue || []; q.innerHTML = '';
    items.forEach((t, i) => { const r = el('div', 'qrow', `${ic('clock')}<span>${esc(String(t).split('\n')[0])}</span>`); r.appendChild(iconBtn('close', 'Remove from queue', () => vscode.postMessage({ type: 'unqueue', index: i }), 'ib sm')); q.appendChild(r); });
    q.classList.toggle('hidden', !items.length);
  }

  // ---------------- chat options
  function renderOpts() {
    const p = $('opts'), o = state.options || {}; p.innerHTML = '';
    const row = (key, label, desc, on, opt = {}) => {
      const b = el('button', 'pick-row toggle' + (on ? ' on' : '') + (opt.disabled ? ' disabled' : ''), `<span class="sw${on ? ' on' : ''}"><i></i></span><span class="pl">${esc(label)}</span><small>${esc(desc)}</small>`);
      b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(!!on)); if (opt.disabled) b.disabled = true;
      b.onclick = (e) => { e.stopPropagation(); vscode.postMessage({ type: 'option', key, value: !on }); }; p.appendChild(b);
    };
    row('economy', 'Economy', 'Lowest-credit default, less context, concise replies', o.economy);
    row('webFallback', 'Web fallback', 'Open Perplexity Web when Computer credits run out', o.webFallback);
    row('plan', 'Plan first', 'Get a plan to approve before any edit', o.plan);
    row('approvals', 'Pause for approvals', 'Approve risky steps on perplexity.ai', o.approvals);
    row('checkpoints', 'Checkpoints', o.canCheckpoint ? 'Snapshot files so you can undo and rewind' : 'Needs Git and an open folder', o.checkpoints && o.canCheckpoint, { disabled: !o.canCheckpoint });
    row('worktree', 'Separate worktree', state.hasSession ? 'For new chats only' : 'Keep this chat’s edits out of your checkout', o.worktree, { disabled: state.hasSession });
    row('incognito', 'Incognito', 'New chats are not saved to your history', o.incognito);
    row('stepOutput', 'Show step output', 'Show commands and their output in steps', o.stepOutput);
  }
  $('optsBtn').onclick = (e) => { e.stopPropagation(); const box = $('opts'); const show = box.classList.contains('hidden'); box.classList.toggle('hidden', !show); if (show) { $('picker').classList.add('hidden'); renderOpts(); } };
  document.addEventListener('click', (e) => { if (!e.target.closest('#opts') && !e.target.closest('#optsBtn')) $('opts').classList.add('hidden'); });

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
      const n = document.createElement('div'); n.className = 'pick-note';
      n.textContent = state.hasSession ? 'Applies to this chat from your next message (it continues in a copy of the session), and to new chats.' : 'Applies to this chat and new chats.'; p.appendChild(n);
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
  let popIdx = 0, popItems = [], popKind = null, mentionTimer, mentionQuery = '';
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
    if (tok.kind === 'slash') { popItems = state.slash.filter(([c]) => c.startsWith(tok.q)).map(([c, d, k]) => ({ label: c, desc: d, value: c + ' ', custom: k === 'custom' })); drawPopup(); }
    else { clearTimeout(mentionTimer); mentionQuery = tok.q; mentionTimer = setTimeout(() => vscode.postMessage({ type: 'mentionSearch', query: tok.q }), 120); }
  }
  function drawPopup() {
    const box = $('slash');
    if (!popItems.length && popKind !== 'mention') { box.classList.add('hidden'); return; }
    popIdx = Math.min(popIdx, Math.max(0, popItems.length - 1)); box.innerHTML = ''; box.classList.remove('hidden');
    popItems.forEach((it, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'pick-row' + (i === popIdx ? ' on' : '');
      b.innerHTML = (popKind === 'mention' ? ic(it.icon || 'file') : it.custom ? ic('bolt') : '') + `<span class="pl">${esc(it.label)}</span><small>${esc(it.desc || '')}</small>`; b.onmousedown = (e) => { e.preventDefault(); choose(i); }; box.appendChild(b); });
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
    const m = /^(\/[\w-]+)(?:\s+([\s\S]*))?$/.exec(v);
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
        if (liveWrap && m.msg) { lastMessages[liveIdx] = m.msg; fillAssistant(liveWrap, m.msg, liveIdx, true); }
        toBottom(); break;
      case 'rewound':
        card('ok', 'rewind', `<b>Rewound ${m.count} file${m.count === 1 ? '' : 's'}</b> to before that message. The conversation is unchanged.`, [['Undo rewind', () => vscode.postMessage({ type: 'undoRewind' }), true]]);
        break;
      case 'status': setStatus(m.text); break;
      case 'error': addMessage('error', m.text); break;
      case 'info': addMessage('info', m.text); break;
      case 'side': { const b = addMessage('assistant', `**Side question:** ${m.question}\n\n${m.text}`, { plain: true }); b.parentElement.classList.add('side'); break; }
      case 'busy': state.busy = m.busy; renderState(); if (!m.busy) setStatus(''); break;
      case 'history': renderHistory(m); break;
      case 'openHistory': openHistory(m.search || ''); break;
      case 'openPicker': openPicker(); break;
      case 'mentions': if (popKind === 'mention') {
        const q = mentionQuery.toLowerCase(), sp = (state.specials || []).filter(([n]) => n.startsWith(q)).map(([n, d]) => ({ label: '@' + n, value: n, desc: d, icon: { problems: 'warn', diff: 'diff', selection: 'filecode', tabs: 'steps' }[n] || 'at' }));
        popItems = sp.concat(m.items.map((f) => ({ label: f, value: f }))); drawPopup(); } break;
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
