// Perplexity Chat for VS Code / Antigravity, backed by the Perplexity CLI.
// Feature set modelled on the Claude Code extension: a Sessions side bar, chats in editor tabs,
// @-mentions, add-to-chat, fix-with actions, checkpoints and change review, keybindings, settings.
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Checkpoints } = require('./checkpoints');
const { Review } = require('./review');

const HISTORY_KEY = 'perplexity.chats';
const MAX_LOCAL_CHATS = 200;
let log; // OutputChannel

const SLASH = [
  ['/economy', 'Toggle economy mode: /economy on|off'],
  ['/new', 'Start a new chat'], ['/clear', 'Same as /new'], ['/history', 'Show chat history'],
  ['/sessions', 'Show history, optionally filtered: /sessions <text>'],
  ['/model', 'Pick model, reasoning and speed (works mid-chat)'], ['/mode', 'Use a preset: /mode light|standard|high|ultra'],
  ['/effort', 'Set reasoning: /effort low|medium|high|xhigh|max'], ['/speed', 'Set speed: /speed normal|fast|ultrafast'],
  ['/attach', 'Attach images or files'], ['/mic', 'Start/stop voice recording'], ['/stop', 'Stop the running answer'],
  ['/skill', 'Use a skill for the next new chat: /skill <name>'], ['/incognito', 'Toggle incognito for new chats'],
  ['/device', 'Where new chats run: /device here|cloud|<name>'], ['/web', 'Open this session on perplexity.ai'],
  ['/export', 'Open the full session transcript in an editor'], ['/usage', 'Credits used by this session'],
  ['/rename', 'Rename this session: /rename <title>'], ['/diff', "Show this session's file changes"],
  ['/review', 'Review the files Perplexity changed (keep / undo)'], ['/keep', 'Keep all changes under review'], ['/undo', 'Undo all changes under review'],
  ['/rewind', 'Put files back to before your last message'], ['/plan', 'Plan first: Perplexity proposes a plan before editing'],
  ['/approvals', 'Pause for approvals: /approvals on|off'], ['/worktree', 'Start the next new chat in a Git worktree'],
  ['/fork', 'Fork this session into a new chat'],
  ['/side', 'Ask a side question: /side <question>'], ['/pending', 'Show what this session is waiting on'],
  ['/refresh', 'Reload this session from Perplexity'], ['/tab', 'Open this chat in an editor tab'],
  ['/terminal', 'Open Perplexity CLI in a terminal'], ['/logs', 'Show extension logs'], ['/help', 'List commands'],
];

// ---------------------------------------------------------------- helpers
const cfg = () => vscode.workspace.getConfiguration('perplexity');
const workspaceDir = () => { const f = vscode.workspace.workspaceFolders; return f && f.length ? f[0].uri.fsPath : undefined; };
const cliPath = () => cfg().get('cliPath') || 'perplexity';
function cliEnv() { return { ...process.env, ...(cfg().get('environmentVariables') || {}) }; }

function runCli(args, cwd, quiet) {
  if (!quiet) log.appendLine('$ perplexity ' + args.join(' '));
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '\n… (truncated)' : s; };

/** A step's detail arrives as text or as [{ kind: 'command'|'output', header, text }]. Make it text. */
function detailText(d) {
  if (!d) return '';
  if (typeof d === 'string') return d;
  if (Array.isArray(d)) return d.map((x) => (x && x.kind === 'command' ? '$ ' + (x.text || '') : (x && x.text) || '')).filter(Boolean).join('\n');
  return d.text || '';
}

/** Mentions that stand for editor state rather than a file. */
const SPECIAL_MENTIONS = [
  ['problems', 'Errors and warnings from the Problems panel'], ['diff', 'Your uncommitted Git changes'],
  ['selection', 'The text selected in the editor'], ['tabs', 'The list of open editor tabs'],
];
async function specialMention(name, ext) {
  if (name === 'problems') {
    const sev = ['error', 'warning', 'info', 'hint'], rows = [];
    for (const [uri, diags] of vscode.languages.getDiagnostics()) for (const d of diags) if (d.severity <= 1) rows.push(`${vscode.workspace.asRelativePath(uri)}:${d.range.start.line + 1}: ${sev[d.severity]}: ${d.message}${d.source ? ` (${d.source})` : ''}`);
    return `\n\nProblems reported by the editor (${rows.length}):\n${rows.slice(0, 150).join('\n') || 'none'}`;
  }
  if (name === 'diff') {
    const out = await git(['diff', 'HEAD']).catch(() => git(['diff'])).catch((e) => 'Could not read the Git diff: ' + e.message);
    return '\n\nMy uncommitted changes:\n```diff\n' + clip(out || '(no changes)', 60000) + '\n```';
  }
  if (name === 'selection') {
    const ctx = await ext.editorContext();
    if (!ctx || !ctx.selection || ctx.selection.isEmpty) return '\n\n(Nothing is selected in the editor.)';
    const rel = vscode.workspace.asRelativePath(ctx.doc.uri), s = ctx.selection;
    return `\n\nSelected in ${rel} lines ${s.start.line + 1}-${s.end.line + 1}:\n\`\`\`${ctx.doc.languageId}\n${clip(ctx.doc.getText(s), 80000)}\n\`\`\``;
  }
  if (name === 'tabs') {
    const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.input && t.input.uri && t.input.uri.scheme === 'file' && vscode.workspace.asRelativePath(t.input.uri)).filter(Boolean);
    return '\n\nOpen editor tabs:\n' + ([...new Set(tabs)].join('\n') || 'none');
  }
  return null;
}

/**
 * Custom slash commands: Markdown files in .perplexity/commands (project or home) or .claude/commands.
 * The file name is the command; "$ARGUMENTS" in the body is replaced by what follows the command.
 */
