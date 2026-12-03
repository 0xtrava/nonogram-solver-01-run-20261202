// Nonogram solver for make.fun bounty nonogram-solver-01-run-20261202.
// One program answers a whole set of 10 nonograms in a single run: it reads
// /input/<id>/puzzle.txt and writes /output/<id>/solution.txt for each id.
//
// Approach: exact line solving (a forward/backward dynamic program over each
// row and column, run to a fixed point), then bounded probing at the root
// (each unknown cell of a constrained line tried both ways), then depth-first
// search that branches on the first unknown cell of the most constrained line
// and tries the likelier value first (by counting, with a cap, how many of the
// line's placements fill the cell). Every puzzle is answered in the stated
// format even when the search runs out of budget, so the entry always passes
// the format gate; a grid that satisfies every clue earns its 1,000 points.
//
// Determinism: all budgets are counted in line solves, never read from a
// clock, and no randomness is used anywhere, so two executions write the
// same bytes. The whole set is budgeted by work, smallest puzzle first.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Placement counts above this are all "very many" for ordering purposes.
const COUNT_CAP = 1e12;
// Probing on/off and value ordering by placement counts on/off (tuned by testing).
const PROBE = true;
const PROBE_NODE = true;
const ORDER_BY_COUNT = true;

// Scratch, reused across calls (analyzeLine is never re-entered, so this is safe).
// Sized for lines up to 256 cells and clues up to 128 blocks; the competition
// draws at most 70 a side, so this is far more than any line needs.
const MAXL = 256;
const MAXK = 128;
const STRIDE = 300;
const S = {
  preE: new Int32Array(MAXL + 1),
  preF: new Int32Array(MAXL + 1),
  fwd: new Uint8Array((MAXK + 1) * STRIDE),
  bwd: new Uint8Array((MAXK + 1) * STRIDE),
  fwdC: new Float64Array((MAXK + 1) * STRIDE),
  bwdC: new Float64Array((MAXK + 1) * STRIDE),
  diff: new Float64Array(MAXL + 1),
  out: new Int8Array(MAXL),
  fill: new Float64Array(MAXL),
  line: new Int8Array(MAXL),
};

