// Perplexity Chat for VS Code / Antigravity, backed by the Perplexity CLI.
// Feature set modelled on the Claude Code extension: a Sessions side bar, chats in editor tabs,
// @-mentions, add-to-chat, fix-with actions, change review, keybindings, settings.
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HISTORY_KEY = 'perplexity.chats';
const MAX_LOCAL_CHATS = 200;
let log; // OutputChannel

const SLASH = [
  ['/new', 'Start a new chat'], ['/clear', 'Same as /new'], ['/history', 'Show chat history'],
  ['/sessions', 'Show history, optionally filtered: /sessions <text>'],
  ['/model', 'Pick model, reasoning and speed'], ['/mode', 'Use a preset: /mode light|standard|high|ultra'],
  ['/effort', 'Set reasoning: /effort low|medium|high|xhigh|max'], ['/speed', 'Set speed: /speed normal|fast|ultrafast'],
  ['/attach', 'Attach images or files'], ['/mic', 'Start/stop voice recording'], ['/stop', 'Stop the running answer'],
  ['/skill', 'Use a skill for the next new chat: /skill <name>'], ['/incognito', 'Toggle incognito for new chats'],
  ['/device', 'Where new chats run: /device here|cloud|<name>'], ['/web', 'Open this session on perplexity.ai'],
  ['/export', 'Open the full session transcript in an editor'], ['/usage', 'Credits used by this session'],
  ['/rename', 'Rename this session: /rename <title>'], ['/diff', "Show this session's file changes"],
  ['/review', 'Review changed files (accept / reject)'], ['/fork', 'Fork this session into a new chat'],
  ['/side', 'Ask a side question: /side <question>'], ['/pending', 'Show what this session is waiting on'],
  ['/refresh', 'Reload this session from Perplexity'], ['/tab', 'Open this chat in an editor tab'],
  ['/terminal', 'Open Perplexity CLI in a terminal'], ['/logs', 'Show extension logs'], ['/help', 'List commands'],
];

// ---------------------------------------------------------------- helpers
const cfg = () => vscode.workspace.getConfiguration('perplexity');
const workspaceDir = () => { const f = vscode.workspace.workspaceFolders; return f && f.length ? f[0].uri.fsPath : undefined; };
const cliPath = () => cfg().get('cliPath') || 'perplexity';
function cliEnv() { return { ...process.env, ...(cfg().get('environmentVariables') || {}) }; }

function runCli(args, cwd) {
  log.appendLine('$ perplexity ' + args.join(' '));
  return new Promise((resolve, reject) => {
    cp.execFile(cliPath(), args, { cwd, env: cliEnv(), maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout)));
  });
}
function git(args, cwd = workspaceDir()) {
  return new Promise((resolve, reject) => cp.execFile('git', args, { cwd, maxBuffer: 32 * 1024 * 1024 },
    (e, out, err) => (e ? reject(new Error((err || e.message).trim())) : resolve(out))));
}
const isImage = (f) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(f);

/** Text reference for an editor selection, like Claude's @file#L1-5. */
function mentionFor(editor) {
  if (!editor) return '';
  const rel = vscode.workspace.asRelativePath(editor.document.uri);
  const s = editor.selection;
  if (s.isEmpty) return '@' + rel;
  return `@${rel}#L${s.start.line + 1}${s.end.line !== s.start.line ? '-' + (s.end.line + 1) : ''}`;
}

