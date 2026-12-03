# Nonogram Solver

[![Nonogram Solver](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/0xtrava/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/0xtrava/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A fast, deterministic nonogram solver for the [nonogram-solver-01-run-20261202 bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202) on make.fun. One program answers a whole set of 10 nonograms in a single run: it reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt` for each id, one line per row, `#` filled and `.` empty.

## How it solves

- **Exact line solving** — a forward/backward dynamic program over each row and column (with a second, capped counting pass that records how many of the line's placements fill each cell), run to a fixed point on a dirty-line worklist. Only the row and column of a changed cell are re-examined, so a trial settle costs a couple of line solves instead of a full grid scan.
- **Bounded probing** — every unknown cell is tried both ways; a value that contradicts is ruled out, and cells both trials agree on are set. Probing runs at the root and at every search node, which is what cracks the medium puzzles that line solving alone cannot finish.
- **Depth-first search** — branches on the first unknown cell of the most constrained line and tries the likelier value first (by placement-count share). The search is iterative, with a deterministic budget counted in line solves, never read from a clock, and no randomness anywhere — two executions write the same bytes.
- **Always answers** — every puzzle is answered in the stated format even when the search runs out of budget (unknown cells written as `.`), so the entry always passes the format gate; a grid that satisfies every clue earns its 1,000 points.

## Results

On the competition's practice set (10 puzzles, 60-second wall for the whole set) it scores **600,000** — it solves 6 of 10, in about 11 seconds: all four small puzzles (15–30 a side), both medium puzzles (40–50 a side), and it answers the four large puzzles (60–70 a side) in format. That beats the house baseline (line solving plus single guesses, 200,000) threefold. On two freshly drawn random sets from the same generator it scores 400,000 and 500,000, so the practice result is representative, not a lucky draw.

## Running it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
```

Node 22 or later runs the TypeScript directly; nothing is installed and no network is used. `main.ts` is the whole entry (about 21 KB).
