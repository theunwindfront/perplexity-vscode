// File checkpoints: snapshots of the project folder taken before and after each turn.
// They live in a separate Git object store inside the extension's storage folder, so the
// project's own repository, index, branches and hooks are never touched. Only the `git`
// program is needed; the project itself does not have to be a Git repository.
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

class Checkpoints {
  /** @param {string} dir storage folder for the snapshot store  @param {string} workTree project folder */
  constructor(dir, workTree, log = () => {}) {
    this.dir = dir; this.workTree = workTree; this.log = log; this.ready = null; this.broken = null; this.chain = Promise.resolve();
  }

  env() {
    return { ...process.env, GIT_DIR: this.dir, GIT_WORK_TREE: this.workTree, GIT_INDEX_FILE: path.join(this.dir, 'index'),
      GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
      GIT_AUTHOR_NAME: 'Perplexity Chat', GIT_AUTHOR_EMAIL: 'checkpoints@localhost', GIT_COMMITTER_NAME: 'Perplexity Chat', GIT_COMMITTER_EMAIL: 'checkpoints@localhost' };
  }

  /** Run git against the snapshot store. Resolves with stdout (a Buffer when opts.buffer is set). */
  git(args, opts = {}) {
    return new Promise((resolve, reject) => {
      const child = cp.execFile('git', args, { cwd: this.workTree, env: this.env(), maxBuffer: 256 * 1024 * 1024, timeout: opts.timeout || 60000, encoding: opts.buffer ? 'buffer' : 'utf8' },
        (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim() || 'git failed')) : resolve(stdout)));
      if (opts.input !== undefined) child.stdin.end(opts.input);
    });
  }

  /** Create the store on first use. Resolves to false (and remembers why) if snapshots can't work here. */
  init() {
    if (!this.ready) this.ready = (async () => {
      try {
        if (!fs.existsSync(path.join(this.dir, 'HEAD'))) {
          fs.mkdirSync(this.dir, { recursive: true });
          await this.git(['init', '--quiet']);
          // Store bytes exactly as they are on disk, never run hooks, never sign, never prompt.
          for (const [k, v] of [['core.autocrlf', 'false'], ['core.safecrlf', 'false'], ['core.hooksPath', os.devNull], ['commit.gpgsign', 'false'],
            ['gc.auto', '0'], ['core.fsmonitor', 'false'], ['core.untrackedCache', 'true'], ['advice.addEmbeddedRepo', 'false']]) await this.git(['config', k, v]);
        }
        // Heavy folders that are rebuilt, not edited: skip them even when the project has no .gitignore.
        const ex = path.join(this.dir, 'info', 'exclude');
        if (!fs.existsSync(ex)) { fs.mkdirSync(path.dirname(ex), { recursive: true }); fs.writeFileSync(ex, ['.git/', 'node_modules/', '.venv/', 'venv/', '__pycache__/', '.next/', '.nuxt/', '.cache/', '.gradle/', 'target/', '*.vsix', ''].join('\n')); }
        return true;
      } catch (e) { this.broken = e.message; this.log('checkpoints unavailable: ' + e.message); return false; }
    })();
    return this.ready;
  }

  /** Serialise operations: two snapshots must not write the index at the same time. */
  queue(fn) { const run = this.chain.then(fn, fn); this.chain = run.catch(() => {}); return run; }

  /**
   * Record the current state of the project folder. Honours the project's .gitignore.
   * Returns a snapshot id, or null if snapshots are unavailable.
   */
  snapshot(label = 'checkpoint') {
    return this.queue(async () => {
      if (!(await this.init())) return null;
      try {
        await this.git(['add', '-A', '--ignore-errors', '.'], { timeout: 120000 }).catch((e) => this.log('checkpoint add: ' + e.message));
        const tree = (await this.git(['write-tree'])).trim();
        const id = (await this.git(['commit-tree', tree, '-m', label])).trim();
        await this.git(['update-ref', `refs/checkpoints/${Math.floor(Date.now() / 1000)}-${id.slice(0, 12)}`, id]);
        return id;
      } catch (e) { this.log('checkpoint failed: ' + e.message); return null; }
    });
  }

  async has(id) { if (!id || !(await this.init())) return false; try { await this.git(['cat-file', '-e', id + '^{commit}']); return true; } catch { return false; } }

  /** Files that differ between two snapshots: [{ path, status: 'A'|'M'|'D', added, removed, binary }] */
  async changed(a, b) {
    if (!a || !b || a === b) return [];
    const z = (s) => s.split('\0').filter((x) => x !== '');
    const names = z(await this.git(['diff', '--name-status', '--no-renames', '-z', a, b]));
    const stat = new Map();
    for (const row of z(await this.git(['diff', '--numstat', '--no-renames', '-z', a, b]))) {
      const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(row); if (m) stat.set(m[3], { added: m[1] === '-' ? 0 : +m[1], removed: m[2] === '-' ? 0 : +m[2], binary: m[1] === '-' });
    }
    const out = [];
    for (let i = 0; i + 1 < names.length; i += 2) out.push({ path: names[i + 1], status: names[i][0] === 'A' ? 'A' : names[i][0] === 'D' ? 'D' : 'M', ...(stat.get(names[i + 1]) || { added: 0, removed: 0, binary: false }) });
    return out;
  }

  /** Content of a file in a snapshot as a Buffer, or null if the file did not exist then. */
  async read(id, file) { try { return await this.git(['cat-file', 'blob', `${id}:${file}`], { buffer: true }); } catch { return null; } }
  /** Content of a stored blob as a Buffer. */
  blob(sha) { return this.git(['cat-file', 'blob', sha], { buffer: true }); }
  /** Blob id of a file in a snapshot, or null. */
  async blobId(id, file) { try { return (await this.git(['rev-parse', '--verify', '--quiet', `${id}:${file}`])).trim() || null; } catch { return null; } }
  /** Store content and return its blob id. */
  async write(content) { return (await this.git(['hash-object', '-w', '--stdin'], { input: content })).trim(); }

  /** Put files back the way they were in a snapshot (files that did not exist then are deleted). */
  restore(id, files) {
    return this.queue(async () => {
      for (const f of files) {
        const abs = path.join(this.workTree, f);
        if (await this.blobId(id, f)) await this.git(['checkout', id, '--', ':(literal)' + f]);
        else { fs.rmSync(abs, { force: true }); this.pruneEmptyDirs(path.dirname(abs)); }
      }
    });
  }
  pruneEmptyDirs(dir) {
    while (dir.startsWith(this.workTree + path.sep) && dir !== this.workTree) { try { fs.rmdirSync(dir); } catch { return; } dir = path.dirname(dir); }
  }

  /**
   * Rewind the project folder to a snapshot. Takes a snapshot of the present first, so the
   * rewind itself can be undone. Returns { undo, files }.
   */
  async rewind(id) {
    if (!(await this.has(id))) throw new Error('That checkpoint is no longer available.');
    const undo = await this.snapshot('before rewind');
    if (!undo) throw new Error('Could not save the current state, so nothing was changed.');
    const files = await this.changed(id, undo);
    await this.restore(id, files.map((f) => f.path));
    return { undo, files };
  }

  /** Drop snapshots older than `days`. This also discards loose review baselines, so call it only when no review is open. */
  async prune(days) {
    if (!(await this.init())) return 0;
    const cutoff = Math.floor(Date.now() / 1000) - days * 86400; let n = 0;
    const refs = (await this.git(['for-each-ref', '--format=%(refname)', 'refs/checkpoints/'])).split('\n').filter(Boolean);
    for (const r of refs) { const t = +(/checkpoints\/(\d+)-/.exec(r) || [])[1]; if (t && t < cutoff) { await this.git(['update-ref', '-d', r]); n++; } }
    if (n) await this.git(['gc', '--quiet', '--prune=now'], { timeout: 300000 }).catch((e) => this.log('checkpoint gc: ' + e.message));
    return n;
  }

  /** Delete every snapshot. */
  clear() { return this.queue(async () => { fs.rmSync(this.dir, { recursive: true, force: true }); this.ready = null; }); }
}

module.exports = { Checkpoints };
