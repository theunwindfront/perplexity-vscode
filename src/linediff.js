// Line diff used by change review. No dependencies.
// A hunk is { aStart, aEnd, bStart, bEnd }: lines [aStart, aEnd) of the old text were replaced by
// lines [bStart, bEnd) of the new text. Ranges are half-open and zero-based.

const MAX_EDITS = 3000; // past this, fall back to one big hunk instead of spending time and memory

function splitLines(text) { return String(text).split(/\r?\n/); }

/** Myers diff over two arrays of lines. Returns hunks in order. */
function diffLines(a, b) {
  let start = 0;
  const minLen = Math.min(a.length, b.length);
  while (start < minLen && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  if (start === endA && start === endB) return [];
  const n = endA - start, m = endB - start;
  if (n === 0 || m === 0) return [{ aStart: start, aEnd: endA, bStart: start, bEnd: endB }];

  const max = Math.min(n + m, MAX_EDITS), offset = max;
  let v = new Int32Array(2 * max + 2);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[start + x] === b[start + y]) { x++; y++; }
      v[offset + k] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
  }
  if (found < 0) return [{ aStart: start, aEnd: endA, bStart: start, bEnd: endB }];

  // Walk back through the trace, collecting single-line edits.
  const edits = []; // { a, b, del } positions relative to the trimmed middle
  let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const pv = trace[d], k = x - y;
    const prevK = (k === -d || (k !== d && pv[offset + k - 1] < pv[offset + k + 1])) ? k + 1 : k - 1;
    const prevX = pv[offset + prevK], prevY = prevX - prevK;
    while (x > prevX && y > prevY) { x--; y--; }
    if (x === prevX) { y--; edits.push({ a: x, b: y, del: false }); } else { x--; edits.push({ a: x, b: y, del: true }); }
  }
  edits.reverse();

  const hunks = [];
  for (const e of edits) {
    const last = hunks[hunks.length - 1];
    const aPos = start + e.a, bPos = start + e.b;
    if (last && last.aEnd === aPos && last.bEnd === bPos) { if (e.del) last.aEnd++; else last.bEnd++; }
    else hunks.push(e.del ? { aStart: aPos, aEnd: aPos + 1, bStart: bPos, bEnd: bPos } : { aStart: aPos, aEnd: aPos, bStart: bPos, bEnd: bPos + 1 });
  }
  return hunks;
}

/** Accept a hunk: the old text takes the new lines. Returns the updated old lines. */
function keepHunk(a, b, h) { const out = a.slice(); out.splice(h.aStart, h.aEnd - h.aStart, ...b.slice(h.bStart, h.bEnd)); return out; }

/**
 * Describe the edit that puts `lines` in place of lines [from, to) of a document with `lineCount`
 * lines, so that the result equals splitting, splicing and joining with `eol`.
 * Returns { startLine, startChar, endLine, endChar, text }; endChar -1 means end of that line.
 */
function spliceEdit(lineCount, from, to, lines, eol) {
  const atEnd = to >= lineCount;
  if (!atEnd) return { startLine: from, startChar: 0, endLine: to, endChar: 0, text: lines.map((l) => l + eol).join('') };
  if (from === 0) return { startLine: 0, startChar: 0, endLine: lineCount - 1, endChar: -1, text: lines.join(eol) };
  // The range runs to the end of the document: also replace the line break before it.
  return { startLine: from - 1, startChar: -1, endLine: lineCount - 1, endChar: -1, text: lines.length ? eol + lines.join(eol) : '' };
}

module.exports = { splitLines, diffLines, keepHunk, spliceEdit };