// ---------- puzzle input ----------

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function lineClueOf(line, L) {
  const out = [];
  let run = 0;
  for (let i = 0; i < L; i++) {
    if (line[i] === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

function lineMatches(line, L, clue) {
  const got = lineClueOf(line, L);
  if (got.length !== clue.length) return false;
  for (let i = 0; i < got.length; i++) if (got[i] !== clue[i]) return false;
  return true;
}

// ---------- exact line analysis ----------
// Writes into `out` the cells every placement of `clue` on `line` agrees on
// (UNKNOWN where placements disagree). Returns {ok, total}: ok is false when
// no placement fits. When `wantCounts` is true, `fill` holds, for each cell,
// the capped number of placements that fill it, and total is the capped
// number of placements of the whole line.
function analyzeLine(line, L, clue, k, out, fill, wantCounts) {
  const { preE, preF, fwd, bwd, fwdC, bwdC, diff } = S;
  preE[0] = 0;
  preF[0] = 0;
  for (let i = 0; i < L; i++) {
    preE[i + 1] = preE[i] + (line[i] === EMPTY ? 1 : 0);
    preF[i + 1] = preF[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => preE[b] - preE[a] === 0;
  const noFilled = (a, b) => preF[b] - preF[a] === 0;
  // fwd[j*STRIDE+i]: blocks 0..j-1 fit in [0,i).
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) fwd[j * STRIDE] = 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * STRIDE;
    const prev = (j - 1) * STRIDE;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED ? 1 : 0;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1 ? 1 : 0;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1 ? 1 : 0;
        }
      }
      fwd[base + i] = ok;
    }
  }
  if (fwd[k * STRIDE + L] !== 1) return { ok: false, total: 0 };
  // bwd[j*STRIDE+i]: blocks j..k-1 fit in [i,L).
  for (let i = 0; i <= L; i++) bwd[k * STRIDE + i] = noFilled(i, L) ? 1 : 0;
  for (let j = 0; j < k; j++) bwd[j * STRIDE + L] = 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * STRIDE;
    const next = (j + 1) * STRIDE;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1 ? 1 : 0;
      if (!ok) {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * STRIDE + e] === 1 ? 1 : 0;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1 ? 1 : 0;
        }
      }
      bwd[base + i] = ok;
    }
  }
  // Cells every placement agrees on, and which cells a placement can fill.
  for (let i = 0; i <= L; i++) diff[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * STRIDE + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * STRIDE + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * STRIDE + e + 1] === 1;
      if (!right) continue;
      diff[s]++;
      diff[e]--;
    }
  }
  let run = 0;
  let total = 0;
  for (let c = 0; c < L; c++) {
    run += diff[c];
    const canFill = run > 0;
    let canEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * STRIDE + c] === 1 && bwd[j * STRIDE + c + 1] === 1) { canEmpty = true; break; }
    }
    if (line[c] === FILLED) {
      if (!canFill) return { ok: false, total: 0 };
      out[c] = FILLED;
    } else if (line[c] === EMPTY) {
      if (!canEmpty) return { ok: false, total: 0 };
      out[c] = EMPTY;
    } else {
      if (!canFill && !canEmpty) return { ok: false, total: 0 };
      out[c] = canFill && canEmpty ? UNKNOWN : canFill ? FILLED : EMPTY;
    }
  }
  if (!wantCounts) return { ok: true, total: 0 };
  // Counting pass: same recurrences with capped sums instead of booleans.
  for (let i = 0; i <= L; i++) fwdC[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) fwdC[j * STRIDE] = 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * STRIDE;
    const prev = (j - 1) * STRIDE;
    for (let i = 1; i <= L; i++) {
      let n = line[i - 1] !== FILLED ? fwdC[base + i - 1] : 0;
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) n += fwdC[s];
        else if (s >= 1 && line[s - 1] !== FILLED) n += fwdC[prev + s - 1];
      }
      fwdC[base + i] = n > COUNT_CAP ? COUNT_CAP : n;
    }
  }
  for (let i = 0; i <= L; i++) bwdC[k * STRIDE + i] = noFilled(i, L) ? 1 : 0;
  for (let j = 0; j < k; j++) bwdC[j * STRIDE + L] = 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * STRIDE;
    const next = (j + 1) * STRIDE;
    for (let i = L - 1; i >= 0; i--) {
      let n = line[i] !== FILLED ? bwdC[base + i + 1] : 0;
      const e = i + len;
      if (e <= L && noEmpty(i, e)) {
        if (j === k - 1) n += bwdC[k * STRIDE + e];
        else if (e < L && line[e] !== FILLED) n += bwdC[next + e + 1];
      }
      bwdC[base + i] = n > COUNT_CAP ? COUNT_CAP : n;
    }
  }
  total = fwdC[k * STRIDE + L];
  for (let i = 0; i <= L; i++) diff[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const e = s + len;
      const left = j === 0 ? fwdC[s] : s >= 1 && line[s - 1] !== FILLED ? fwdC[j * STRIDE + s - 1] : 0;
      if (left <= 0) continue;
      const right = j === k - 1 ? bwdC[k * STRIDE + e] : e < L && line[e] !== FILLED ? bwdC[(j + 1) * STRIDE + e + 1] : 0;
      if (right <= 0) continue;
      let ways = left * right;
      if (ways > COUNT_CAP) ways = COUNT_CAP;
      diff[s] += ways;
      diff[e] -= ways;
    }
  }
  run = 0;
  for (let c = 0; c < L; c++) {
    run += diff[c];
    fill[c] = run > COUNT_CAP ? COUNT_CAP : run;
  }
  return { ok: true, total };
}

// ---------- propagation ----------

// Whether a grid with no unknown cell satisfies every clue.
function verify(p, grid) {
  const { width: W, height: H, rows, cols } = p;
  const line = S.line;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) line[x] = grid[y * W + x];
    if (!lineMatches(line, W, rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) line[y] = grid[y * W + x];
    if (!lineMatches(line, H, cols[x])) return false;
  }
  return true;
}

