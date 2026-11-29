// diff-speed: a faster drop-in for makefun-diff 1.0.0.
//
// Same answer as makefun-diff 1.0.0's diffPatch on every input, computed
// faster. The reference (jsdiff-style) spends its time allocating a path
// object per (d, k) step of Myers's search and comparing line strings in
// every snake. This module instead:
//
//   1. tokenizes each text once (indexOf/slice, no string concat) and
//      interns every line to a small integer id, so all later compares
//      are integer compares on Int32Arrays;
//   2. runs Myers's greedy search with the reference's exact rule
//      (furthest into the old text wins; a deletion wins a tie; no move
//      past either text's end; no edge pruning; snakes followed to the
//      end) on those integer arrays, keeping one Int32Array V-snapshot
//      per depth d and no other allocation in the hot loop;
//   3. backtracks the edit script from the stored V rows, re-deriving
//      each step's choice from V[d-1] with the same comparison the
//      forward pass used, so the script is the reference's script;
//   4. builds the makefun-diff/1 patch with the reference's hunk rules
//      (3 kept lines of context, runs at most 6 kept lines apart share
//      a hunk, deletions before insertions, "%" after a line with no
//      trailing newline).
//
// Dependency-free ES module, no network, no clock, no randomness:
// deterministic, two runs on the same input give the same string.

/** Run kinds inside this module. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const lines = [];
  let start = 0;
  for (;;) {
    const i = text.indexOf('\n', start);
    if (i === -1) break;
    lines.push(text.slice(start, i + 1));
    start = i + 1;
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

/**
 * The edit-script runs of the middle slices A[a0 .. a0+N) into
 * B[b0 .. b0+M), as [{ kind, count }] in order, by the reference's
 * rule: common prefix/suffix are already trimmed by the caller, so
 * this is Myers's greedy search from the first lines.
 */
function myersRuns(A, B, a0, b0, N, M) {
  if (N === 0 && M === 0) return [];
  // rows[d] is the V-snapshot of depth d: an Int32Array where index
  // k + d + 2 holds the furthest x reached on diagonal k, plus one
  // (0 when no path reached it); the two cells at each end are
  // padding, also 0, so the forward pass never reads out of bounds
  // and a fresh array needs no fill.
  const rows = [];
  const aEnd = a0 + N;
  const bEnd = b0 + M;
  let ia = a0;
  let ib = b0;
  while (ia < aEnd && ib < bEnd && A[ia] === B[ib]) { ia++; ib++; }
  const x0 = ia - a0;
  const r0 = new Int32Array(5);
  r0[2] = x0 + 1;
  rows[0] = r0;
  if (x0 === N && x0 === M) return x0 > 0 ? [{ kind: KEEP, count: x0 }] : [];

  let D = -1;
  let kF = 0;
  const maxD = N + M;
  outer: for (let d = 1; d <= maxD; d++) {
    const prev = rows[d - 1];
    const row = new Int32Array(2 * d + 5);
    rows[d] = row;
    // j = k + d runs over 0, 2, ..., 2d; prev[j] is V[d-1][k-1] + 1,
    // prev[j + 2] is V[d-1][k+1] + 1, row[j + 2] takes V[d][k] + 1.
    for (let j = 0; j <= 2 * d; j += 2) {
      const k = j - d;
      const sR = prev[j];
      const sA = prev[j + 2];
      const xR = sR - 1;
      const xA = sA - 1;
      const canR = sR !== 0 && xR < N;
      const canA = sA !== 0 && (xA - (k + 1)) < M;
      if (!canR && !canA) continue;
      // The candidate further into the old text, the deletion on a tie.
      let nx;
      if (canR && (!canA || xR >= xA - 1)) nx = xR + 1;
      else nx = xA;
      // The snake: A and B advance together, so one bound suffices
      // (pa - pb stays k, and a0 == b0).
      let pa = a0 + nx;
      const lim = aEnd < bEnd + k ? aEnd : bEnd + k;
      while (pa < lim && A[pa] === B[pa - k]) pa++;
      nx = pa - a0;
      row[j + 2] = nx + 1;
      if (nx === N && nx - k === M) { D = d; kF = k; break outer; }
    }
  }
  if (D === -1) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (D, kF): each step's choice is re-derived from
  // V[D-1] with the forward pass's own comparison, so the script is
  // the one the forward pass found.
  const rev = [];
  let k = kF;
  let cx = N;
  for (let d = D; d >= 1; d--) {
    const prev = rows[d - 1];
    const sR = prev[k + d];
    const sA = prev[k + d + 2];
    const xR = sR - 1;
    const xA = sA - 1;
    const canR = sR !== 0 && xR < N;
    const canA = sA !== 0 && (xA - (k + 1)) < M;
    let xPre;
    let kind;
    let pk;
    if (canR && (!canA || xR >= xA - 1)) { xPre = xR + 1; kind = DELETE; pk = k - 1; }
    else { xPre = xA; kind = INSERT; pk = k + 1; }
    const snake = cx - xPre;
    if (snake > 0) rev.push([KEEP, snake]);
    rev.push([kind, 1]);
    k = pk;
    cx = prev[k + d + 1] - 1;
  }
  const s0 = rows[0][2] - 1;
  if (s0 > 0) rev.push([KEEP, s0]);

  // Reverse into forward order, coalescing adjacent runs of one kind
  // (the reference's path components coalesce the same way).
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const pair = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === pair[0]) last.count += pair[1];
    else runs.push({ kind: pair[0], count: pair[1] });
  }
  return runs;
}

/** One patch line's fragments into out: its op, the line, and "\n%\n" when the line had no trailing newline. */
function pushLine(out, op, line) {
  out.push(op, line);
  if (!line.endsWith('\n')) out.push('\n%\n');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aStr = tokenize(input.old);
  const bStr = tokenize(input.new);
  const n = aStr.length;
  const m = bStr.length;

  // Intern every line to an integer id (one Map lookup per line), so
  // the search compares integers, not strings.
  const ids = new Map();
  let nextId = 0;
  const A = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const s = aStr[i];
    let id = ids.get(s);
    if (id === undefined) { id = nextId++; ids.set(s, id); }
    A[i] = id;
  }
  const B = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const s = bStr[i];
    let id = ids.get(s);
    if (id === undefined) { id = nextId++; ids.set(s, id); }
    B[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...myersRuns(A, B, prefix, prefix, n - prefix - suffix, m - prefix - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let ri = 0; ri < runs.length; ri++) {
    const r = runs[ri];
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let ci = 0; ci < changes.length; ci++) {
    const c = changes[ci];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) pushLine(out, '=', aStr[at]);
      for (let i = 0; i < c.dels; i++) pushLine(out, '-', aStr[c.o + i]);
      for (let i = 0; i < c.ins; i++) pushLine(out, '+', bStr[c.p + i]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine(out, '=', aStr[at]);
  }
  return out.join('');
}
