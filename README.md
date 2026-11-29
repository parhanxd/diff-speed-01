# diff-speed — a faster drop-in for makefun-diff 1.0.0

[![make.fun bounty](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/parhanxd/diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/parhanxd/diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

Entry for make.fun's "Diff two texts faster, 27 November 2026" bounty
(diff-speed-01-run-20261126).

`main.ts` (Node 22, standard library only — `node:fs`, `node:path`,
`node:v8`, no dependencies, no network) reads every case from
`$MAKEFUN_INPUT_DIR` (default `/input`), answers each with `run` from
`solve.js`, and writes `$MAKEFUN_OUTPUT_DIR/answers.json` (default
`/output`). `solve.js` is a dependency-free ES module whose `run(input)`
returns exactly what makefun-diff 1.0.0's `diffPatch` returns for the
same `{ old, new }` input: the `makefun-diff/1` patch of the two texts.

## How it is faster

The reference spends its time allocating a path object per (d, k) step
of Myers's greedy search and comparing line strings in every snake.
This entry instead:

1. **Tokenizes once** (`indexOf`/`slice`, no string concat) and
   **interns every line to a small integer id**, so all later compares
   are integer compares on `Int32Array`s.
2. **Runs Myers's greedy search with the reference's exact rule**
   (furthest into the old text wins; a deletion wins a tie; no move
   past either text's end; no edge pruning; snakes followed to the
   end) on those integer arrays, keeping one `Int32Array` V-snapshot
   per depth `d` and no other allocation in the hot loop.
3. **Backtracks the edit script from the stored V rows**, re-deriving
   each step's choice from `V[d-1]` with the same comparison the
   forward pass used, so the script is the reference's script.
4. **Builds the patch with the reference's hunk rules** (3 kept lines
   of context, runs at most 6 kept lines apart share a hunk, deletions
   before insertions, `%` after a line with no trailing newline).

Deterministic: no clock, no randomness, no cross-case caching — two
runs on the same input write identical bytes.

## Measured

On the kit's practice set (4 cases, 21k–32k lines each), median CPU
time over 5 runs, `--no-incremental-marking` as the harness runs it:

| case | this entry | makefun-diff 1.0.0 | speedup |
|------|-----------|--------------------|---------|
| g-0001 | ~135 ms | ~475 ms | ~3.5x |
| g-0002 | ~146 ms | ~510 ms | ~3.5x |
| g-0003 | ~115 ms | ~398 ms | ~3.5x |
| g-0004 | ~146 ms | ~356 ms | ~2.4x |
| **total** | **~541 ms** | **~1738 ms** | **~3.2x** |

All 4 practice answers byte-identical to the reference and to the
kit's `practice/reference/expected.json` (official scorer:
`passed: 1, cases_passed: 4/4`); two runs write byte-identical
`answers.json`.

## Tests

- 3,325 differential fuzz cases against makefun-diff 1.0.0 (tiny
  alphabets for tie-break stress, CRLF, bare final lines, empty
  texts, swaps, moves, repeated boilerplate lines): 0 mismatches.
- 12 fresh cases drawn from the kit's own generator with 3 unseen
  seeds: all byte-identical to the reference, ~2.9x faster.
- See `../WORKLOG.md` for the commands and full measured outputs.