/** Expand @path and @path#L1-5 mentions into attached code blocks. */
async function expandMentions(text) {
  const root = workspaceDir();
  if (!root) return '';
  const seen = new Set(); let out = '';
  for (const raw of text.matchAll(/(?:^|\s)@([\w./\\-]+)(?:#L(\d+)(?:-(\d+))?)?/g)) {
    const m = [...raw]; if (!m[2]) m[1] = m[1].replace(/[.,;:!?)]+$/, '');
    const key = m[1] + (m[2] || ''); if (seen.has(key)) continue; seen.add(key);
    const abs = path.resolve(root, m[1]);
    try {
      const st = fs.statSync(abs);
      if (st.isDirectory()) { out += `\n\n${m[1]}/ (folder): ${fs.readdirSync(abs).slice(0, 200).join(', ')}`; continue; }
      let content = (await vscode.workspace.openTextDocument(abs)).getText();
      let where = m[1];
      if (m[2]) { const a = +m[2], b = m[3] ? +m[3] : a; content = content.split('\n').slice(a - 1, b).join('\n'); where += ` lines ${a}-${b}`; }
      out += `\n\nContext from ${where}:\n\`\`\`\n${content.slice(0, 80000)}\n\`\`\``;
    } catch { /* not a file: leave as text */ }
  }
  return out;
}

// ---------------------------------------------------------------- store
class Store {
  // Chat history lives in workspaceState, so each project folder has its own history.
  // The model choice and incognito switch are personal preferences and stay global.
  constructor(context) { this.context = context; this.emitter = new vscode.EventEmitter(); this.onChange = this.emitter.event; }
  get chats() { return this.context.workspaceState.get(HISTORY_KEY, []); }
  async save(chat) {
    if (!chat || !chat.messages.length) return;
    chat.updatedAt = new Date().toISOString();
    const list = this.chats.filter((c) => c.id !== chat.id);
    list.unshift(JSON.parse(JSON.stringify(chat)));
    await this.context.workspaceState.update(HISTORY_KEY, list.slice(0, MAX_LOCAL_CHATS));
    this.emitter.fire();
  }
  async remove(id) { await this.context.workspaceState.update(HISTORY_KEY, this.chats.filter((c) => c.id !== id && c.threadId !== id)); this.emitter.fire(); }
  get(id) { return this.chats.find((c) => c.id === id || c.threadId === id); }
  get selection() { return this.context.globalState.get('perplexity.selection', { mode: '', model: '', effort: '', speed: '' }); }
  set selection(v) { this.context.globalState.update('perplexity.selection', v); }
  get incognito() { return this.context.globalState.get('perplexity.incognito', false); }
  set incognito(v) { this.context.globalState.update('perplexity.incognito', v); }
  get showAll() { return this.context.workspaceState.get('perplexity.showAllSessions', false); }
  set showAll(v) { this.context.workspaceState.update('perplexity.showAllSessions', v); }
}

// ---------------------------------------------------------------- one chat UI (an editor tab)
class ChatHost {
  constructor(ext, webview, kind, panel) {
    this.ext = ext; this.webview = webview; this.kind = kind; this.panel = panel;
    this.chat = null; this.proc = null; this.attachments = []; this.rec = null; this.nextSkill = ''; this.voicePending = false;
    const media = vscode.Uri.joinPath(ext.context.extensionUri, 'media');
    webview.options = { enableScripts: true, localResourceRoots: [media] };
    webview.html = this.html(media);
    webview.onDidReceiveMessage((m) => this.onMessage(m));
    this.ready = new Promise((res) => { this.markReady = res; });
  }
  /** Resolves once the webview script is running (or after a short wait). */
  whenReady() { return Promise.race([this.ready, new Promise((r) => setTimeout(r, 4000))]); }

  html(media) {
    const w = this.webview;
    const js = w.asWebviewUri(vscode.Uri.joinPath(media, 'main.js')), css = w.asWebviewUri(vscode.Uri.joinPath(media, 'main.css'));
    const logo = w.asWebviewUri(vscode.Uri.joinPath(media, 'logo.svg'));
    const nonce = Math.random().toString(36).slice(2);
    const b = (id, icon, title, cls = 'ib', extra = '') => `<button type="button" id="${id}" class="${cls}" data-icon="${icon}" title="${title}" aria-label="${title}" ${extra}></button>`;
    return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${w.cspSource} data:; style-src ${w.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${css}"></head><body data-logo="${logo}">
<header id="topbar">
  <div class="tcol"><span id="title">New chat</span><span id="chatModel"></span></div>
  <div class="tb-actions">${b('tbWeb', 'external', 'Open on perplexity.ai', 'ib hidden')}${b('tbHistory', 'history', 'Chat history')}${b('tbNew', 'newchat', 'New chat')}</div>
</header>
<main id="messages"><div id="thread"></div></main>
<button type="button" id="quoteBtn" class="hidden" data-icon="quote">Quote</button>
<footer id="dock">
  ${b('toBottom', 'down', 'Jump to latest', 'ib float hidden')}
  <div id="status"></div>
  <div class="cwrap">
  <div id="slash" class="pop hidden"></div>
  <div id="picker" class="pop hidden"></div>
  <form id="composer">
    <div id="chips"></div>
    <textarea id="input" rows="1" aria-label="Message"></textarea>
    <div class="bar">
      <div class="tools">${b('attach', 'attach', 'Attach images or files')}${b('mention', 'at', 'Mention a file')}${b('ctx', 'filecode', 'Include the open file or selection', 'ib', 'aria-pressed="false"')}${b('mic', 'mic', 'Record a voice message')}
        <button type="button" id="modelBtn" class="pill" title="Model, reasoning, speed"><span id="modelLabel">Default</span></button></div>
      <div class="go">${b('stop', 'stop', 'Stop', 'round stop hidden')}<button type="submit" id="send" class="round" data-icon="send" title="Send" aria-label="Send"></button></div>
    </div>
  </form>
  </div>
  <div id="hint"><span id="modelNote"></span><span id="keys"></span></div>
</footer>
<div id="history" class="overlay hidden"><div class="sheet">
  <div class="sheet-head"><b>Chat history</b>${b('histClose', 'close', 'Close')}</div>
  <label class="search" data-icon="search"><input id="histSearch" placeholder="Search sessions" aria-label="Search sessions"></label>
  <div id="histList"></div></div></div>
<script nonce="${nonce}" src="${js}"></script></body></html>`;
  }

  post(msg) { this.webview.postMessage(msg); }
  get store() { return this.ext.store; }
  title() { return (this.chat && this.chat.title) || 'New chat'; }

  load(chat) {
    this.chat = chat && chat !== this.chat ? JSON.parse(JSON.stringify(chat)) : chat;
    if (this.panel) this.panel.title = 'Perplexity: ' + this.title();
    this.post({ type: 'load', chat: this.chat, busy: !!(this.proc || this.sending) });
    this.sendState();
    this.resolveChatModel();
  }

  /** Ask the CLI which model an existing session uses, when we don't know yet. */
  async resolveChatModel() {
    const chat = this.chat;
    if (!chat || !chat.threadId || chat.model) return;
    try {
      const info = JSON.parse(await runCli(['computer', 'session', 'show', '--json', chat.threadId]));
      await this.ext.loadModels();
      if (!info.model) return;
      chat.model = this.ext.describeModel({ model: info.model, effort: info.effort || '' });
      await this.store.save(chat);
      if (this.chat === chat) this.sendState();
    } catch (e) { log.appendLine('session model: ' + e.message); }
  }

  sendState() {
    const c = cfg();
    this.post({ type: 'state', selection: this.store.selection, models: this.ext.models, slash: SLASH,
      attachments: this.attachments.map((f) => ({ name: path.basename(f), image: isImage(f) })),
      recording: !!this.rec, incognito: this.store.incognito, skill: this.nextSkill, busy: !!(this.proc || this.sending),
      activeFile: this.ext.activeFileLabel(), project: workspaceDir() ? path.basename(workspaceDir()) : '',
      title: this.title(), hasSession: !!(this.chat && this.chat.threadId), url: this.chat && this.chat.url,
      modelInfo: this.ext.describeModel(), chatModel: (this.chat && this.chat.threadId && this.chat.model) || null,
      settings: { ctrlEnter: c.get('useCtrlEnterToSend'), escStops: c.get('escapeStopsPerplexity'), timestamps: c.get('showMessageTimestamps'),
        scrollOnSend: c.get('scrollToBottomOnSend'), focusView: c.get('focusView'), attachOpenFile: c.get('attachOpenFile'), showModel: c.get('showModelInChat'), width: c.get('transcriptWidth') } });
  }

  async onMessage(m) {
    try {
      switch (m.type) {
        case 'ready': this.markReady(); this.load(this.chat); this.ext.loadModels().then(() => this.sendState());
          if (this.pendingId) this.post({ type: 'status', text: 'Loading session…' });
          return;
        case 'send': return await this.send(m.text, m.includeContext);
        case 'slash': return await this.slash(m.cmd, m.arg || '');
        case 'stop': return this.stop();
        case 'newChat': return await this.newChat();
        case 'history': return await this.showHistory(m.search);
        case 'openLocal': return await this.open(m.id);
        case 'openRemote': return await this.openRemote(m.id, m.title);
        case 'openWeb': return vscode.env.openExternal(vscode.Uri.parse(m.url));
        case 'openFile': return await this.openFile(m.path);
        case 'pickFiles': return await this.pickFiles();
        case 'pasteImage': return this.pasteImage(m.dataUrl);
        case 'removeAttachment': this.attachments.splice(m.index, 1); return this.sendState();
        case 'mic': return await this.toggleMic();
        case 'setModel': this.store.selection = m.selection; return this.ext.broadcastState();
        case 'loadModels': await this.ext.loadModels(); return this.sendState();
        case 'mentionSearch': return await this.mentionSearch(m.query);
        case 'pickMention': return await this.pickMention();
        case 'review': return await this.ext.reviewChanges();
        case 'refresh': return await this.refresh();
        case 'insert': {
          const ed = await this.ext.targetEditor();
          if (ed) await ed.edit((e) => e.replace(ed.selection, m.text)); else vscode.window.showWarningMessage('Open a file first, then insert the code.');
          return;
        }
        case 'newFile': { const doc = await vscode.workspace.openTextDocument({ content: m.text, language: m.lang || undefined }); return vscode.window.showTextDocument(doc); }
        case 'runInTerminal': { const t = vscode.window.activeTerminal || vscode.window.createTerminal('Perplexity'); t.show(); t.sendText(m.text, false); return; }
        case 'side': return await this.slash('/side', m.text);
      }
    } catch (e) {
      log.appendLine('error: ' + (e.stack || e));
      this.post({ type: 'error', text: String(e.message || e) });
    }
  }

  async openFile(p) {
    const mm = /^(.*?)(?:#L(\d+)(?:-(\d+))?|:(\d+))?$/.exec(p);
    const abs = path.isAbsolute(mm[1]) ? mm[1] : path.join(workspaceDir() || '', mm[1]);
    const doc = await vscode.workspace.openTextDocument(abs);
    const line = +(mm[2] || mm[4] || 1) - 1, end = +(mm[3] || mm[2] || mm[4] || 1) - 1;
    await vscode.window.showTextDocument(doc, { selection: new vscode.Range(line, 0, end, 0), viewColumn: vscode.ViewColumn.One });
  }

  async newChat() {
    if (this.proc) this.stop();
    await this.store.save(this.chat);
    this.attachments = [];
    this.load(null);
    this.post({ type: 'focus' });
  }

  async open(id) {
    await this.store.save(this.chat);
    const c = this.store.get(id);
    if (c) return this.load(c);
    return this.openRemote(id);
  }

  async openRemote(id, title) {
    await this.store.save(this.chat);
    const local = this.store.get(id);
    if (local) return this.load(local);
    this.post({ type: 'status', text: 'Loading session…' });
    const md = await runCli(['computer', 'session', 'export', id], workspaceDir());
    let info = {}; try { info = JSON.parse(await runCli(['computer', 'session', 'show', '--json', id])); } catch {}
    this.load({ id, threadId: id, url: info.web_url, title: title || info.title || 'Session', messages: parseTranscript(md) });
    this.post({ type: 'status', text: 'New messages continue this session.' });
  }

  async refresh() {
    const id = this.chat && this.chat.threadId; if (!id) return;
    const md = await runCli(['computer', 'session', 'export', id], workspaceDir());
    this.chat.messages = parseTranscript(md); await this.store.save(this.chat); this.load(this.chat);
  }

  async showHistory(search) {
    const local = this.store.chats.map((c) => ({ id: c.id, title: c.title, updated: c.updatedAt, source: 'local', model: c.model && c.model.label }))
      .filter((c) => !search || (c.title || '').toLowerCase().includes(search.toLowerCase()));
    this.post({ type: 'history', local, remote: null, loading: true });
    const remote = await this.ext.listSessions(search).catch((e) => { this.post({ type: 'error', text: 'Could not list sessions: ' + e.message }); return []; });
    const ids = new Set(this.store.chats.flatMap((c) => [c.id, c.threadId]));
    this.post({ type: 'history', local, remote: remote.filter((r) => !ids.has(r.id)).map((t) => ({ id: t.id, title: t.title, updated: t.updated_at, status: t.status, source: 'remote', here: !!t.here })), loading: false });
  }

  async mentionSearch(q) {
    const exclude = cfg().get('respectGitIgnore') ? '**/{node_modules,.git,vendor,dist,out}/**' : null;
    const files = await vscode.workspace.findFiles(q ? `**/*${q.replace(/[*?{}[\]]/g, '')}*` : '**/*', exclude, 40);
    const open = vscode.window.visibleTextEditors.map((e) => vscode.workspace.asRelativePath(e.document.uri));
    const list = [...new Set([...open.filter((f) => !q || f.toLowerCase().includes(q.toLowerCase())), ...files.map((u) => vscode.workspace.asRelativePath(u))])].slice(0, 30);
    this.post({ type: 'mentions', items: list });
  }
  async pickMention() {
    const uris = await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFolders: true, defaultUri: workspaceDir() && vscode.Uri.file(workspaceDir()), openLabel: 'Mention' });
    if (uris) this.post({ type: 'insertText', text: uris.map((u) => '@' + vscode.workspace.asRelativePath(u)).join(' ') + ' ' });
  }

  async pickFiles() {
    const uris = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Attach', filters: { Images: ['png', 'jpg', 'jpeg', 'gif', 'webp'], 'All files': ['*'] } });
    if (uris) this.attachments.push(...uris.map((u) => u.fsPath));
    this.sendState();
  }
  addAttachment(f) { this.attachments.push(f); this.sendState(); }
  pasteImage(dataUrl) {
    const m = /^data:image\/(\w+);base64,(.+)$/.exec(dataUrl || ''); if (!m) return;
    const file = path.join(os.tmpdir(), `perplexity-paste-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
    fs.writeFileSync(file, Buffer.from(m[2], 'base64')); this.addAttachment(file);
  }

  // ---------- voice (webviews cannot use the microphone, so record on the host)
  recorder(file) {
    const custom = cfg().get('recordCommand');
    const win = process.platform === 'win32';
    if (custom) return { cmd: win ? 'cmd' : 'sh', args: [win ? '/c' : '-c', custom.replace('{file}', `"${file}"`)] };
    const has = (b) => { try { cp.execFileSync(win ? 'where' : 'which', [b], { stdio: 'ignore' }); return true; } catch { return false; } };
    if (process.platform === 'linux' && has('arecord')) return { cmd: 'arecord', args: ['-q', '-f', 'S16_LE', '-r', '16000', '-c', '1', file] };
    if (has('rec')) return { cmd: 'rec', args: ['-q', '-c', '1', '-r', '16000', file] };
    if (has('ffmpeg')) {
      const input = process.platform === 'darwin' ? ['-f', 'avfoundation', '-i', ':0'] : win ? ['-f', 'dshow', '-i', 'audio=' + (cfg().get('windowsMicName') || 'Microphone')] : ['-f', 'pulse', '-i', 'default'];
      return { cmd: 'ffmpeg', args: ['-loglevel', 'error', '-y', ...input, '-ac', '1', '-ar', '16000', file], stdin: true };
    }
    return null;
  }
  async toggleMic() {
    if (this.rec) {
      const { proc, file, stdin } = this.rec; this.rec = null;
      await new Promise((res) => { proc.once('close', res); if (stdin) proc.stdin.end('q'); else proc.kill('SIGINT'); setTimeout(res, 3000); });
      if (fs.existsSync(file) && fs.statSync(file).size > 1000) { this.attachments.push(file); this.voicePending = true; this.post({ type: 'status', text: 'Voice message attached. Press Send (you can add text too).' }); }
      else this.post({ type: 'error', text: 'No audio was recorded. Check your microphone or set perplexity.recordCommand.' });
      return this.sendState();
    }
    const file = path.join(os.tmpdir(), `perplexity-voice-${Date.now()}.wav`);
    const r = this.recorder(file);
    if (!r) return this.post({ type: 'error', text: 'No recorder found. Install arecord (Linux), sox or ffmpeg, or set perplexity.recordCommand (use {file}).' });
    const proc = cp.spawn(r.cmd, r.args, { stdio: [r.stdin ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
    let err = ''; proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => { this.rec = null; this.post({ type: 'error', text: 'Recorder failed: ' + e.message }); this.sendState(); });
    proc.on('close', (code) => { if (this.rec && this.rec.proc === proc) { this.rec = null; this.post({ type: 'error', text: 'Recording stopped: ' + (err.trim() || 'exit ' + code) }); this.sendState(); } });
    this.rec = { proc, file, stdin: r.stdin };
    this.post({ type: 'status', text: 'Recording… click Mic again to stop.' }); this.sendState();
  }

  // ---------- slash commands
  async slash(cmd, arg) {
    const id = this.chat && this.chat.threadId;
    const need = () => { if (!id) throw new Error('Send a message first, so there is a Perplexity session.'); return id; };
    const setSel = (s) => { this.store.selection = { ...this.store.selection, ...s }; this.ext.broadcastState(); };
    const show = async (content, language) => vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content, language }), { preview: true });
    switch (cmd) {
      case '/new': case '/clear': return this.newChat();
      case '/history': case '/sessions': return this.post({ type: 'openHistory', search: arg });
      case '/model': return this.post({ type: 'openPicker' });
      case '/mode': if (!/^(light|standard|high|ultra)$/.test(arg)) throw new Error('Use /mode light|standard|high|ultra');
        return setSel({ mode: arg, model: '', effort: '', speed: '' });
      case '/effort': return setSel({ effort: arg, mode: '' });
      case '/speed': return setSel({ speed: arg ? arg[0].toUpperCase() + arg.slice(1).toLowerCase() : '' });
      case '/attach': return this.pickFiles();
      case '/mic': return this.toggleMic();
      case '/stop': return this.stop();
      case '/skill': this.nextSkill = arg; this.post({ type: 'status', text: arg ? `Next new chat uses skill "${arg}".` : 'Skill cleared.' }); return this.sendState();
      case '/incognito': this.store.incognito = !this.store.incognito; this.post({ type: 'status', text: 'Incognito for new chats: ' + (this.store.incognito ? 'on' : 'off') }); return this.ext.broadcastState();
      case '/device': await cfg().update('device', arg || 'here', vscode.ConfigurationTarget.Global); return this.post({ type: 'status', text: 'New chats run on: ' + (arg || 'here') });
      case '/web': return vscode.env.openExternal(vscode.Uri.parse((this.chat && this.chat.url) || `https://www.perplexity.ai/computer/tasks/${need()}`));
      case '/export': return show(await runCli(['computer', 'session', 'export', need()], workspaceDir()), 'markdown');
      case '/diff': return show(await runCli(['computer', 'session', 'diff', need()], workspaceDir()), 'diff');
      case '/review': return this.ext.reviewChanges();
      case '/usage': return this.post({ type: 'info', text: (await runCli(['computer', 'session', 'usage', need()], workspaceDir())).trim() });
      case '/pending': return this.post({ type: 'info', text: (await runCli(['computer', 'session', 'pending', need()], workspaceDir())).trim() || 'Nothing pending.' });
      case '/refresh': return this.refresh();
      case '/rename': if (!arg) throw new Error('Use /rename <title>');
        if (id) await runCli(['computer', 'session', 'rename', id, arg], workspaceDir());
        this.chat.title = arg; await this.store.save(this.chat); this.load(this.chat); return this.ext.sessions.refresh();
      case '/fork': { need(); const prev = this.chat; this.chat = { id: 'local-' + Date.now(), threadId: null, forkOf: id, title: 'Fork of ' + prev.title, messages: [...prev.messages] }; this.load(this.chat);
        this.post({ type: 'status', text: 'Forked. Your next message starts the fork.' }); return; }
      case '/side': { need(); if (!arg) throw new Error('Use /side <question>');
        this.post({ type: 'status', text: 'Asking side question…' });
        const out = await runCli(['computer', 'exec', '--side', id, '--on-interaction', 'deny', arg], workspaceDir());
        this.post({ type: 'status', text: '' });
        return this.post({ type: 'side', question: arg, text: out.trim() }); }
      case '/tab': return this.ext.openInTab(this.chat, vscode.ViewColumn.Beside);
      case '/terminal': return this.ext.openTerminal(id);
      case '/logs': return log.show();
      case '/help': return this.post({ type: 'info', text: SLASH.map(([c, d]) => `${c.padEnd(11)} ${d}`).join('\n') +
        '\n\n@file or @file#L1-5 attaches a file. Paste images into the box. Ctrl+Alt+Up/Down jumps between prompts.' });
      default: throw new Error(`Unknown command ${cmd}. Type /help.`);
    }
  }

  async contextBlock(always) {
    const ctx = await this.ext.editorContext();
    if (!ctx) return '';
    const c = cfg(), doc = ctx.doc, sel = ctx.selection, rel = vscode.workspace.asRelativePath(doc.uri);
    const hasSel = sel && !sel.isEmpty;
    if (!always) {
      let out = '';
      if (c.get('attachOpenFile')) out += `\n\n(Open file in editor: ${rel})`;
      if (c.get('attachSelection') && hasSel && vscode.window.activeTextEditor) out += `\n\nSelected in ${rel} lines ${sel.start.line + 1}-${sel.end.line + 1}:\n\`\`\`${doc.languageId}\n${doc.getText(sel)}\n\`\`\``;
      return out;
    }
    const text = hasSel ? doc.getText(sel) : doc.getText();
    const where = hasSel ? `${rel} lines ${sel.start.line + 1}-${sel.end.line + 1}` : rel;
    return `\n\nContext from ${where}:\n\`\`\`${doc.languageId}\n${text.slice(0, 80000)}\n\`\`\``;
  }

  // ---------- send a turn
  async send(text, includeContext) {
    text = (text || '').trim();
    if (this.proc) return;
    const files = this.attachments.splice(0);
    const voice = this.voicePending; this.voicePending = false;
    if (!text && !files.length) return;
    if (cfg().get('autosave')) await vscode.workspace.saveAll(false);
    let prompt = text + (await expandMentions(text)) + (await this.contextBlock(includeContext));
    if (voice) prompt = 'The attached .wav file is my voice message. Transcribe it (show the transcript first, in one quoted line), then do what it asks.' + (prompt ? '\n\n' + prompt : '');
    else if (!prompt) prompt = 'See the attached file(s).';
    const shown = (voice ? '[voice message] ' : '') + text + (files.length ? `\n[attached: ${files.map((f) => path.basename(f)).join(', ')}]` : '') + (includeContext ? '\n[+ editor context]' : '');

    if (!this.chat) this.chat = { id: 'local-' + Date.now(), threadId: null, title: (text || 'Voice message').slice(0, 60), messages: [] };
    const now = new Date().toISOString();
    if (!this.chat.threadId) { await this.ext.loadModels(); if (!this.chat.forkOf) this.chat.model = this.ext.describeModel(); }
    this.chat.messages.push({ role: 'user', text: shown, at: now });
    const answer = { role: 'assistant', text: '', steps: [], at: now, model: (this.chat.model && this.chat.model.label) || '' };
    this.chat.messages.push(answer);
    this.sending = true;
    this.load(this.chat);

    const c = cfg(), cwd = workspaceDir();
    const args = ['computer', 'exec', '--json', '--usage', '--on-interaction', c.get('onInteraction') || 'deny'];
    const fresh = !this.chat.threadId;
    if (cwd && fresh && c.get('device') !== 'cloud') args.push('-C', cwd); // a resumed session keeps its folder
    if (!fresh) args.push('--resume', this.chat.threadId);
    else {
      await this.ext.loadModels();
      if (this.chat.forkOf) { args.push('--fork', this.chat.forkOf); delete this.chat.forkOf; }
      args.push(...this.ext.modelArgs());
      if (c.get('device') && !args.includes('--fork')) args.push('--device', c.get('device'));
      if (this.nextSkill) { args.push('--skill', this.nextSkill); this.nextSkill = ''; }
      if (this.store.incognito) args.push('--incognito');
    }
    for (const f of files) args.push('--attach', f);
    args.push('-');

    log.appendLine('$ perplexity ' + args.join(' '));
    this.post({ type: 'busy', busy: true }); this.post({ type: 'status', text: 'Thinking…' });
    let headBefore = null; try { headBefore = cwd ? await git(['status', '--porcelain'], cwd) : null; } catch {}
    const proc = cp.spawn(cliPath(), args, { cwd, env: cliEnv() });
    this.proc = proc; this.ext.updateContext();
    proc.stdin.end(prompt);
    let buf = '', stderr = ''; this.lastError = '';
    const items = new Map();
    const push = () => { answer.text = [...items.values()].join('\n\n'); this.post({ type: 'stream', text: answer.text, steps: answer.steps }); };
    proc.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        this.handleEvent(ev, items, answer, push);
      }
    });
    proc.stderr.on('data', (d) => { stderr += d; log.append(String(d)); });
    proc.on('error', (e) => { this.sending = false; this.post({ type: 'error', text: 'Could not start the perplexity CLI: ' + e.message }); });
    proc.on('close', async (code) => {
      this.proc = null; this.sending = false; this.ext.updateContext();
      if (!answer.text && code !== 0) answer.text = '(No answer. ' + (this.lastError || stderr.trim() || 'exit code ' + code) + ')';
      this.post({ type: 'busy', busy: false });
      await this.store.save(this.chat); this.load(this.chat); this.ext.sessions.refresh();
      try {
        const after = cwd ? await git(['status', '--porcelain'], cwd) : null;
        if (after !== null && after !== headBefore && after.trim()) this.post({ type: 'changes', count: after.trim().split('\n').length });
      } catch {}
      if (!this.panel.visible) {
        vscode.window.showInformationMessage(`Perplexity finished: ${this.title()}`, 'Show').then((b) => b && this.reveal());
      }
    });
  }

  reveal() { this.panel.reveal(); }

  handleEvent(ev, items, answer, push) {
    const s = (t) => this.post({ type: 'status', text: t });
    switch (ev.type) {
      case 'session.started':
        if (ev.thread_id) { if (!this.chat.threadId) this.chat.id = ev.thread_id; this.chat.threadId = ev.thread_id; this.chat.url = ev.web_url; this.sendState(); }
        break;
      case 'item.started': case 'item.updated': case 'item.completed': {
        const it = ev.item || {};
        if (it.kind === 'answer_markdown') { items.set(it.id, it.markdown || ''); push(); }
        else if (it.kind === 'step' && it.title) {
          const st = answer.steps.find((x) => x.id === it.id);
          if (st) Object.assign(st, { title: it.title, status: it.status, detail: it.detail || it.output || st.detail });
          else answer.steps.push({ id: it.id, title: it.title, status: it.status, detail: it.detail || it.output || '' });
          s(it.title); push();
        }
        break;
      }
      case 'turn.waited': s('Waiting on sub-agents…'); break;
      case 'interaction.requested':
        this.post({ type: 'interaction', title: ev.title || ev.kind, kind: ev.kind, url: this.chat.url, mode: cfg().get('onInteraction') }); break;
      case 'turn.usage': if (ev.turn_credits != null) answer.credits = ev.turn_credits; break;
      case 'turn.completed': s(''); break;
      case 'turn.failed': this.post({ type: 'error', text: 'Turn failed: ' + ((ev.error && ev.error.message) || ev.status) }); break;
      case 'turn.cancelled': s('Stopped.'); break;
      case 'error': this.lastError = ev.error; this.post({ type: 'error', text: ev.error + (ev.web_url ? ` (${ev.web_url})` : '') }); break;
    }
  }

  stop() { if (this.proc) this.proc.kill('SIGINT'); }
}

