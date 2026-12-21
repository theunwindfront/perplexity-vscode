// Change review: after a turn, every file Perplexity changed is compared with a checkpoint taken
// just before that turn. Each change can be kept or undone, per file or per block, right in the editor.
// Undo restores the pre-turn content of that block or file, so edits you made before the turn stay.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { splitLines, diffLines, keepHunk, spliceEdit } = require('./linediff');

const SCHEME = 'perplexity-before';
const KEY = 'perplexity.review';
const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

class Review {
  /** @param {import('./checkpoints').Checkpoints} cps */
  constructor(context, cps, root, log = () => {}) {
    this.context = context; this.cps = cps; this.root = root; this.log = log;
    this.cache = new Map(); // blob id -> text
    this.changeEmitter = new vscode.EventEmitter(); this.onChange = this.changeEmitter.event;
    this.lensEmitter = new vscode.EventEmitter(); this.onDidChangeCodeLenses = this.lensEmitter.event;
    this.docEmitter = new vscode.EventEmitter(); this.onDidChange = this.docEmitter.event; // content provider
    this.added = vscode.window.createTextEditorDecorationType({ isWholeLine: true, backgroundColor: new vscode.ThemeColor('diffEditor.insertedLineBackground'),
      overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.addedForeground'), overviewRulerLane: vscode.OverviewRulerLane.Left });
    this.removed = vscode.window.createTextEditorDecorationType({ isWholeLine: true, borderStyle: 'solid', borderWidth: '2px 0 0 0', borderColor: new vscode.ThemeColor('editorGutter.deletedBackground'),
      overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.deletedForeground'), overviewRulerLane: vscode.OverviewRulerLane.Left });
    this.timer = null;
  }

  // ---------- state: { [relative path]: { blob: id of the baseline content, or null if the file is new } }
  get state() { return this.context.workspaceState.get(KEY, {}); }
  pending() { return Object.keys(this.state); }
  has(rel) { return Object.prototype.hasOwnProperty.call(this.state, rel); }
  async save(next) {
    await this.context.workspaceState.update(KEY, next);
    vscode.commands.executeCommand('setContext', 'perplexity.reviewFiles', Object.keys(next).map((r) => this.abs(r)));
    vscode.commands.executeCommand('setContext', 'perplexity.hasReview', Object.keys(next).length > 0);
    this.lensEmitter.fire(); this.changeEmitter.fire(); this.decorateAll();
  }
  async forget(rels) { const next = { ...this.state }; let hit = false; for (const r of rels) if (r in next) { delete next[r]; hit = true; } if (hit) await this.save(next); }
  abs(rel) { return path.join(this.root, rel); }
  rel(uri) { if (!uri || uri.scheme !== 'file') return null; const r = path.relative(this.root, uri.fsPath); return !r || r.startsWith('..') || path.isAbsolute(r) ? null : r.split(path.sep).join('/'); }
  restoreContext() { return this.save(this.state); }

  /** Put the files a turn changed up for review. `before` is the checkpoint taken ahead of the turn. */
  async add(before, files) {
    const next = { ...this.state };
    for (const f of files) {
      // A file already under review keeps its older baseline, so changes from several turns add up.
      if (!(f.path in next)) next[f.path] = { blob: f.status === 'A' ? null : await this.cps.blobId(before, f.path) };
    }
    await this.save(next);
    await this.settle(files.map((f) => f.path));
  }

  /** Baseline text of a file: '' for a new file, null if it is binary or unreadable. */
  async baseline(rel) {
    const e = this.state[rel]; if (!e) return null;
    if (!e.blob) return '';
    if (this.cache.has(e.blob)) return this.cache.get(e.blob);
    try { const buf = await this.cps.blob(e.blob); const text = isBinary(buf) ? null : buf.toString('utf8'); this.cache.set(e.blob, text); return text; }
    catch (err) { this.log('review baseline: ' + err.message); return null; }
  }
  /** Current text: the open document if there is one, else the file on disk. undefined if missing, null if binary. */
  current(rel) {
    const abs = this.abs(rel), doc = vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && d.uri.fsPath === abs);
    if (doc) return doc.getText();
    try { const buf = fs.readFileSync(abs); return isBinary(buf) ? null : buf.toString('utf8'); } catch { return undefined; }
  }
  async hunks(rel, text) {
    const base = await this.baseline(rel); if (text === undefined) text = this.current(rel);
    if (base === null || text === null || text === undefined) return null;
    const a = splitLines(base), b = splitLines(text);
    return { a, b, hunks: diffLines(a, b) };
  }
  /** Drop files from review once nothing differs from their baseline any more. */
  async settle(rels) {
    const done = [];
    for (const rel of rels) {
      const e = this.state[rel]; if (!e) continue;
      const cur = this.current(rel);
      if (cur === undefined) { if (!e.blob) done.push(rel); continue; } // new file that is gone again
      const d = await this.hunks(rel, cur);
      if (d && !d.hunks.length && e.blob) done.push(rel);
    }
    if (done.length) await this.forget(done);
  }

  // ---------- actions
  async keepFile(rel) { await this.forget([rel]); }
  async keepAll() { await this.save({}); }
  async undoFile(rel) {
    const e = this.state[rel]; if (!e) return;
    const abs = this.abs(rel), uri = vscode.Uri.file(abs);
    if (!e.blob) { // Perplexity created it: remove it (to the bin where the system has one)
      if (fs.existsSync(abs)) await vscode.workspace.fs.delete(uri, { useTrash: true }).then(undefined, () => vscode.workspace.fs.delete(uri, { useTrash: false }));
    } else {
      const buf = await this.cps.blob(e.blob);
      const doc = vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && d.uri.fsPath === abs);
      if (doc && !isBinary(buf)) { // go through the editor so Ctrl+Z can bring the change back
        const edit = new vscode.WorkspaceEdit();
        edit.replace(uri, new vscode.Range(0, 0, doc.lineCount, 0), buf.toString('utf8'));
        await vscode.workspace.applyEdit(edit); await doc.save();
      } else { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf); }
    }
    await this.forget([rel]);
  }
  async undoAll() { for (const rel of this.pending()) await this.undoFile(rel).catch((e) => { this.log('undo ' + rel + ': ' + e.message); throw e; }); }

  async findHunk(rel, want) {
    const d = await this.hunks(rel); if (!d) return null;
    const h = d.hunks.find((x) => x.aStart === want.aStart && x.aEnd === want.aEnd && x.bStart === want.bStart && x.bEnd === want.bEnd);
    return h ? { ...d, h } : null;
  }
  /** Keep one block: it becomes part of the baseline. */
  async keepHunk(rel, want) {
    const f = await this.findHunk(rel, want); if (!f) return vscode.window.setStatusBarMessage('The file changed. Try again.', 3000);
    const merged = keepHunk(f.a, f.b, f.h);
    if (!diffLines(merged, f.b).length) return this.keepFile(rel);
    const eol = /\r\n/.test((await this.baseline(rel)) || this.current(rel) || '') ? '\r\n' : '\n'; // keep the file's line endings
    const text = merged.join(eol), blob = await this.cps.write(text);
    this.cache.set(blob, text);
    await this.save({ ...this.state, [rel]: { blob } });
  }
  /** Undo one block: put the baseline lines back in the editor. */
  async undoHunk(rel, want) {
    const f = await this.findHunk(rel, want); if (!f) return vscode.window.setStatusBarMessage('The file changed. Try again.', 3000);
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(this.abs(rel)));
    const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    const e = spliceEdit(doc.lineCount, f.h.bStart, f.h.bEnd, f.a.slice(f.h.aStart, f.h.aEnd), eol);
    const end = (line, ch) => (ch < 0 ? doc.lineAt(line).range.end : new vscode.Position(line, ch));
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(end(e.startLine, e.startChar), end(e.endLine, e.endChar)), e.text);
    await vscode.workspace.applyEdit(edit); await doc.save();
    await this.settle([rel]); this.refresh();
  }

  /** Open a side-by-side diff: before the turn on the left, the file now on the right. */
  async openDiff(rel) {
    const e = this.state[rel], abs = this.abs(rel);
    const left = vscode.Uri.from({ scheme: SCHEME, path: '/' + rel, query: (e && e.blob) || '' });
    if (!fs.existsSync(abs)) return vscode.window.showTextDocument(left, { preview: true });
    return vscode.commands.executeCommand('vscode.diff', left, vscode.Uri.file(abs), `${path.basename(rel)} (before ↔ now)`, { preview: true });
  }
  /** Diff of a file between two checkpoints, for messages that are no longer under review. */
  async openSnapshotDiff(rel, before, after) {
    const [a, b] = await Promise.all([this.cps.blobId(before, rel), this.cps.blobId(after, rel)]);
    const u = (blob, tag) => vscode.Uri.from({ scheme: SCHEME, path: '/' + rel, query: blob || '', fragment: tag });
    return vscode.commands.executeCommand('vscode.diff', u(a, 'before'), u(b, 'after'), `${path.basename(rel)} (before ↔ after the turn)`, { preview: true });
  }
  async provideTextDocumentContent(uri) {
    if (!uri.query) return '';
    try { const buf = await this.cps.blob(uri.query); return isBinary(buf) ? '(binary file)' : buf.toString('utf8'); } catch { return '(this checkpoint is no longer available)'; }
  }

  // ---------- editor integration
  async provideCodeLenses(doc) {
    const rel = this.rel(doc.uri); if (!rel || !this.has(rel)) return [];
    const d = await this.hunks(rel, doc.getText()); if (!d || !d.hunks.length) return [];
    const last = doc.lineCount - 1, lens = (line, title, command, args, tooltip) => new vscode.CodeLens(new vscode.Range(line, 0, line, 0), { title, command, arguments: args, tooltip });
    const out = [
      lens(0, `Perplexity: ${d.hunks.length} change${d.hunks.length === 1 ? '' : 's'}`, 'perplexity.review.showDiff', [rel], 'Compare with the file before the turn'),
      lens(0, '$(check-all) Keep all', 'perplexity.review.keepFile', [rel], 'Keep every change in this file'),
      lens(0, '$(discard) Undo all', 'perplexity.review.undoFile', [rel], 'Put this file back the way it was before the turn'),
    ];
    for (const h of d.hunks) {
      const line = Math.min(h.bStart, last), size = [h.bEnd > h.bStart && `+${h.bEnd - h.bStart}`, h.aEnd > h.aStart && `−${h.aEnd - h.aStart}`].filter(Boolean).join(' ');
      out.push(lens(line, '$(check) Keep', 'perplexity.review.keepHunk', [rel, h], 'Keep this change'),
        lens(line, '$(discard) Undo', 'perplexity.review.undoHunk', [rel, h], 'Undo this change'),
        lens(line, size, 'perplexity.review.showDiff', [rel], 'Lines added and removed'));
    }
    return out;
  }
  async decorate(editor) {
    const rel = editor && this.rel(editor.document.uri);
    const d = rel && this.has(rel) ? await this.hunks(rel, editor.document.getText()) : null;
    if (!d) { editor && editor.setDecorations(this.added, []); editor && editor.setDecorations(this.removed, []); return; }
    const last = editor.document.lineCount - 1, add = [], del = [];
    for (const h of d.hunks) {
      if (h.bEnd > h.bStart) add.push(new vscode.Range(h.bStart, 0, Math.min(h.bEnd - 1, last), 0));
      if (h.aEnd > h.aStart) {
        const gone = d.a.slice(h.aStart, h.aEnd).join('\n'), hover = new vscode.MarkdownString(); hover.appendMarkdown('Before the turn:\n'); hover.appendCodeblock(gone.slice(0, 4000), editor.document.languageId);
        const line = Math.min(h.bStart, last); del.push({ range: new vscode.Range(line, 0, line, 0), hoverMessage: hover });
      }
    }
    editor.setDecorations(this.added, add); editor.setDecorations(this.removed, del);
  }
  decorateAll() { for (const ed of vscode.window.visibleTextEditors) this.decorate(ed).catch(() => {}); }
  /** Re-draw after edits (debounced), and drop files that no longer differ. */
  refresh(doc) {
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      const rel = doc && this.rel(doc.uri);
      if (rel && this.has(rel)) await this.settle([rel]).catch(() => {});
      this.lensEmitter.fire(); this.decorateAll();
    }, 250);
  }

  register() {
    return [
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, this),
      vscode.languages.registerCodeLensProvider({ scheme: 'file' }, this),
      vscode.workspace.onDidChangeTextDocument((e) => { const rel = this.rel(e.document.uri); if (rel && this.has(rel)) this.refresh(e.document); }),
      vscode.window.onDidChangeVisibleTextEditors(() => this.decorateAll()),
      this.added, this.removed, this.changeEmitter, this.lensEmitter, this.docEmitter,
    ];
  }
}

module.exports = { Review, SCHEME };