// Line solving to a fixed point on `grid` (changed in place). Work is counted
// in line solves against `st`; `cap` bounds this call's additional work.
// Returns {status: 'solved'|'stuck'|'contradiction', capped}.
// Propagate the line solver to a fixed point. `dirtyRows`/`dirtyCols` mark
// which lines to (re)examine; when omitted every line is examined. Callers
// that changed a single cell pass only that cell's row and column, so a trial
// settle costs a couple of line solves instead of re-scanning the whole grid
// (this is what makes probing cheap enough to run at every search node).
function settle(p, grid, st, cap, dirtyRows, dirtyCols) {
  const { width: W, height: H, rows, cols } = p;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const line = S.line;
  const out = S.out;
  const limit = cap === undefined ? st.limit : Math.min(st.limit, st.work + cap);
  for (;;) {
    let changed = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) {
        line[x] = grid[y * W + x];
        if (line[x] === UNKNOWN) unk++;
      }
      if (unk === 0) {
        if (!lineMatches(line, W, rows[y])) return { status: 'contradiction', capped: false };
        continue;
      }
      if (++st.work > limit) return { status: 'stuck', capped: true };
      if (!analyzeLine(line, W, rows[y], rows[y].length, out, null, false).ok) {
        return { status: 'contradiction', capped: false };
      }
      for (let x = 0; x < W; x++) {
        if (out[x] !== UNKNOWN && out[x] !== line[x]) {
          grid[y * W + x] = out[x];
          colDirty[x] = 1;
          changed = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) {
        line[y] = grid[y * W + x];
        if (line[y] === UNKNOWN) unk++;
      }
      if (unk === 0) {
        if (!lineMatches(line, H, cols[x])) return { status: 'contradiction', capped: false };
        continue;
      }
      if (++st.work > limit) return { status: 'stuck', capped: true };
      if (!analyzeLine(line, H, cols[x], cols[x].length, out, null, false).ok) {
        return { status: 'contradiction', capped: false };
      }
      for (let y = 0; y < H; y++) {
        if (out[y] !== UNKNOWN && out[y] !== line[y]) {
          grid[y * W + x] = out[y];
          rowDirty[y] = 1;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', capped: false };
  return { status: verify(p, grid) ? 'solved' : 'contradiction', capped: false };
}

// ---------- branching ----------

// The unknown cell to branch on: the first unknown cell of the line with the
// fewest unknown cells (rows first, then columns, lowest index on ties).
function branchCell(p, grid) {
  const { width: W, height: H } = p;
  let best = -1;
  let bestN = Infinity;
  let bestIsRow = true;
  let bestIdx = -1;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestN) { bestN = n; best = first; bestIsRow = true; bestIdx = y; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    }
    if (n > 0 && n < bestN) { bestN = n; best = first; bestIsRow = false; bestIdx = x; }
  }
  return { cell: best, isRow: bestIsRow, idx: bestIdx };
}

// The order to try the two values of a branch cell: the likelier value first,
// by the share of the branch line's placements that fill the cell.
function valueOrder(p, grid, branch) {
  const { width: W, height: H } = p;
  if (!ORDER_BY_COUNT) return [FILLED, EMPTY];
  const line = S.line;
  const out = S.out;
  const fill = S.fill;
  let L;
  let clue;
  let pos;
  if (branch.isRow) {
    L = W;
    clue = p.rows[branch.idx];
    pos = branch.cell % W;
    for (let x = 0; x < W; x++) line[x] = grid[branch.idx * W + x];
  } else {
    L = H;
    clue = p.cols[branch.idx];
    pos = (branch.cell / W) | 0;
    for (let y = 0; y < H; y++) line[y] = grid[y * W + branch.idx];
  }
  const r = analyzeLine(line, L, clue, clue.length, out, fill, true);
  if (!r.ok || r.total <= 0) return [FILLED, EMPTY];
  return fill[pos] * 2 >= r.total ? [FILLED, EMPTY] : [EMPTY, FILLED];
}

// ---------- probing ----------

// Bounded probing: each unknown cell tried both ways; a value that contradicts
// is ruled out, cells both trials agree on are set. `workCap` bounds the work
// probing may spend (so the search keeps budget after it). Trial settles start
// from an already-settled grid, so only the tried cell's row and column are
// dirty — a trial costs a couple of line solves, not a full grid scan. Returns
// {status: 'solved'|'stuck'|'contradiction', capped}.
function probeRoot(p, grid, st, maxTrials, workCap) {
  const { width: W, height: H } = p;
  let trials = 0;
  // Passes repeat until one makes no change. Each changing pass sets at
  // least one cell, so the loop is bounded by the unknown count; the work
  // cap and the shared budget bound the work.
  for (let pass = 0; ; pass++) {
    let changed = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (trials >= maxTrials) return { status: 'stuck', capped: false };
      if (st.work >= workCap) return { status: 'stuck', capped: st.work >= st.limit };
      trials++;
      const cy = (cell / W) | 0;
      const cx = cell % W;
      const gF = grid.slice();
      gF[cell] = FILLED;
      const drF = new Uint8Array(H); const dcF = new Uint8Array(W);
      drF[cy] = 1; dcF[cx] = 1;
      const rF = settle(p, gF, st, undefined, drF, dcF);
      if (rF.status === 'solved') { grid.set(gF); return { status: 'solved', capped: false }; }
      if (st.work >= st.limit) return { status: 'stuck', capped: true };
      const gE = grid.slice();
      gE[cell] = EMPTY;
      const drE = new Uint8Array(H); const dcE = new Uint8Array(W);
      drE[cy] = 1; dcE[cx] = 1;
      const rE = settle(p, gE, st, undefined, drE, dcE);
      if (rE.status === 'solved') { grid.set(gE); return { status: 'solved', capped: false }; }
      if (st.work >= st.limit) return { status: 'stuck', capped: true };
      if (rF.status === 'contradiction' && rE.status === 'contradiction') {
        return { status: 'contradiction', capped: false };
      }
      if (rF.status === 'contradiction' || rE.status === 'contradiction') {
        grid[cell] = rF.status === 'contradiction' ? EMPTY : FILLED;
        const dr = new Uint8Array(H); const dc = new Uint8Array(W);
        dr[cy] = 1; dc[cx] = 1;
        const r = settle(p, grid, st, undefined, dr, dc);
        if (r.status === 'solved') return { status: 'solved', capped: false };
        if (r.status === 'contradiction') return { status: 'contradiction', capped: false };
        if (r.capped) return { status: 'stuck', capped: true };
        changed = true;
        continue;
      }
      let agree = false;
      const dr = new Uint8Array(H); const dc = new Uint8Array(W);
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === UNKNOWN && gF[i] !== UNKNOWN && gF[i] === gE[i]) {
          grid[i] = gF[i];
          dr[(i / W) | 0] = 1; dc[i % W] = 1;
          agree = true;
        }
      }
      if (agree) {
        const r = settle(p, grid, st, undefined, dr, dc);
        if (r.status === 'solved') return { status: 'solved', capped: false };
        if (r.status === 'contradiction') return { status: 'contradiction', capped: false };
        if (r.capped) return { status: 'stuck', capped: true };
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { status: 'stuck', capped: false };
}

// ---------- depth-first search ----------

// Iterative DFS over settled grids. The stack holds one frame per level:
// the settled grid, the branch cell, the value order and how many tried.
// Every child grid is fully probed before branching (the probe finds forced
// cells the line solver missed, which is what cracks the tier-3 puzzles);
// the shared budget bounds the total probing work.
function dfs(p, grid, st) {
  const first = branchCell(p, grid);
  const stack = [{ grid, cell: first.cell, order: valueOrder(p, grid, first), tried: 0 }];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.tried >= 2) { stack.pop(); continue; }
    const value = frame.order[frame.tried++];
    const child = frame.grid.slice();
    child[frame.cell] = value;
    // The child differs from the settled parent grid by one cell only.
    const dr = new Uint8Array(p.height); const dc = new Uint8Array(p.width);
    dr[(frame.cell / p.width) | 0] = 1; dc[frame.cell % p.width] = 1;
    const r = settle(p, child, st, undefined, dr, dc);
    if (r.capped) return { solved: false, capped: true };
    if (r.status === 'contradiction') continue;
    if (r.status === 'solved') {
      grid.set(child);
      return { solved: true, capped: false };
    }
    if (PROBE_NODE) {
      const pr = probeRoot(p, child, st, Infinity, st.limit);
      if (pr.status === 'solved') { grid.set(child); return { solved: true, capped: false }; }
      if (pr.status === 'contradiction') continue;
      if (pr.capped) return { solved: false, capped: true };
    }
    const b = branchCell(p, child);
    stack.push({ grid: child, cell: b.cell, order: valueOrder(p, child, b), tried: 0 });
  }
  return { solved: false, capped: false };
}