/** Turn an exported Markdown transcript into chat messages (best effort). */
function parseTranscript(md) {
  const parts = md.split(/^#{1,3}\s*(User|You|Assistant|Perplexity|Computer)\b.*$/im);
  if (parts.length < 3) return [{ role: 'assistant', text: md }];
  const out = [];
  for (let i = 1; i < parts.length; i += 2) {
    const role = /user|you/i.test(parts[i]) ? 'user' : 'assistant';
    const text = (parts[i + 1] || '').trim(); if (text) out.push({ role, text });
  }
  return out.length ? out : [{ role: 'assistant', text: md }];
}

// ---------------------------------------------------------------- sessions tree view
const ACTIVE = /^(pending|running|in_progress|working|queued)$/;
function relTime(iso) {
  const ms = Date.now() - Date.parse(iso);
  if (!(ms >= 0)) return '';
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'now'; if (m < 60) return m + 'm';
  const h = Math.floor(m / 60); if (h < 24) return h + 'h';
  const d = Math.floor(h / 24); if (d < 7) return d + 'd';
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
/** Bucket sessions the way chat apps do: sections first, then by day. */
function groupSessions(list) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const day = 86400000, t0 = start.getTime();
  const groups = new Map();
  const add = (rank, key, label, t, collapsed) => { if (!groups.has(key)) groups.set(key, { kind: 'group', rank, key, label, collapsed: !!collapsed, items: [] }); groups.get(key).items.push(t); };
  for (const t of list) {
    const at = Date.parse(t.updated_at) || 0;
    if (t.archived) add(90, 'archived', 'Archived', t, true);
    else if (t.section) add(1, 'sec-' + t.section, t.section[0].toUpperCase() + t.section.slice(1), t);
    else if (ACTIVE.test(t.status)) add(2, 'active', 'In progress', t);
    else if (at >= t0) add(10, 'today', 'Today', t);
    else if (at >= t0 - day) add(11, 'yesterday', 'Yesterday', t);
    else if (at >= t0 - 7 * day) add(12, 'week', 'Previous 7 days', t);
    else if (at >= t0 - 30 * day) add(13, 'month', 'Previous 30 days', t);
    else add(14, 'older', 'Older', t, true);
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank);
}

class SessionsTree {
  constructor(ext) { this.ext = ext; this.emitter = new vscode.EventEmitter(); this.onDidChangeTreeData = this.emitter.event; this.cache = null; this.showArchived = false; this.search = ''; this.view = null; }
  /** Like Claude Code, the list is scoped to the open project unless you ask for everything. */
  get projectOnly() { return !!workspaceDir() && !this.ext.store.showAll; }
  refresh() { this.cache = null; this.emitter.fire(); }
  redraw() { this.emitter.fire(); }
  async getChildren(el) {
    if (el) return el.kind === 'group' ? el.items : [];
    let all;
    try { all = this.cache || (this.cache = await this.ext.listSessions(this.search || null, this.showArchived)); }
    catch (e) { this.chrome([], 0); return [{ kind: 'note', label: 'Could not list sessions', detail: e.message }]; }
    const mine = new Set(this.ext.store.chats.flatMap((c) => [c.id, c.threadId]));
    const list = this.projectOnly ? all.filter((t) => t.here || mine.has(t.id)) : all;
    this.chrome(list, all.length);
    return groupSessions(list);
  }
  chrome(list, total) {
    if (!this.view) return;
    const scope = this.projectOnly ? path.basename(workspaceDir()) : 'All projects';
    this.view.description = [scope, this.search && `"${this.search}"`, this.showArchived && 'with archived'].filter(Boolean).join(' · ');
    const unread = list.filter((t) => t.unread).length;
    this.view.badge = unread ? { value: unread, tooltip: `${unread} unread session${unread === 1 ? '' : 's'}` } : undefined;
    this.view.message = list.length ? undefined
      : this.search ? `No sessions match "${this.search}".`
      : this.projectOnly && total ? 'No chats in this project yet. Use the globe button above to see all projects.' : undefined;
  }
  getTreeItem(el) {
    if (el.kind === 'group') {
      const g = new vscode.TreeItem(el.label, el.collapsed ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.Expanded);
      g.id = 'group:' + el.key; g.description = String(el.items.length); g.contextValue = 'group';
      return g;
    }
    if (el.kind === 'note') {
      const n = new vscode.TreeItem(el.label); n.description = el.detail; n.tooltip = el.detail;
      n.iconPath = new vscode.ThemeIcon('error', new vscode.ThemeColor('errorForeground')); n.contextValue = 'note';
      return n;
    }
    const t = el, active = ACTIVE.test(t.status), failed = /fail|error/.test(t.status || '');
    const item = new vscode.TreeItem(t.title || 'Untitled');
    item.id = t.id;
    item.description = [relTime(t.updated_at), active && 'working', failed && 'failed', t.scheduled && 'scheduled'].filter(Boolean).join(' · ');
    const blue = new vscode.ThemeColor('charts.blue');
    item.iconPath = t.archived ? new vscode.ThemeIcon('archive')
      : active ? new vscode.ThemeIcon('loading~spin', blue)
      : failed ? new vscode.ThemeIcon('error', new vscode.ThemeColor('errorForeground'))
      : t.unread ? new vscode.ThemeIcon('circle-filled', blue)
      : t.scheduled ? new vscode.ThemeIcon('clock')
      : new vscode.ThemeIcon('comment');
    const tip = new vscode.MarkdownString();
    tip.appendMarkdown(`**${(t.title || 'Untitled').replace(/([*_`\[\]])/g, '\\$1')}**\n\n`);
    if (t.preview) tip.appendText(t.preview.replace(/\s+/g, ' ').slice(0, 280) + '\n\n');
    tip.appendMarkdown(`${t.status || ''} · ${t.updated_at ? new Date(t.updated_at).toLocaleString() : ''}${t.here ? ' · this project' : ''}`);
    item.tooltip = tip;
    item.contextValue = 'session' + (t.archived ? '.archived' : '') + (t.section === 'pinned' ? '.pinned' : '');
    item.command = { command: 'perplexity.sessionList.resume', title: 'Open', arguments: [t] };
    return item;
  }
}

// ---------------------------------------------------------------- fix-with code actions
class FixProvider {
  provideCodeActions(doc, range, ctx) {
    if (!cfg().get('showFixActions') || !ctx.diagnostics.length) return [];
    const a = new vscode.CodeAction('Fix with Perplexity', vscode.CodeActionKind.QuickFix);
    a.command = { command: 'perplexity.fixDiagnostics', title: 'Fix with Perplexity', arguments: [doc.uri, ctx.diagnostics] };
    return [a];
  }
}

// ---------------------------------------------------------------- extension controller
class Extension {
  constructor(context) {
    this.context = context; this.store = new Store(context); this.models = null;
    this.panels = new Set(); this.lastHost = null; this.closed = [];
    this.lastEditor = null; // { uri, selection } of the code editor used last
    this.sessions = new SessionsTree(this);
  }
  trackEditor(ed) {
    if (!ed || !['file', 'untitled', 'vscode-remote'].includes(ed.document.uri.scheme)) return;
    this.lastEditor = { uri: ed.document.uri, selection: ed.selection };
  }
  activeFileLabel() {
    const ed = vscode.window.activeTextEditor;
    const uri = ed ? ed.document.uri : this.lastEditor && this.lastEditor.uri;
    return uri ? path.basename(uri.fsPath || uri.path || '') : '';
  }
  /** The document and selection to use as chat context. */
  async editorContext() {
    const ed = vscode.window.activeTextEditor || vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === 'file');
    if (ed) return { doc: ed.document, selection: ed.selection };
    if (!this.lastEditor) return null;
    try { return { doc: await vscode.workspace.openTextDocument(this.lastEditor.uri), selection: this.lastEditor.selection }; } catch { return null; }
  }
  /** A live editor to write into; reopens the last code file if only the chat is visible. */
  async targetEditor() {
    const ed = vscode.window.activeTextEditor || vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === 'file');
    if (ed) return ed;
    if (!this.lastEditor) return null;
    try { return await vscode.window.showTextDocument(this.lastEditor.uri, { selection: this.lastEditor.selection, preview: false }); } catch { return null; }
  }
  hosts() { return [...this.panels]; }
  active() { return this.lastHost && this.panels.has(this.lastHost) ? this.lastHost : [...this.panels][0]; }
  broadcastState() { this.hosts().forEach((h) => h.sendState()); }
  updateContext() { vscode.commands.executeCommand('setContext', 'perplexity.busy', this.hosts().some((h) => h.proc)); }

  async loadModels() {
    if (this.models) return this.models;
    try { this.models = JSON.parse(await runCli(['computer', 'models', '--json', '--efforts'])); } catch (e) { log.appendLine('models: ' + e.message); }
    return this.models;
  }
  modelArgs() {
    const sel = this.store.selection, a = [];
    if (sel.mode) a.push('-m', sel.mode);
    else if (sel.model) {
      let id = sel.model;
      const m = this.models && this.models.models.find((x) => x.model === sel.model);
      if (m && sel.speed) { const sp = (m.speeds || []).find((x) => x.label.toLowerCase() === sel.speed.toLowerCase()); if (sp) id = sp.model; }
      a.push('-m', id);
    } else if (cfg().get('model')) a.push('-m', cfg().get('model'));
    if (sel.effort && !sel.mode) a.push('--effort', sel.effort);
    return a;
  }
  /**
   * Describe a model choice in words: preset, model name, reasoning and speed.
   * `spec` is a picker selection, or { model, effort } as reported for a session.
   */
  describeModel(spec) {
    const picked = spec || this.store.selection;
    const M = this.models, cap = (x) => (x ? x[0].toUpperCase() + x.slice(1) : '');
    let mode = picked.mode || '', id = picked.model || '';
    const isDefault = !spec && !mode && !id;
    const out = { head: '', name: '', effort: '', speed: '', tip: '' };
    if (!M) { out.head = mode ? cap(mode) : id ? '' : 'Default'; out.name = id; out.label = [out.head, out.name].filter(Boolean).join(' · ') || 'Default'; return out; }
    if (isDefault && cfg().get('model')) id = cfg().get('model');            // perplexity.model setting
    if (id && M.modes.some((x) => x.mode === id)) { mode = id; id = ''; }     // a preset given by name
    if (!mode && !id) { const d = M.modes.find((x) => x.default); if (d) mode = d.mode; } // account default
    if (mode) {
      const md = M.modes.find((x) => x.mode === mode);
      const m = md && M.models.filter((x) => md.description.includes(x.label)).sort((a, b) => b.label.length - a.label.length)[0];
      out.head = (isDefault ? 'Default · ' : '') + (md ? md.label : cap(mode));
      out.name = m ? m.label : '';
      out.effort = cap(picked.effort || '');
      out.tip = md ? `${md.label} preset: ${md.description} The preset sets the reasoning level itself.` : '';
    } else {
      let m = M.models.find((x) => x.model === id), speed = '';
      if (!m) for (const x of M.models) { const sp = (x.speeds || []).find((y) => y.model === id); if (sp) { m = x; speed = sp.label; } }
      out.head = isDefault ? 'Default' : '';
      out.name = m ? m.label : id;
      out.effort = cap(picked.effort || (m && m.default_effort) || '');
      out.speed = m && m.speeds && m.speeds.length ? (speed || cap((picked.speed || 'Normal').toLowerCase())) : '';
      out.tip = m ? m.description : '';
    }
    out.label = [out.head, out.name, out.effort, out.speed].filter(Boolean).join(' · ');
    return out;
  }

  async listSessions(search, archived) {
    const args = ['computer', 'session', 'list', '--json', '--limit', '50', '--prefer-here'];
    if (search) args.push('--search', search);
    if (archived) args.push('--all');
    return (JSON.parse(await runCli(args, workspaceDir())).tasks || []);
  }

  /** Where chat tabs open: the main editor area (like a file), or beside it. */
  chatColumn() { return cfg().get('openSessionsInActiveGroup') === false ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active; }

  openInTab(chat, column) {
    const panel = vscode.window.createWebviewPanel('perplexityPanel', 'Perplexity', column || this.chatColumn(),
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')] });
    return this.attachPanel(panel, chat);
  }

  /** Wire a chat UI into a tab (a new one, or one VS Code restored after a reload). */
  attachPanel(panel, chat) {
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'logo.svg');
    const host = new ChatHost(this, panel.webview, 'panel', panel);
    host.chat = chat ? JSON.parse(JSON.stringify(chat)) : null;
    if (chat && chat.title) panel.title = 'Perplexity: ' + chat.title;
    this.panels.add(host); this.lastHost = host;
    panel.onDidChangeViewState(() => { if (panel.active) this.lastHost = host; });
    panel.onDidDispose(() => { this.panels.delete(host); host.stop(); this.store.save(host.chat); if (host.chat) this.closed.push(host.chat.id);
      vscode.commands.executeCommand('setContext', 'perplexity.lastClosedWasSession', this.closed.length > 0); });
    return host;
  }

  /** Open a session as a chat tab; if it is already open, show that tab instead. */
  async openSession(id, title, column) {
    const open = [...this.panels].find((h) => h.pendingId === id || (h.chat && (h.chat.threadId === id || h.chat.id === id)));
    if (open) { open.panel.reveal(); return open; }
    const local = this.store.get(id);
    const host = this.openInTab(local || null, column);
    if (local) return host;
    host.pendingId = id; host.panel.title = 'Perplexity: ' + (title || 'Session');
    try { await host.openRemote(id, title); } finally { host.pendingId = null; }
    return host;
  }

  /** Focus the current chat tab, opening one if there is none. */
  async focusChat() {
    let h = this.active();
    if (h) h.panel.reveal(); else h = this.openInTab(null);
    await h.whenReady();
    h.post({ type: 'focus' });
    return h;
  }

  openTerminal(sessionId) {
    const t = vscode.window.createTerminal({ name: 'Perplexity', cwd: workspaceDir(), env: cfg().get('environmentVariables') || {}, location: { viewColumn: vscode.ViewColumn.Beside } });
    t.show(); t.sendText(`${cliPath()} computer${sessionId ? ' --resume ' + sessionId : ''}`);
  }

  /** Review changes in the workspace (git): open diffs, accept = stage, reject = revert. */
  async reviewChanges() {
    const cwd = workspaceDir(); if (!cwd) throw new Error('Open a folder first.');
    const out = await git(['status', '--porcelain'], cwd);
    const files = out.split('\n').filter(Boolean).map((l) => ({ code: l.slice(0, 2).trim(), file: l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop() }));
    if (!files.length) return vscode.window.showInformationMessage('No uncommitted changes in this workspace.');
    const pick = await vscode.window.showQuickPick([
      { label: '$(check-all) Accept all (stage)', all: 'accept' }, { label: '$(discard) Reject all (revert)', all: 'reject' },
      ...files.map((f) => ({ label: f.file, description: f.code, f })),
    ], { placeHolder: 'Changed files. Pick one to review its diff.' });
    if (!pick) return;
    if (pick.all === 'accept') { await git(['add', '-A'], cwd); return vscode.window.showInformationMessage('Staged all changes.'); }
    if (pick.all === 'reject') return this.rejectFiles(files);
    const uri = vscode.Uri.file(path.join(cwd, pick.f.file));
    if (pick.f.code === '??') await vscode.window.showTextDocument(uri); else await vscode.commands.executeCommand('git.openChange', uri);
    const act = await vscode.window.showInformationMessage(`Review ${pick.f.file}`, 'Accept (stage)', 'Reject (revert)', 'Next file');
    if (act === 'Accept (stage)') await git(['add', '--', pick.f.file], cwd);
    if (act === 'Reject (revert)') await this.rejectFiles([pick.f]);
    if (act) return this.reviewChanges();
  }
  async rejectFiles(files) {
    const ok = await vscode.window.showWarningMessage(`Revert ${files.length} file(s)? This discards their changes.`, { modal: true }, 'Revert');
    if (ok !== 'Revert') return;
    const cwd = workspaceDir();
    for (const f of files) {
      if (f.code === '??') fs.rmSync(path.join(cwd, f.file), { recursive: true, force: true });
      else await git(['checkout', 'HEAD', '--', f.file], cwd).catch(() => git(['restore', '--', f.file], cwd));
    }
    vscode.window.showInformationMessage(`Reverted ${files.length} file(s).`);
  }

  async prefill(text, opts = {}) {
    const h = await this.focusChat();
    if (h) h.post({ type: 'insertText', text, send: !!opts.send, replace: !!opts.replace });
    return h;
  }
}

// ---------------------------------------------------------------- activate
function activate(context) {
  log = vscode.window.createOutputChannel('Perplexity');
  const ext = new Extension(context);
  const reg = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, (...a) => Promise.resolve(fn(...a)).catch((e) => vscode.window.showErrorMessage('Perplexity: ' + e.message))));
  // Tree commands receive the session object; palette commands fall back to the active chat.
  const sess = (item) => (item && item.id && item.kind !== 'group' ? item : null);
  const sessionId = (item) => (sess(item) && sess(item).id) || (ext.active() && ext.active().chat && ext.active().chat.threadId);
  const sessionTitle = (item) => (sess(item) && sess(item).title) || (ext.active() && ext.active().title()) || 'Session';
  const sessionUrl = (item) => (sess(item) && sess(item).web_url) || `https://www.perplexity.ai/computer/tasks/${sessionId(item)}`;
  const sessionCli = async (args, msg) => { await runCli(['computer', 'session', ...args], workspaceDir()); ext.sessions.refresh(); if (msg) vscode.window.setStatusBarMessage(msg, 3000); };

  context.subscriptions.push(
    log,
    vscode.window.registerWebviewPanelSerializer('perplexityPanel', { // bring chat tabs back after a window reload
      async deserializeWebviewPanel(panel, state) {
        const id = state && state.chatId, local = id && ext.store.get(id);
        const host = ext.attachPanel(panel, local || null);
        if (id && !local && !String(id).startsWith('local-')) { host.pendingId = id; host.openRemote(id).catch((e) => log.appendLine('restore: ' + e.message)).finally(() => { host.pendingId = null; }); }
      },
    }),
    (ext.sessions.view = vscode.window.createTreeView('perplexity.sessions', { treeDataProvider: ext.sessions, showCollapseAll: true })),
    vscode.window.onDidChangeActiveTextEditor((ed) => { ext.trackEditor(ed); ext.broadcastState(); }),
    vscode.window.onDidChangeTextEditorSelection((e) => ext.trackEditor(e.textEditor)),
    vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, new FixProvider(), { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
  );

  ext.trackEditor(vscode.window.activeTextEditor);
  ext.sessions.view.onDidChangeVisibility((e) => e.visible && ext.sessions.refresh(), null, context.subscriptions);
  const setCtx = (k, v) => vscode.commands.executeCommand('setContext', k, v);
  setCtx('perplexity.showAllSessions', ext.store.showAll); setCtx('perplexity.sessionsFiltered', false);

  // status bar entry
  const sb = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  sb.text = '$(sparkle) Perplexity'; sb.tooltip = 'Open Perplexity chat'; sb.command = 'perplexity.focus'; sb.show();
  context.subscriptions.push(sb);

  // opening
  reg('perplexity.sidebar.open', () => vscode.commands.executeCommand('perplexity.sessions.focus'));
  reg('perplexity.editor.open', () => ext.openInTab(null));
  reg('perplexity.editor.openBeside', () => ext.openInTab(null, vscode.ViewColumn.Beside));
  reg('perplexity.primaryEditor.open', () => ext.openInTab(null, vscode.ViewColumn.One));
  reg('perplexity.editor.openLast', () => { const c = ext.store.chats[0]; return c ? ext.openSession(c.threadId || c.id, c.title) : ext.openInTab(null); });
  reg('perplexity.window.open', async () => { const h = ext.openInTab(null, vscode.ViewColumn.Active); await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow'); return h; });
  reg('perplexity.terminal.open', () => ext.openTerminal());
  reg('perplexity.focus', () => ext.focusChat());
  reg('perplexity.blur', () => vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup'));
  reg('perplexity.focusLastMessage', async () => { const h = await ext.focusChat(); h && h.post({ type: 'focusLast' }); });
  reg('perplexity.toggleFocusView', async () => { await cfg().update('focusView', !cfg().get('focusView'), vscode.ConfigurationTarget.Global); });
  reg('perplexity.newChat', async () => { const h = ext.openInTab(null); await h.whenReady(); h.post({ type: 'focus' }); });
  reg('perplexity.history', async () => { const h = await ext.focusChat(); h.post({ type: 'openHistory', search: '' }); });
  reg('perplexity.reopenClosedSession', () => { const id = ext.closed.pop(); if (id) ext.openInTab(ext.store.get(id)); vscode.commands.executeCommand('setContext', 'perplexity.lastClosedWasSession', ext.closed.length > 0); });
  reg('perplexity.nextPrompt', () => ext.active() && ext.active().post({ type: 'navPrompt', dir: 1 }));
  reg('perplexity.previousPrompt', () => ext.active() && ext.active().post({ type: 'navPrompt', dir: -1 }));
  const cycle = (d) => { const list = ext.store.chats; if (!list.length) return; const h = ext.active(); if (!h) return;
    const i = list.findIndex((c) => h.chat && c.id === h.chat.id); h.load(list[(i + d + list.length) % list.length]); };
  reg('perplexity.nextSession', () => cycle(1));
  reg('perplexity.previousSession', () => cycle(-1));
  reg('perplexity.showLogs', () => log.show());
  reg('perplexity.logout', async () => { const ok = await vscode.window.showWarningMessage('Sign out of the Perplexity CLI on this device?', { modal: true }, 'Sign out'); if (ok) { await runCli(['logout']); vscode.window.showInformationMessage('Signed out. Run `perplexity login` in a terminal to sign in again.'); } });
  reg('perplexity.login', () => { const t = vscode.window.createTerminal('Perplexity login'); t.show(); t.sendText(`${cliPath()} login`); });
  reg('perplexity.update', () => { const t = vscode.window.createTerminal('Perplexity update'); t.show(); t.sendText(`${cliPath()} update`); });
  reg('perplexity.doctor', async () => { const out = await runCli(['doctor']).catch((e) => e.message); const d = await vscode.workspace.openTextDocument({ content: out }); vscode.window.showTextDocument(d); });

  // adding context
  reg('perplexity.insertAtMention', () => { const m = mentionFor(vscode.window.activeTextEditor); if (m) ext.prefill(m + ' '); });
  reg('perplexity.addToChat', async (uri, uris) => {
    const list = (uris && uris.length ? uris : uri ? [uri] : []).map((u) => (u.resourceUri || u));
    if (list.length && list[0].fsPath) {
      const imgs = list.filter((u) => isImage(u.fsPath)), rest = list.filter((u) => !isImage(u.fsPath));
      const h = await ext.prefill(rest.map((u) => '@' + vscode.workspace.asRelativePath(u)).join(' ') + (rest.length ? ' ' : ''));
      imgs.forEach((u) => h && h.addAttachment(u.fsPath)); return;
    }
    const m = mentionFor(vscode.window.activeTextEditor); if (m) ext.prefill(m + ' ');
  });
  reg('perplexity.askSelection', () => { const m = mentionFor(vscode.window.activeTextEditor); ext.prefill(`Explain ${m} `); });
  reg('perplexity.addCellToChat', async (cell) => {
    const c = cell || (vscode.window.activeNotebookEditor && vscode.window.activeNotebookEditor.notebook.cellAt(vscode.window.activeNotebookEditor.selections[0].start));
    if (!c) return; ext.prefill(`Notebook cell ${c.index + 1} (${c.document.languageId}):\n\`\`\`\n${c.document.getText()}\n\`\`\`\n`);
  });
  reg('perplexity.fixDiagnostics', async (uri, diags) => {
    const ed = vscode.window.activeTextEditor; uri = uri || (ed && ed.document.uri); if (!uri) return;
    diags = diags || vscode.languages.getDiagnostics(uri).filter((d) => !ed || d.range.contains(ed.selection.active));
    const rel = vscode.workspace.asRelativePath(uri);
    const lines = diags.map((d) => `- ${rel}:${d.range.start.line + 1}: ${d.message}${d.source ? ` (${d.source})` : ''}`).join('\n');
    const first = diags[0] ? diags[0].range.start.line + 1 : 1;
    ext.prefill(`Fix these problems in @${rel}#L${Math.max(1, first - 20)}-${first + 20} and edit the file directly:\n${lines}`, { send: true });
  });
  reg('perplexity.fixTestFailure', (msg) => {
    const text = msg && (msg.message && (msg.message.value || msg.message)) || (msg && msg.test && msg.test.label) || 'the failing test';
    ext.prefill(`This test failed. Find the cause and fix it:\n${typeof text === 'string' ? text : JSON.stringify(text)}`, { send: true });
  });
  reg('perplexity.resolveMergeConflicts', async (arg) => {
    const files = (await git(['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split('\n').filter(Boolean);
    const target = arg && arg.resourceUri ? [vscode.workspace.asRelativePath(arg.resourceUri)] : files;
    if (!target.length) return vscode.window.showInformationMessage('No merge conflicts found.');
    ext.prefill(`Resolve the git merge conflicts in ${target.map((f) => '@' + f).join(' ')}. Keep both sides' intent, remove the conflict markers, and edit the files directly. Explain each resolution briefly.`, { send: true });
  });
  reg('perplexity.explainCommit', async () => { const out = await git(['log', '-1', '-p', '--stat']).catch((e) => e.message); ext.prefill('Review this commit:\n```diff\n' + out.slice(0, 60000) + '\n```\n'); });
  reg('perplexity.generateCommitMessage', async () => {
    const diff = await git(['diff', '--cached']).catch(() => '');
    if (!diff.trim()) return vscode.window.showInformationMessage('Stage some changes first.');
    ext.prefill('Write a concise conventional commit message for this staged diff. Reply with only the message.\n```diff\n' + diff.slice(0, 60000) + '\n```', { send: true });
  });

  // changes
  reg('perplexity.reviewSessionChanges', () => ext.reviewChanges());
  reg('perplexity.refreshSessionChanges', async () => { const id = sessionId(); if (!id) throw new Error('No session.'); const d = await vscode.workspace.openTextDocument({ content: await runCli(['computer', 'session', 'diff', id], workspaceDir()), language: 'diff' }); vscode.window.showTextDocument(d); });
  reg('perplexity.acceptProposedDiff', async () => { const ed = vscode.window.activeTextEditor; if (!ed) return; await git(['add', '--', ed.document.uri.fsPath]); vscode.window.setStatusBarMessage('Accepted (staged) ' + path.basename(ed.document.uri.fsPath), 3000); });
  reg('perplexity.rejectProposedDiff', async () => { const ed = vscode.window.activeTextEditor; if (!ed) return; const rel = path.relative(workspaceDir(), ed.document.uri.fsPath); await ext.rejectFiles([{ file: rel, code: 'M' }]); });

  // sessions view
  reg('perplexity.sessionsView.refresh', () => ext.sessions.refresh());
  reg('perplexity.sessionsView.toggleArchived', () => { ext.sessions.showArchived = !ext.sessions.showArchived; ext.sessions.refresh(); });
  reg('perplexity.sessionsView.newSession', () => vscode.commands.executeCommand('perplexity.newChat'));
  reg('perplexity.sessionsView.search', async () => {
    const q = await vscode.window.showInputBox({ prompt: 'Search sessions', placeHolder: 'Words from the title or the conversation', value: ext.sessions.search });
    if (q === undefined) return;
    ext.sessions.search = q.trim(); setCtx('perplexity.sessionsFiltered', !!ext.sessions.search); ext.sessions.refresh();
  });
  reg('perplexity.sessionsView.clearSearch', () => { ext.sessions.search = ''; setCtx('perplexity.sessionsFiltered', false); ext.sessions.refresh(); });
  const scope = (all) => { ext.store.showAll = all; setCtx('perplexity.showAllSessions', all); ext.sessions.redraw(); };
  reg('perplexity.sessionsView.showAll', () => scope(true));
  reg('perplexity.sessionsView.showProject', () => scope(false));
  reg('perplexity.sessionList.resume', (item) => ext.openSession(sessionId(item), sessionTitle(item)));
  reg('perplexity.sessionList.openInTab', (item) => ext.openSession(sessionId(item), sessionTitle(item), vscode.ViewColumn.Beside));
  reg('perplexity.sessionList.rename', async (item) => {
    const id = sessionId(item), t = await vscode.window.showInputBox({ prompt: 'Rename session', value: sessionTitle(item) });
    if (!t) return;
    await sessionCli(['rename', id, t], 'Renamed');
    const local = ext.store.get(id); if (local) { local.title = t; await ext.store.save(local); }
    const open = ext.hosts().find((h) => h.chat && h.chat.threadId === id); if (open) { open.chat.title = t; open.load(open.chat); }
  });
  reg('perplexity.sessionList.copyId', (item) => vscode.env.clipboard.writeText(sessionId(item)));
  reg('perplexity.copyLink', (item) => vscode.env.clipboard.writeText(sessionUrl(item)));
  reg('perplexity.openLinkInBrowser', (item) => vscode.env.openExternal(vscode.Uri.parse(sessionUrl(item))));
  reg('perplexity.sessionList.archive', (item) => sessionCli(['archive', sessionId(item)], 'Archived'));
  reg('perplexity.sessionList.unarchive', (item) => sessionCli(['unarchive', sessionId(item)], 'Unarchived'));
  reg('perplexity.sessionList.pin', (item) => sessionCli(['pin', sessionId(item)], 'Pinned'));
  reg('perplexity.sessionList.unpin', (item) => sessionCli(['unpin', sessionId(item)], 'Unpinned'));
  reg('perplexity.sessionList.stop', (item) => sessionCli(['stop', sessionId(item)], 'Stopped'));
  reg('perplexity.sessionList.export', async (item) => { const d = await vscode.workspace.openTextDocument({ content: await runCli(['computer', 'session', 'export', sessionId(item)], workspaceDir()), language: 'markdown' }); vscode.window.showTextDocument(d); });
  reg('perplexity.sessionList.delete', async (item) => {
    const id = sessionId(item);
    const ok = await vscode.window.showWarningMessage(`Delete "${sessionTitle(item)}" permanently?`, { modal: true }, 'Delete');
    if (ok === 'Delete') { await sessionCli(['delete', '--yes', id], 'Deleted'); await ext.store.remove(id); }
  });
  reg('perplexity.quoteSelection', () => ext.active() && ext.active().post({ type: 'quoteSelection' }));

  vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('perplexity')) ext.broadcastState(); }, null, context.subscriptions);
  ext.store.onChange(() => ext.sessions.redraw(), null, context.subscriptions); // a new chat shows up in this project's list
  if (cfg().get('archiveInactiveSessionsDays') > 0) setTimeout(() => autoArchive(ext).catch(() => {}), 15000);
}

async function autoArchive(ext) {
  const days = cfg().get('archiveInactiveSessionsDays'), cutoff = Date.now() - days * 86400000;
  const old = (await ext.listSessions()).filter((t) => !t.archived && !t.pinned && t.status === 'completed' && !t.unread && Date.parse(t.updated_at) < cutoff);
  if (old.length) { await runCli(['computer', 'session', 'archive', ...old.map((t) => t.id)]); ext.sessions.refresh(); log.appendLine(`Archived ${old.length} inactive session(s).`); }
}

module.exports = { activate, deactivate() {} };