let customCache = { at: 0, list: [] };
function customCommands() {
  if (Date.now() - customCache.at < 3000) return customCache.list;
  const dirs = [], root = workspaceDir();
  if (root) dirs.push(path.join(root, '.perplexity', 'commands'), path.join(root, '.claude', 'commands'));
  dirs.push(path.join(os.homedir(), '.perplexity', 'commands'));
  const list = [], seen = new Set(SLASH.map(([c]) => c));
  for (const dir of dirs) {
    let names = []; try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names.sort()) {
      if (!/^[\w-]+\.md$/.test(n)) continue;
      const cmd = '/' + n.slice(0, -3).toLowerCase(); if (seen.has(cmd)) continue; seen.add(cmd);
      try {
        let body = fs.readFileSync(path.join(dir, n), 'utf8'), desc = '';
        const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(body);
        if (fm) { body = body.slice(fm[0].length); desc = ((/^description:\s*(.+)$/m.exec(fm[1]) || [])[1] || '').replace(/^["']|["']$/g, ''); }
        list.push({ cmd, desc: desc || body.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 80), body: body.trim() });
      } catch { /* unreadable: skip */ }
    }
  }
  customCache = { at: Date.now(), list };
  return list;
}

/** Text reference for an editor selection, like Claude's @file#L1-5. */
function mentionFor(editor) {
  if (!editor) return '';
  const rel = vscode.workspace.asRelativePath(editor.document.uri);
  const s = editor.selection;
  if (s.isEmpty) return '@' + rel;
  return `@${rel}#L${s.start.line + 1}${s.end.line !== s.start.line ? '-' + (s.end.line + 1) : ''}`;
}

/** Expand @path and @path#L1-5 mentions into attached code blocks. */
async function expandMentions(text, ext, limit = Infinity) {
  const root = workspaceDir();
  const seen = new Set(); let out = '';
  for (const m of text.matchAll(/(?:^|\s)@(problems|diff|selection|tabs)\b(?![./\\\w-])/g)) {
    if (seen.has('@' + m[1])) continue; seen.add('@' + m[1]);
    out += (await specialMention(m[1], ext)) || '';
    if (out.length >= limit) return out;
  }
  if (!root) return out;
  for (const raw of text.matchAll(/(?:^|\s)@([\w./\\-]+)(?:#L(\d+)(?:-(\d+))?)?/g)) {
    const m = [...raw]; if (!m[2]) m[1] = m[1].replace(/[.,;:!?)]+$/, '');
    if (out.length >= limit) break;
    const key = JSON.stringify(m.slice(1)); if (seen.has(key) || seen.has('@' + m[1])) continue; seen.add(key);
    const abs = path.resolve(root, m[1]);
    try {
      const st = fs.statSync(abs);
      if (st.isDirectory()) { out += `\n\n${m[1]}/ (folder): ${fs.readdirSync(abs).slice(0, 200).join(', ')}`; continue; }
      let content = (await vscode.workspace.openTextDocument(abs)).getText();
      let where = m[1];
      if (m[2]) { const a = +m[2], b = m[3] ? +m[3] : a; content = content.split('\n').slice(a - 1, b).join('\n'); where += ` lines ${a}-${b}`; }
      const max = Math.min(80000, Math.max(0, limit - out.length));
      out += `\n\nContext from ${where}:\n\`\`\`\n${content.slice(0, max)}\n\`\`\``;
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
  /** Sessions added to, or hidden from, this project's list by hand: { add: [ids], hide: [ids] } */
  get links() { return this.context.workspaceState.get('perplexity.projectLinks', { add: [], hide: [] }); }
  async link(id, inProject) {
    const l = this.links, add = new Set(l.add), hide = new Set(l.hide);
    if (inProject) { add.add(id); hide.delete(id); } else { hide.add(id); add.delete(id); }
    await this.context.workspaceState.update('perplexity.projectLinks', { add: [...add], hide: [...hide] }); this.emitter.fire();
  }
  get showAll() { return this.context.workspaceState.get('perplexity.showAllSessions', false); }
  set showAll(v) { this.context.workspaceState.update('perplexity.showAllSessions', v); }
}

// ---------------------------------------------------------------- one chat UI (an editor tab)
class ChatHost {
  constructor(ext, webview, kind, panel) {
    this.ext = ext; this.webview = webview; this.kind = kind; this.panel = panel;
    this.chat = null; this.proc = null; this.attachments = []; this.rec = null; this.nextSkill = ''; this.voicePending = false;
    this.queue = []; this.planFirst = false; this.worktree = false; this.disposed = false; this.watching = false; this.lastRewind = null; this.switching = null;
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
  <div id="opts" class="pop hidden"></div>
  <form id="composer">
    <div id="queue" class="hidden"></div>
    <div id="chips"></div>
    <textarea id="input" rows="1" aria-label="Message"></textarea>
    <div class="bar">
      <div class="tools">${b('attach', 'attach', 'Attach images or files')}${b('mention', 'at', 'Mention a file')}${b('ctx', 'filecode', 'Include the open file or selection', 'ib', 'aria-pressed="false"')}${b('mic', 'mic', 'Record a voice message')}${b('optsBtn', 'sliders', 'Chat options')}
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

  /** The picker choice shown for this chat: a pending switch, else what the chat runs on, else the shared choice. */
  selectionFor() { const c = this.chat; return (c && c.threadId && (c.pendingModel || c.sel)) || this.store.selection; }
  /** If the picker was changed for this chat, the model its next message will switch to. */
  pendingSwitch() {
    const c = this.chat; if (!c || !c.threadId || !c.pendingModel) return null;
    const next = this.ext.describeModel(c.pendingModel, true);
    return c.model && sameModel(next, c.model) ? null : next;
  }
  /** Change the model. In a chat that already has a session, the change applies from the next message. */
  setModel(selection) {
    this.store.selection = selection; // new chats use it too
    const c = this.chat;
    if (c && c.threadId) {
      c.pendingModel = selection;
      if (!this.pendingSwitch()) delete c.pendingModel;
      else if (cfg().get('economy') !== false) this.post({ type: 'status', text: 'Note: switching models forks this session and uses extra credits on the next reply.' });
    }
    this.ext.broadcastState();
  }

  sendState() {
    const c = cfg(), sw = this.pendingSwitch();
    this.post({ type: 'state', selection: this.selectionFor(), models: this.ext.models,
      slash: SLASH.concat(customCommands().map((x) => [x.cmd, x.desc || 'Custom command', 'custom'])), specials: SPECIAL_MENTIONS,
      attachments: this.attachments.map((f) => ({ name: path.basename(f), image: isImage(f) })),
      recording: !!this.rec, incognito: this.store.incognito, skill: this.nextSkill, busy: !!(this.proc || this.sending),
      activeFile: this.ext.activeFileLabel(), project: workspaceDir() ? path.basename(workspaceDir()) : '',
      title: this.title(), hasSession: !!(this.chat && this.chat.threadId), url: this.chat && this.chat.url,
      modelInfo: this.ext.describeModel(), chatModel: (this.chat && this.chat.threadId && this.chat.model) || null, switchTo: sw,
      review: this.ext.review ? this.ext.review.pending() : [], queue: this.queue.map((q) => q.display || q.text || '(attachment)'),
      options: { economy: c.get('economy') !== false, webFallback: c.get('openWebOnNoCredits') !== false, plan: this.planFirst, worktree: this.worktree, approvals: c.get('onInteraction') === 'fail', incognito: this.store.incognito,
        checkpoints: c.get('checkpoints') !== false, canCheckpoint: !!this.ext.checkpoints, stepOutput: c.get('stepOutput') !== false },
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
        case 'setModel': return this.setModel(m.selection);
        case 'answer': return await this.answerAsk(m.ask, m.answers || []);
        case 'approvePlan': this.planFirst = false; this.sendState(); return await this.send('Go ahead and carry out the plan.', false);
        case 'unqueue': this.queue.splice(m.index, 1); return this.sendState();
        case 'option': return await this.setOption(m.key, m.value);
        case 'rewind': return await this.rewind(m.index);
        case 'undoRewind': return await this.undoRewind();
        case 'watch': return this.watchPending();
        case 'fileAction': return await this.fileAction(m);
        case 'loadModels': await this.ext.loadModels(); return this.sendState();
        case 'mentionSearch': return await this.mentionSearch(m.query);
        case 'pickMention': return await this.pickMention();
        case 'review': return await this.ext.reviewChanges();
        case 'refresh': return await this.pullAnswer();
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
  /** Fetch the latest reply from Perplexity into the last message, keeping steps, file lists and cards. */
  async pullAnswer() {
    const chat = this.chat, id = chat && chat.threadId; if (!id) return false;
    const remote = parseTranscript(await runCli(['computer', 'session', 'export', id], workspaceDir()));
    const last = [...remote].reverse().find((m) => m.role === 'assistant' && m.text);
    const mine = [...chat.messages].reverse().find((m) => m.role === 'assistant');
    if (!last || !mine) { if (!mine) await this.refresh(); return false; }
    const changed = mine.text !== last.text;
    mine.text = last.text; if (!(mine.steps || []).length && last.steps) mine.steps = last.steps;
    await this.store.save(chat); if (this.chat === chat) this.load(chat);
    return changed;
  }

  // ---------- questions and approvals
  /** Reply to a question Perplexity asked. The reply goes in as the next message of the session. */
  async answerAsk(askId, answers) {
    const chat = this.chat; if (!chat) return;
    let ask = null; for (const m of chat.messages) for (const a of m.asks || []) if (a.id === askId) ask = a;
    if (!ask) return;
    const qs = ask.questions || [], rows = answers.map((v, i) => ({ q: qs[i] || {}, v: String(v || '').trim() })).filter((r) => r.v);
    if (!rows.length) return;
    const masked = rows.some((r) => r.q.masked);
    // One question: send the bare answer, as the CLI expects. Several: label each answer with its question.
    const text = rows.length === 1 ? rows[0].v : rows.map((r) => `${r.q.prompt || 'Answer'}: ${r.v}`).join('\n');
    const display = rows.map((r) => (rows.length > 1 ? (r.q.prompt || 'Answer') + ': ' : '') + (r.q.masked ? '••••••' : r.v)).join('\n');
    ask.state = 'answered'; ask.reply = display;
    return this.send(text, false, { display, noExpand: true, secret: masked });
  }
  /**
   * An approval can only be granted on perplexity.ai. While one is open, check now and then whether it was
   * settled there, and bring the reply into the chat once the session finishes.
   */
  async watchPending() {
    const chat = this.chat, id = chat && chat.threadId;
    if (!id || this.watching) return;
    this.watching = true;
    const open = () => chat.messages.flatMap((m) => m.asks || []).filter((a) => a.state === 'open');
    try {
      const until = Date.now() + 30 * 60000; let settled = false;
      while (!this.disposed && this.chat === chat && !this.proc && !this.sending && Date.now() < until) {
        let p; try { p = JSON.parse(await runCli(['computer', 'session', 'pending', '--json', id], workspaceDir(), true)); } catch (e) { log.appendLine('pending: ' + e.message); await sleep(8000); continue; }
        if (!p.pending && !settled) { settled = true; open().forEach((a) => { a.state = 'settled'; }); this.post({ type: 'status', text: 'Settled on the web. Waiting for Perplexity to finish…' }); this.load(chat); this.post({ type: 'busy', busy: true }); }
        if (settled && !ACTIVE.test(p.status || '')) { await this.pullAnswer(); break; }
        if (!settled && !open().length) break; // answered some other way
        await sleep(settled ? 4000 : 6000);
      }
    } finally {
      this.watching = false;
      if (!this.disposed && !this.proc && !this.sending) { this.post({ type: 'busy', busy: false }); this.post({ type: 'status', text: '' }); await this.store.save(chat); this.ext.sessions.refresh(); }
    }
  }

  // ---------- options, checkpoints, review
  async setOption(key, value) {
    const say = (t) => this.post({ type: 'status', text: t });
    switch (key) {
      case 'plan': this.planFirst = !!value; say(value ? 'Plan first is on: Perplexity proposes a plan and waits for your go-ahead.' : 'Plan first is off.'); break;
      case 'worktree': this.worktree = !!value; say(value ? 'The next new chat starts in its own Git worktree.' : ''); break;
      case 'approvals': await cfg().update('onInteraction', value ? 'fail' : 'deny', vscode.ConfigurationTarget.Global);
        say(value ? 'Perplexity now pauses when it needs approval. You approve on perplexity.ai and the chat picks up the result.' : 'Approval requests are declined automatically so the turn keeps going.'); break;
      case 'incognito': this.store.incognito = !!value; return this.ext.broadcastState();
      case 'checkpoints': await cfg().update('checkpoints', !!value, vscode.ConfigurationTarget.Global); break;
      case 'economy': await cfg().update('economy', !!value, vscode.ConfigurationTarget.Global);
        say(value ? 'Economy on. Existing sessions keep their model.' : 'Economy off.'); break;
      case 'webFallback': await cfg().update('openWebOnNoCredits', !!value, vscode.ConfigurationTarget.Global);
        say(value ? 'Web fallback on: opens Perplexity Web automatically if Computer credits run out.' : 'Web fallback off: shows a button instead of opening Perplexity Web automatically.'); break;
      case 'stepOutput': await cfg().update('stepOutput', !!value, vscode.ConfigurationTarget.Global); break;
    }
    this.sendState();
  }
  async fileAction(m) {
    const rv = this.ext.review; if (!rv) return;
    const msg = this.chat && this.chat.messages[m.index], rel = m.path;
    switch (m.action) {
      case 'diff':
        if (rv.has(rel)) return rv.openDiff(rel);
        if (msg && msg.cp) return rv.openSnapshotDiff(rel, msg.cp.before, msg.cp.after);
        return this.openFile(rel);
      case 'keep': return rv.keepFile(rel);
      case 'undo': return rv.undoFile(rel);
      case 'keepAll': return Promise.all((m.paths || []).map((p) => rv.keepFile(p)));
      case 'undoAll': return this.ext.undoFiles((m.paths || []).filter((p) => rv.has(p)));
    }
  }
  /** Put the project's files back the way they were before message `index` was sent. */
  async rewind(index) {
    const cps = this.ext.checkpoints, chat = this.chat; if (!chat) return;
    const users = chat.messages.map((x, i) => ({ x, i })).filter((r) => r.x.role === 'user' && r.x.cp);
    const target = index == null ? users[users.length - 1] : users.find((r) => r.i === index);
    if (!cps || !target) throw new Error('There is no checkpoint for that message.');
    if (this.proc || this.sending) throw new Error('Stop the running answer first.');
    await vscode.workspace.saveAll(false); // unsaved edits belong in the "before rewind" snapshot too
    const now = await cps.snapshot('before rewind'); if (!now) throw new Error('Could not save the current state, so nothing was changed.');
    const files = await cps.changed(target.x.cp, now);
    if (!files.length) return this.post({ type: 'info', text: 'Nothing to rewind: the files already match that point.' });
    const names = files.slice(0, 8).map((f) => f.path).join('\n') + (files.length > 8 ? `\n… and ${files.length - 8} more` : '');
    const ok = await vscode.window.showWarningMessage(`Rewind ${files.length} file${files.length === 1 ? '' : 's'} to before this message?`,
      { modal: true, detail: `${names}\n\nEvery change made to these files since then is undone, including edits you made yourself. The conversation is kept. You can undo the rewind afterwards.` }, 'Rewind files');
    if (ok !== 'Rewind files') return;
    const reviewBefore = this.ext.review ? { ...this.ext.review.state } : null;
    await cps.restore(target.x.cp, files.map((f) => f.path));
    if (this.ext.review) await this.ext.review.forget(files.map((f) => f.path));
    this.lastRewind = { undo: now, to: target.x.cp, review: reviewBefore };
    this.post({ type: 'rewound', count: files.length });
  }
  async undoRewind() {
    const cps = this.ext.checkpoints, r = this.lastRewind; if (!cps || !r) return;
    const files = await cps.changed(r.to, r.undo);
    await cps.restore(r.undo, files.map((f) => f.path));
    if (this.ext.review && r.review) { await this.ext.review.save({ ...r.review, ...this.ext.review.state }); await this.ext.review.settle(Object.keys(r.review)); }
    this.lastRewind = null;
    this.post({ type: 'info', text: `Rewind undone: ${files.length} file${files.length === 1 ? '' : 's'} restored.` });
  }

  async showHistory(search) {
    const hidden = new Set(this.store.links.hide);
    const local = this.store.chats.filter((c) => !hidden.has(c.threadId || c.id)).map((c) => ({ id: c.id, title: c.title, updated: c.updatedAt, source: 'local', model: c.model && c.model.label }))
      .filter((c) => !search || (c.title || '').toLowerCase().includes(search.toLowerCase()));
    this.post({ type: 'history', local, remote: null, loading: true });
    const remote = await this.ext.listSessions(search).catch((e) => { this.post({ type: 'error', text: 'Could not list sessions: ' + e.message }); return []; });
    const ids = new Set(this.store.chats.flatMap((c) => [c.id, c.threadId]));
    this.post({ type: 'history', local, remote: remote.filter((r) => !ids.has(r.id)).map((t) => ({ id: t.id, title: t.title, updated: t.updated_at, status: t.status, source: 'remote', here: !!t.inProject })), loading: false });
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
    const setSel = (s) => this.setModel({ ...this.selectionFor(), ...s });
    const show = async (content, language) => vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content, language }), { preview: true });
    switch (cmd) {
      case '/economy': {
        const mode = arg.toLowerCase();
        if (mode && mode !== 'on' && mode !== 'off') throw new Error('Use /economy on|off');
        return this.setOption('economy', mode ? mode === 'on' : cfg().get('economy') === false);
      }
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
      case '/keep': return this.ext.review && this.ext.review.keepAll();
      case '/undo': return this.ext.undoFiles();
      case '/rewind': return this.rewind(null);
      case '/plan': return this.setOption('plan', arg ? /^(on|yes|true)$/i.test(arg) : !this.planFirst);
      case '/approvals': return this.setOption('approvals', arg ? /^(on|yes|true)$/i.test(arg) : cfg().get('onInteraction') !== 'fail');
      case '/worktree': return this.setOption('worktree', !this.worktree);
      case '/usage': return this.post({ type: 'info', text: (await runCli(['computer', 'session', 'usage', need()], workspaceDir())).trim() });
      case '/pending': return this.post({ type: 'info', text: (await runCli(['computer', 'session', 'pending', need()], workspaceDir())).trim() || 'Nothing pending.' });
      case '/refresh': return this.refresh();
      case '/rename': if (!arg) throw new Error('Use /rename <title>');
        if (id) await runCli(['computer', 'session', 'rename', '--title', arg, id], workspaceDir());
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
      case '/help': return this.post({ type: 'info', text: SLASH.concat(customCommands().map((x) => [x.cmd, x.desc + ' (custom)'])).map(([c, d]) => `${c.padEnd(11)} ${d}`).join('\n') +
        '\n\n@file or @file#L1-5 attaches a file. @problems, @diff, @selection and @tabs attach editor state.\nPaste images into the box. Ctrl+Alt+Up/Down jumps between prompts. Ctrl+F searches the chat.\nYour own commands: add Markdown files to .perplexity/commands/ (use $ARGUMENTS for what you type after the command).' });
      default: {
        const custom = customCommands().find((x) => x.cmd === cmd);
        if (!custom) throw new Error(`Unknown command ${cmd}. Type /help.`);
        const body = /\$ARGUMENTS/.test(custom.body) ? custom.body.replace(/\$ARGUMENTS/g, () => arg) : custom.body + (arg ? '\n\n' + arg : '');
        return this.send(body, false, { display: (cmd + ' ' + arg).trim() });
      }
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
  /**
   * opts.display: text to show for the message instead of the prompt; opts.noExpand: send the text as is;
   * opts.secret: never keep the prompt (a masked answer); opts.files / opts.voice: taken from the queue.
   */
  async send(text, includeContext, opts = {}) {
    text = (text || '').trim();
    if (this.proc || this.sending) { // busy: line the message up, it goes out when this turn is done
      const files = opts.files || this.attachments.splice(0);
      if (!text && !files.length) return;
      this.queue.push({ ...opts, text, includeContext, files, voice: opts.voice !== undefined ? opts.voice : this.voicePending });
      this.voicePending = false;
      return this.sendState();
    }
    const files = opts.files || this.attachments.splice(0);
    const voice = opts.voice !== undefined ? opts.voice : this.voicePending; this.voicePending = false;
    if (!text && !files.length) return;
    this.sending = true; this.stopped = false;
    let prepared;
    try { prepared = await this.prepare(text, includeContext, files, voice, opts); }
    catch (e) { this.sending = false; this.post({ type: 'busy', busy: false }); this.post({ type: 'status', text: '' }); this.sendState(); throw e; }
    if (prepared) this.run(prepared);
  }

  /** Build the prompt and the command line, show the message, and take the "before" checkpoint. */
  async prepare(text, includeContext, files, voice, opts) {
    const c = cfg(), cwd = workspaceDir();
    if (c.get('autosave')) await vscode.workspace.saveAll(false);
    let prompt = text, truncated = false;
    if (!opts.noExpand) {
      const economy = c.get('economy') !== false, limit = economy ? 12000 : Infinity;
      const mentions = await expandMentions(text, this.ext, limit);
      const editor = !economy || (includeContext && mentions.length < limit) ? await this.contextBlock(includeContext) : '';
      const context = mentions + editor;
      truncated = context.length > limit || (economy && includeContext && mentions.length >= limit);
      prompt += context.slice(0, limit);
      if (truncated) prompt += '\n[Context truncated. Request specific lines if needed.]';
      if (economy && (text || files.length)) prompt += '\n\nBe concise. Use only necessary tools and focused checks.';
    }
    if (voice) prompt = 'The attached .wav file is my voice message. Transcribe it (show the transcript first, in one quoted line), then do what it asks.' + (prompt ? '\n\n' + prompt : '');
    else if (!prompt) prompt = 'See the attached file(s).';
    const plan = this.planFirst && !opts.noExpand;
    if (plan) prompt = PLAN_NOTE + '\n\n' + prompt;
    const shown = (voice ? '[voice message] ' : '') + (opts.display !== undefined ? opts.display : text) + (files.length ? `\n[attached: ${files.map((f) => path.basename(f)).join(', ')}]` : '') +
      (includeContext ? '\n[+ editor context]' : '') + (plan ? '\n[plan first]' : '');

    if (!this.chat) this.chat = { id: 'local-' + Date.now(), threadId: null, title: (opts.display || text || 'Voice message').slice(0, 60), messages: [] };
    const chat = this.chat, now = new Date().toISOString(), fresh = !chat.threadId;
    await this.ext.loadModels();
    if (fresh && !chat.forkOf) { chat.model = this.ext.describeModel(); chat.sel = { ...this.store.selection }; }
    const sw = fresh ? null : this.pendingSwitch(); // the model was changed mid-chat
    const user = { role: 'user', text: shown + (truncated ? '\n[Context limited to 12,000 characters. Use line ranges or /economy off.]' : ''), at: now };
    const answer = { role: 'assistant', text: '', steps: [], at: now, model: (sw || chat.model || {}).label || '' };
    if (plan) answer.plan = true;
    chat.messages.push(user, answer);
    this.load(chat);
    this.post({ type: 'busy', busy: true });

    const args = ['computer', 'exec', '--json', '--usage', '--on-interaction', c.get('onInteraction') || 'deny'];
    if (c.get('stepOutput') !== false) args.push('--verbose=2');
    if (cwd && (fresh || sw) && c.get('device') !== 'cloud') args.push('-C', cwd); // a resumed session keeps its folder
    if (sw) {
      // A session can't change model, so the chat carries on in a copy of it that runs on the new one.
      args.push('--fork', chat.threadId, ...this.ext.modelArgs(chat.pendingModel, true));
      this.switching = { from: chat.threadId, model: sw, sel: { ...chat.pendingModel }, done: false };
    } else if (!fresh) args.push('--resume', chat.threadId);
    else {
      if (chat.forkOf) { args.push('--fork', chat.forkOf); delete chat.forkOf; }
      args.push(...this.ext.modelArgs());
      if (c.get('device') && !args.includes('--fork')) args.push('--device', c.get('device'));
      if (this.nextSkill) { args.push('--skill', this.nextSkill); this.nextSkill = ''; }
      if (this.store.incognito) args.push('--incognito');
      if (this.worktree && !args.includes('--fork') && c.get('device') !== 'cloud') { args.push('--worktree'); this.worktree = false; }
    }
    for (const f of files) args.push('--attach', f);
    args.push('-');

    // Checkpoint: remember what the project looks like before Perplexity touches it.
    const cps = c.get('checkpoints') !== false ? this.ext.checkpoints : null;
    let before = null;
    if (cps) {
      this.post({ type: 'status', text: 'Saving a checkpoint…' });
      before = await cps.snapshot('before: ' + this.title());
      if (before) user.cp = before; else if (!this.ext.warnedCheckpoints) { this.ext.warnedCheckpoints = true; this.post({ type: 'info', text: 'Checkpoints are unavailable here' + (cps.broken ? ' (' + cps.broken + ')' : '') + ', so changes can be reviewed with Git only.' }); }
    }
    if (this.stopped) { // stopped while preparing
      answer.text = '(Stopped before it started.)'; this.sending = false; this.switching = null;
      this.post({ type: 'busy', busy: false }); this.post({ type: 'status', text: '' }); this.load(chat); this.flushQueue(false);
      return null;
    }
    return { args, prompt, answer, user, before, cps, cwd, secret: !!opts.secret };
  }

  run({ args, prompt, answer, before, cps, cwd }) {
    log.appendLine('$ perplexity ' + args.join(' '));
    this.post({ type: 'status', text: 'Thinking…' });
    const proc = cp.spawn(cliPath(), args, { cwd, env: cliEnv() });
    this.proc = proc; this.ext.updateContext(); this.sendState();
    proc.stdin.on('error', () => {}); proc.stdin.end(prompt);
    let buf = '', stderr = '', exited = false; this.lastError = ''; this.lastErrorCode = '';
    const items = new Map();
    const push = () => { answer.text = [...items.values()].join('\n\n'); this.post({ type: 'stream', msg: answer }); };
    proc.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        try { this.handleEvent(ev, items, answer, push); } catch (e) { log.appendLine('event: ' + (e.stack || e)); }
      }
    });
    proc.stderr.on('data', (d) => { stderr += d; log.append(String(d)); });
    const finish = async (code, startError) => {
      if (exited) return; exited = true;
      this.proc = null; this.ext.updateContext();
      const chat = this.chat, asks = (answer.asks || []).filter((a) => a.state === 'open');
      if (startError) this.post({ type: 'error', text: 'Could not start the perplexity CLI: ' + startError.message + '. Check the perplexity.cliPath setting.' });
      const errText = (this.lastError || '') + '\n' + stderr;
      const outOfCredits = code !== 0 && !this.stopped && /(?:out of|no|insufficient|exhausted)\s+(?:computer\s+)?credits|credit balance/i.test(errText);
      if (outOfCredits) {
        await vscode.env.clipboard.writeText(prompt);
        const webUrl = prompt.length <= 1800
          ? `https://www.perplexity.ai/search?q=${encodeURIComponent(prompt)}`
          : 'https://www.perplexity.ai/';
        const autoOpen = cfg().get('openWebOnNoCredits') !== false;
        if (autoOpen) await vscode.env.openExternal(vscode.Uri.parse(webUrl));
        answer.text = (answer.text ? answer.text + '\n\n' : '') +
          'Out of Computer credits. Your prompt was copied to the clipboard' +
          (autoOpen ? ' and opened in Perplexity Web so you can continue there.' : '. Open Perplexity Web to continue there.');
        vscode.window.showWarningMessage('Out of Computer credits. Prompt copied for Perplexity Web.', 'Open in Web', 'Copy Prompt').then((b) => {
          if (b === 'Open in Web') vscode.env.openExternal(vscode.Uri.parse(webUrl));
          else if (b === 'Copy Prompt') vscode.env.clipboard.writeText(prompt);
        });
      } else if (!answer.text && code !== 0 && !asks.length) answer.text = '(No answer. ' + (this.lastError || stderr.trim().split('\n').pop() || (startError ? startError.message : 'exit code ' + code)) + ')';
      try {
        if (before && cps) {
          this.post({ type: 'status', text: 'Checking what changed…' });
          const after = await cps.snapshot('after: ' + this.title());
          const changed = after ? await cps.changed(before, after) : [];
          if (changed.length) { answer.files = changed.slice(0, 300); answer.cp = { before, after }; if (this.ext.review) await this.ext.review.add(before, changed); }
        }
        const sw = this.switching;
        if (sw && sw.done) await this.finishSwitch(sw, chat);
      } catch (e) { log.appendLine('after turn: ' + (e.stack || e)); }
      this.switching = null; this.sending = false;
      this.post({ type: 'busy', busy: false });
      await this.store.save(chat); if (this.chat === chat) this.load(chat); this.ext.sessions.refresh();
      if (!this.disposed && !this.panel.visible) {
        const what = asks.length ? 'Perplexity needs your input' : 'Perplexity finished';
        vscode.window.showInformationMessage(`${what}: ${this.title()}`, 'Show').then((b) => b && this.reveal());
      }
      // An approval or sign-in is waiting on perplexity.ai: follow it from here.
      if (asks.some((a) => a.kind !== 'questions') && this.chat === chat) this.watchPending();
      this.flushQueue(code === 0 && !this.stopped);
    };
    proc.on('error', (e) => finish(-1, e));
    proc.on('close', (code) => finish(code));
  }

  /** After a turn: send the next queued message, or hand the queue back if the turn did not end well. */
  flushQueue(ok) {
    if (!this.queue.length) return this.sendState();
    if (ok && !this.disposed) {
      const next = this.queue.shift(); this.sendState();
      return this.send(next.text, next.includeContext, next).catch((e) => { log.appendLine('queue: ' + (e.stack || e)); this.post({ type: 'error', text: String(e.message || e) }); });
    }
    const back = this.queue.splice(0).filter((q) => !q.secret);
    this.attachments.push(...back.flatMap((q) => q.files || []));
    this.sendState();
    if (back.length) { this.post({ type: 'insertText', text: back.map((q) => q.text).filter(Boolean).join('\n\n') }); this.post({ type: 'status', text: 'Queued messages were put back in the box.' }); }
  }

  /** The chat moved to a copy of its session on another model: tidy up the old one. */
  async finishSwitch(sw, chat) {
    await this.store.remove(sw.from); // the chat is saved again under its new session id
    try { await runCli(['computer', 'session', 'rename', '--title', chat.title, chat.threadId], workspaceDir()); } catch (e) { log.appendLine('rename after model switch: ' + e.message); }
    if (cfg().get('archiveSessionAfterModelSwitch') !== false) {
      try { await runCli(['computer', 'session', 'archive', sw.from], workspaceDir()); } catch (e) { log.appendLine('archive after model switch: ' + e.message); }
    }
  }

  reveal() { this.panel.reveal(); }

  handleEvent(ev, items, answer, push) {
    const s = (t) => this.post({ type: 'status', text: t });
    const chat = this.chat;
    switch (ev.type) {
      case 'session.started': {
        if (!ev.thread_id) break;
        const sw = this.switching;
        if (sw && !sw.done && ev.thread_id !== sw.from) { // the copy on the new model exists now
          sw.done = true; chat.model = sw.model; chat.sel = sw.sel; delete chat.pendingModel;
          const at = Math.max(0, chat.messages.indexOf(answer) - 1);
          chat.messages.splice(at, 0, { role: 'note', text: 'Model changed to ' + sw.model.label, at: new Date().toISOString() });
          chat.id = chat.threadId = ev.thread_id; chat.url = ev.web_url;
          this.load(chat);
        } else {
          if (!chat.threadId) chat.id = ev.thread_id;
          chat.threadId = ev.thread_id; chat.url = ev.web_url; this.sendState();
        }
        if (ev.working_directory) chat.cwd = ev.working_directory;
        break;
      }
      case 'item.started': case 'item.updated': case 'item.completed': {
        const it = ev.item || {};
        const upsert = (list, row) => { const old = list.find((x) => x.id === row.id); if (old) Object.assign(old, row); else list.push(row); };
        switch (it.kind) {
          case 'answer_markdown': items.set(it.id, it.markdown || ''); push(); break;
          case 'step': if (it.title) {
            const detail = clip(detailText(it.detail || it.output), 6000), old = answer.steps.find((x) => x.id === it.id);
            upsert(answer.steps, { id: it.id, title: it.title, status: it.status, tool: it.tool_name || '', detail: detail || (old && old.detail) || '' });
            s(it.title); push();
          } break;
          case 'note': case 'update': if (it.markdown) {
            upsert(answer.steps, { id: it.id, kind: it.kind, title: it.markdown.trim().split('\n')[0].slice(0, 160), status: 'note', detail: it.markdown.includes('\n') || it.markdown.length > 160 ? clip(it.markdown, 6000) : '' });
            if (it.kind === 'update') s(it.markdown.trim().split('\n')[0].slice(0, 120)); push();
          } break;
          case 'diff': if (it.path) {
            const root = workspaceDir(), rel = root && it.path.startsWith(root + path.sep) ? path.relative(root, it.path) : it.path;
            answer.diffs = answer.diffs || [];
            if (answer.diffs.length < 40 || answer.diffs.some((x) => x.id === it.id)) upsert(answer.diffs, { id: it.id, path: rel, omitted: it.omitted || Math.max(0, (it.lines || []).length - 300),
              lines: (it.lines || []).slice(0, 300).map((l) => [l.kind === 'add' ? '+' : l.kind === 'delete' ? '-' : ' ', String(l.text || '').slice(0, 500), l.new_line || l.old_line || 0]) });
            push();
          } break;
          case 'sources': answer.sources = (it.sources || []).slice(0, 60).map((x) => ({ n: x.number, title: x.title || x.host || x.url, host: x.host || '', url: x.url })); push(); break;
          case 'artifact': { const l = it.link || {}; answer.artifacts = answer.artifacts || [];
            upsert(answer.artifacts, { id: it.id, title: it.title || it.label || (l.file_name || 'File'), label: it.label || '', url: l.url || '' }); push(); break; }
          case 'subagent': if (it.title) { upsert(answer.steps, { id: it.id, kind: 'subagent', title: 'Agent: ' + it.title, status: 'note', url: it.url || '' }); push(); } break;
          case 'notice': if (it.message) { answer.notices = answer.notices || []; upsert(answer.notices, { id: it.id, level: it.level || 'warn', text: it.message }); push(); } break;
        }
        break;
      }
      case 'turn.waited': s('Waiting on sub-agents…'); break;
      case 'interaction.requested': {
        answer.asks = answer.asks || [];
        const detail = typeof ev.detail === 'string' ? ev.detail : ev.detail ? JSON.stringify(ev.detail) : '';
        answer.asks.push({ id: ev.interaction_id || 'ask-' + Date.now(), kind: ev.kind || 'approval', title: ev.title || '', detail: clip(detail, 2000), state: 'open',
          options: (ev.options || []).map((o) => o.label || String(o)), mode: cfg().get('onInteraction') || 'deny',
          questions: (ev.questions || []).map((q) => ({ prompt: q.prompt || '', options: (q.options || []).map((o) => ({ label: o.label, description: o.description || '' })), multiple: !!q.multiple, freeText: q.free_text !== false, masked: !!q.masked })) });
        s(ev.kind === 'questions' ? 'Perplexity has a question for you.' : 'Perplexity is waiting for approval.'); push();
        break;
      }
      case 'interaction.resolved': {
        const a = (answer.asks || []).find((x) => x.id === ev.interaction_id);
        // "by: exec" means this run settled it, which it only ever does by declining.
        if (a) { a.state = ev.by === 'exec' ? 'declined' : 'settled'; push(); }
        break;
      }
      case 'turn.usage': if (ev.turn_credits != null) answer.credits = Math.round(ev.turn_credits * 100) / 100; break;
      case 'turn.completed': s(''); break;
      case 'turn.failed': this.post({ type: 'error', text: 'Turn failed: ' + ((ev.error && ev.error.message) || ev.status) }); break;
      case 'turn.cancelled': s('Stopped.'); break;
      case 'turn.awaiting_reply': answer.awaiting = true; s('Perplexity is waiting for your reply.'); break;
      case 'error':
        this.lastError = ev.error; this.lastErrorCode = ev.code || '';
        // Waiting for input is not a failure: the card in the chat explains what is needed.
        if (ev.code !== 'interaction_required') this.post({ type: 'error', text: ev.error + (ev.web_url ? ` (${ev.web_url})` : '') });
        else if (!(answer.asks || []).some((a) => a.state === 'open') && !answer.text) this.post({ type: 'info', text: 'Perplexity is waiting for your reply. Type it below.' });
        break;
    }
  }

  stop() {
    this.stopped = true;
    if (this.proc) this.proc.kill('SIGINT');
  }
}

const PLAN_NOTE = 'Plan first: do not change any file or run anything that changes state yet. Reply with a short numbered plan of what you would do, then stop and wait for my go-ahead.';
/** Two model descriptions name the same choice (ignoring the "Default" prefix). */
const sameModel = (a, b) => { const k = (x) => String((x && x.label) || '').replace(/^Default(\s·\s)?/, ''); return k(a) === k(b); };

/**
 * Turn an exported transcript into chat messages. The export is "## You" and "## Computer" sections;
 * the steps of a turn are listed as "- Ran …" bullets at the end of the "You" section before it.
 */
function parseTranscript(md) {
  const sections = []; let cur = null;
  for (const line of String(md || '').split('\n')) {
    const h = /^##\s+(You|User|Computer|Assistant|Perplexity)\s*$/i.exec(line);
    if (h) { cur = { role: /you|user/i.test(h[1]) ? 'user' : 'assistant', lines: [] }; sections.push(cur); } else if (cur) cur.lines.push(line);
  }
  if (!sections.length) return [{ role: 'assistant', text: String(md || '').trim() }];
  const out = []; let steps = [];
  const flush = () => { if (steps.length) { out.push({ role: 'assistant', text: '', steps }); steps = []; } };
  for (const sec of sections) {
    let text = sec.lines.join('\n').trim();
    if (sec.role === 'user') {
      flush();
      const ls = text.split('\n'); let i = ls.length;
      while (i > 0 && /^- \S/.test(ls[i - 1])) i--;
      if (i < ls.length && i > 0 && !ls[i - 1].trim()) { steps = ls.slice(i).map((l, n) => ({ id: 's' + n, title: l.slice(2), status: 'completed' })); text = ls.slice(0, i).join('\n').trim(); }
      out.push({ role: 'user', text });
    } else { out.push({ role: 'assistant', text, steps }); steps = []; }
  }
  flush();
  return out;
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
    const list = this.projectOnly ? all.filter((t) => t.inProject) : all;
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
    tip.appendMarkdown(`${t.status || ''} · ${t.updated_at ? new Date(t.updated_at).toLocaleString() : ''}${t.inProject ? ' · this project' : ''}`);
    item.tooltip = tip;
    item.contextValue = 'session' + (t.archived ? '.archived' : '') + (t.section === 'pinned' ? '.pinned' : '') + (t.inProject ? '.inProject' : '');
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
  /** CLI flags for a picker selection. `explicit`: always name a model (a fork otherwise keeps the old one). */
  modelArgs(selection, explicit) {
    const sel = selection || this.store.selection, a = [];
    if (sel.mode) a.push('-m', sel.mode);
    else if (sel.model) {
      let id = sel.model;
      const m = this.models && this.models.models.find((x) => x.model === sel.model);
      if (m && sel.speed) { const sp = (m.speeds || []).find((x) => x.label.toLowerCase() === sel.speed.toLowerCase()); if (sp) id = sp.model; }
      a.push('-m', id);
    } else if (cfg().get('model')) a.push('-m', cfg().get('model'));
    else if (!sel.effort && cfg().get('economy') !== false) a.push('-m', cfg().get('economyModel') || 'pplx_asi_glm');
    else if (explicit) { const d = this.models && this.models.modes.find((x) => x.default); a.push('-m', d ? d.mode : 'standard'); }
    if (sel.effort && !sel.mode) a.push('--effort', sel.effort);
    return a;
  }
  /**
   * Describe a model choice in words: preset, model name, reasoning and speed.
   * `spec` is a picker selection, or { model, effort } as reported for a session.
   */
  describeModel(spec, asSelection) {
    const picked = spec || this.store.selection;
    const M = this.models, cap = (x) => (x ? x[0].toUpperCase() + x.slice(1) : '');
    let mode = picked.mode || '', id = picked.model || '';
    const isDefault = (!spec || asSelection) && !mode && !id;
    const out = { head: '', name: '', effort: '', speed: '', tip: '' };
    if (isDefault && !picked.effort && !cfg().get('model') && cfg().get('economy') !== false) {
      const eco = cfg().get('economyModel') || 'pplx_asi_glm';
      if (M ? M.modes.some((x) => x.mode === eco) : /^(light|standard|high|ultra)$/.test(eco)) mode = eco;
      else id = eco;
    }
    if (!M) { out.head = mode ? cap(mode) : id ? '' : 'Default'; out.name = id; out.label = [out.head, out.name, picked.effort, picked.speed].filter(Boolean).join(' · ') || 'Default'; return out; }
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

  /** The Perplexity Project this folder belongs to (a GitHub checkout is filed under its repo), or null. */
  async project() {
    const dir = workspaceDir(); if (!dir) return null;
    if (this.projectCache && this.projectCache.dir === dir) return this.projectCache.name;
    let name = null;
    try { name = JSON.parse(await runCli(['computer', 'status', '--json'], dir, true)).project || null; } catch (e) { log.appendLine('project: ' + e.message); }
    if (name && typeof name === 'object') name = name.title || name.name || name.id || null;
    this.projectCache = { dir, name };
    return name;
  }
  /**
   * Sessions for the list, newest first. Each is marked `inProject` when it belongs with this folder:
   * started here, filed in this folder's Perplexity Project, kept in this folder's local history, or added by hand.
   */
  async listSessions(search, archived) {
    const args = ['computer', 'session', 'list', '--json', '--limit', '50', '--prefer-here'];
    if (search) args.push('--search', search);
    if (archived) args.push('--all');
    const dir = workspaceDir();
    const proj = await this.project();
    const [all, inProj] = await Promise.all([
      runCli(args, dir).then((o) => JSON.parse(o).tasks || []),
      proj ? runCli([...args.filter((a) => a !== '--prefer-here'), '--project', proj], dir, true).then((o) => JSON.parse(o).tasks || []).catch((e) => { log.appendLine('project sessions: ' + e.message); return []; }) : [],
    ]);
    const byId = new Map(all.map((t) => [t.id, t]));
    for (const t of inProj) { t.projectSession = true; if (byId.has(t.id)) byId.get(t.id).projectSession = true; else { byId.set(t.id, t); all.push(t); } }
    const links = this.store.links, add = new Set(links.add), hide = new Set(links.hide);
    const mine = new Set(this.store.chats.flatMap((c) => [c.id, c.threadId]));
    for (const t of all) t.inProject = !hide.has(t.id) && (add.has(t.id) || !!t.here || !!t.projectSession || mine.has(t.id));
    all.sort((a, b) => (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0));
    return all;
  }

  /** Where chat tabs open: the main editor area (like a file), or beside it. */
  chatColumn() { return cfg().get('openSessionsInActiveGroup') === false ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active; }

  openInTab(chat, column) {
    const panel = vscode.window.createWebviewPanel('perplexityPanel', 'Perplexity', column || this.chatColumn(),
      { enableScripts: true, retainContextWhenHidden: true, enableFindWidget: true, localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')] });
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

  /**
   * Review the files Perplexity changed. They are compared with the checkpoint taken before the turn,
   * so Undo puts back exactly what was there then, including your own uncommitted edits.
   */
  async reviewChanges() {
    const rv = this.review;
    if (!rv) return this.gitReview();
    const files = rv.pending();
    if (!files.length) return vscode.window.showInformationMessage('Nothing to review: Perplexity has not changed any files since the last review.');
    const pick = await vscode.window.showQuickPick([
      { label: '$(check-all) Keep all', all: 'keep' }, { label: '$(discard) Undo all', all: 'undo' },
      ...files.map((f) => ({ label: f, description: rv.state[f] && !rv.state[f].blob ? 'new file' : '', f })),
    ], { placeHolder: 'Files Perplexity changed. Pick one to see its changes.' });
    if (!pick) return;
    if (pick.all === 'keep') { await rv.keepAll(); return vscode.window.setStatusBarMessage('Kept all changes', 3000); }
    if (pick.all === 'undo') return this.undoFiles(files);
    await rv.openDiff(pick.f);
    const act = await vscode.window.showInformationMessage(`Review ${pick.f}`, 'Keep', 'Undo', 'Next file');
    if (act === 'Keep') await rv.keepFile(pick.f);
    if (act === 'Undo') await rv.undoFile(pick.f);
    if (act && rv.pending().length) return this.reviewChanges();
  }
  /** Undo Perplexity's changes to some files (all files under review by default), after asking. */
  async undoFiles(files) {
    const rv = this.review; if (!rv) return;
    files = files || rv.pending(); if (!files.length) return vscode.window.showInformationMessage('Nothing to undo.');
    const names = files.slice(0, 8).join('\n') + (files.length > 8 ? `\n… and ${files.length - 8} more` : '');
    const ok = await vscode.window.showWarningMessage(`Undo Perplexity's changes to ${files.length} file${files.length === 1 ? '' : 's'}?`,
      { modal: true, detail: names + '\n\nEach file goes back to how it was before the turn. Files Perplexity created are moved to the bin.' }, 'Undo changes');
    if (ok !== 'Undo changes') return;
    for (const f of files) await rv.undoFile(f);
    vscode.window.setStatusBarMessage(`Undid changes to ${files.length} file${files.length === 1 ? '' : 's'}`, 3000);
  }
  /** Without checkpoints (no git program, or turned off), fall back to Git status. Undo reverts to the last commit. */
  async gitReview() {
    const cwd = workspaceDir(); if (!cwd) throw new Error('Open a folder first.');
    const out = await git(['status', '--porcelain'], cwd);
    const files = out.split('\n').filter(Boolean).map((l) => ({ code: l.slice(0, 2).trim(), file: l.slice(3).replace(/^"|"$/g, '').split(' -> ').pop() }));
    if (!files.length) return vscode.window.showInformationMessage('No uncommitted changes in this workspace.');
    const pick = await vscode.window.showQuickPick(files.map((f) => ({ label: f.file, description: f.code, f })), { placeHolder: 'Checkpoints are off, so this lists every uncommitted change. Pick one to see its diff.' });
    if (!pick) return;
    const uri = vscode.Uri.file(path.join(cwd, pick.f.file));
    if (pick.f.code === '??') await vscode.window.showTextDocument(uri); else await vscode.commands.executeCommand('git.openChange', uri);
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

  // checkpoints and change review need a folder and a place to keep snapshots
  const root = workspaceDir();
  if (root && context.storageUri) {
    ext.checkpoints = new Checkpoints(path.join(context.storageUri.fsPath, 'checkpoints'), root, (t) => log.appendLine(t));
    ext.review = new Review(context, ext.checkpoints, root, (t) => log.appendLine(t));
    context.subscriptions.push(...ext.review.register());
    ext.review.restoreContext();
    const days = cfg().get('checkpointRetentionDays');
    if (days > 0) setTimeout(() => { if (!ext.review.pending().length) ext.checkpoints.prune(days).then((n) => n && log.appendLine(`Removed ${n} old checkpoint(s).`)).catch(() => {}); }, 30000);
  }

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
  const reviewRel = (arg) => { const rv = ext.review; if (!rv) throw new Error('Checkpoints are off, so there is nothing to review here.');
    if (typeof arg === 'string') return arg; const uri = (arg && (arg.resourceUri || arg.fsPath && arg)) || (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri);
    const rel = rv.rel(uri); if (!rel || !rv.has(rel)) throw new Error('This file has no changes from Perplexity to review.'); return rel; };
  reg('perplexity.acceptProposedDiff', (a) => ext.review.keepFile(reviewRel(a)));
  reg('perplexity.rejectProposedDiff', (a) => ext.review.undoFile(reviewRel(a)));
  reg('perplexity.review.keepFile', (a) => ext.review.keepFile(reviewRel(a)));
  reg('perplexity.review.undoFile', (a) => ext.review.undoFile(reviewRel(a)));
  reg('perplexity.review.keepHunk', (rel, h) => ext.review.keepHunk(rel, h));
  reg('perplexity.review.undoHunk', (rel, h) => ext.review.undoHunk(rel, h));
  reg('perplexity.review.showDiff', (a) => ext.review.openDiff(reviewRel(a)));
  reg('perplexity.review.keepAll', () => ext.review && ext.review.keepAll());
  reg('perplexity.review.undoAll', () => ext.undoFiles());
  reg('perplexity.rewind', async () => { const h = ext.active(); if (!h) throw new Error('Open a chat first.'); await h.rewind(null); });
  reg('perplexity.clearCheckpoints', async () => {
    if (!ext.checkpoints) return;
    const ok = await vscode.window.showWarningMessage('Delete every checkpoint for this folder?', { modal: true, detail: 'Rewind and Undo stop working for earlier messages. Your files are not changed.' }, 'Delete checkpoints');
    if (ok !== 'Delete checkpoints') return;
    await ext.review.keepAll(); await ext.checkpoints.clear(); vscode.window.setStatusBarMessage('Checkpoints deleted', 3000);
  });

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
    await sessionCli(['rename', '--title', t, id], 'Renamed');
    const local = ext.store.get(id); if (local) { local.title = t; await ext.store.save(local); }
    const open = ext.hosts().find((h) => h.chat && h.chat.threadId === id); if (open) { open.chat.title = t; open.load(open.chat); }
  });
  reg('perplexity.sessionList.addToProject', async (item) => { const id = sessionId(item); if (!id) return; await ext.store.link(id, true); ext.sessions.refresh(); vscode.window.setStatusBarMessage('Added to this project', 3000); });
  reg('perplexity.sessionList.removeFromProject', async (item) => { const id = sessionId(item); if (!id) return; await ext.store.link(id, false); ext.sessions.refresh(); vscode.window.setStatusBarMessage('Removed from this project', 3000); });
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