// ---------- per-puzzle driver ----------

function budgetFor(p) {
  const area = p.width * p.height;
  if (area <= 900) return 4000;
  if (area <= 2500) return 120000;
  // Tier-4 lines carry hundreds of millions of placements, and even a
  // 500,000 budget does not crack a practice tier-4 puzzle (tested: i007
  // fails at 500k in 38 s), so deep search there is a poor return — a
  // modest budget keeps the whole set well under the 60 s wall.
  return 30000;
}

function solvePuzzle(p) {
  const st = { work: 0, limit: budgetFor(p) };
  const grid = new Int8Array(p.width * p.height);
  const r = settle(p, grid, st);
  if (r.status === 'solved') return { grid, solved: true };
  if (r.status === 'contradiction') return { grid, solved: false };
  if (r.capped) return { grid, solved: false };
  if (PROBE) {
    // Root probing gets at most 60% of the budget; the search keeps the rest.
    const pr = probeRoot(p, grid, st, Infinity, Math.floor(st.limit * 0.6));
    if (pr.status === 'solved') return { grid, solved: true };
    if (pr.status === 'contradiction') return { grid, solved: false };
    if (pr.capped || st.work >= st.limit) return { grid, solved: false };
  }
  const d = dfs(p, grid, st);
  return { grid, solved: d.solved };
}

// ---------- main ----------

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(I).sort().filter((id) => {
  try {
    return statSync(join(I, id)).isDirectory();
  } catch {
    return false;
  }
});
const puzzles = ids.map((id) => ({
  id,
  ...readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8')),
}));
// Smallest first: cheap wins banked before the big puzzles spend the wall.
puzzles.sort((a, b) => a.width * a.height - b.width * b.height || (a.id < b.id ? -1 : 1));

for (const p of puzzles) {
  const { grid } = solvePuzzle(p);
  const lines = [];
  for (let y = 0; y < p.height; y++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  mkdirSync(join(O, p.id), { recursive: true });
  writeFileSync(join(O, p.id, 'solution.txt'), lines.join('\n') + '\n');
}
