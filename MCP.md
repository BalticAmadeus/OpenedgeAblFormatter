# ABL compact-read MCP server

A small MCP server that lets Claude Code read OpenEdge ABL files in compact
form, so it spends fewer input tokens on code it only needs for context.

It has one read-only tool, `abl_read_compact`:

- It returns the file minified by `minifyAbl`: whitespace and indentation are
  removed, and comments are kept unless `stripComments: true` is passed.
- Before returning, it checks that the compact text parses to **the same syntax
  tree** as the original.
- A file that does not parse cleanly, or fails that check, is returned
  **unchanged**. The tool never returns code it could not verify.
- The output has no usable line numbers. The server tells Claude to read a file
  with the normal Read tool before editing it.

The server never writes source files.

## 1. Build the shared folder (one person)

In this repository, on branch `mcp-compact-read`:

```bash
npm install
npm run build-mcp
```

This creates `out/mcp/` with three files:

| File | What it is |
|---|---|
| `server.js` | the server, with all its dependencies bundled |
| `tree-sitter.wasm` | the parser runtime |
| `tree-sitter-abl.wasm` | the ABL grammar |

The folder runs on its own. Copy it to a shared drive, for example
`\\fileserver\tools\abl-compact-mcp\`. Rebuild and copy again after a grammar
or minifier change.

## 2. Set it up (each developer, once)

Each developer needs only **Node.js 18 or later** and Claude Code.

Set the environment variable `ABL_COMPACT_MCP` to the shared folder (or to a
local copy of it):

```powershell
# Windows, permanent for the current user. Open a new terminal afterwards.
setx ABL_COMPACT_MCP "\\fileserver\tools\abl-compact-mcp"
```

```bash
# macOS / Linux: add to ~/.bashrc or ~/.zshrc
export ABL_COMPACT_MCP=/mnt/tools/abl-compact-mcp
```

## 3. Turn it on in an ABL project (once per project, committed)

Commit this `.mcp.json` file to the root of the ABL project:

```json
{
  "mcpServers": {
    "abl-compact": {
      "command": "node",
      "args": ["${ABL_COMPACT_MCP}/server.js"]
    }
  }
}
```

Claude Code fills in `${ABL_COMPACT_MCP}` from each developer's environment, so
one file works for everyone.

Also add this line to the project's `.gitignore`:

```
.abl-mcp/
```

The first time a developer opens the project, Claude Code asks whether to
trust the project's MCP servers. Run `/mcp` to check that `abl-compact` is
connected.

**Optional:** the server already tells Claude when to use the tool. If Claude
still reads context files with Read, add this to the project's `CLAUDE.md`:

```markdown
Use the `abl_read_compact` tool to read ABL files you only need for context.
Read a file with the normal Read tool before you edit it.
```

## 4. Measure whether it helps

Two tools, for two different questions.

### Everyday: is it used, and is it safe? (`npm run mcp-report`)

Any developer can run this on their own machine, from this repository:

```bash
npm run mcp-report -- --project C:/work/my-abl-project
```

It reads that project's Claude Code session transcripts and its
`.abl-mcp/usage.jsonl`, and prints:

- **Adoption:** the share of ABL file reads that went through
  `abl_read_compact` instead of Read. Read is still expected before every edit,
  so this won't reach 100%.
- **Per call:** how much the tool shrank files, by file type, and how often it
  fell back to the original (with the most common reasons).
- **Per session:** estimated cost of sessions that used the tool against those
  that didn't, also by week.
- `--csv sessions.csv` writes one row per session, so the team can combine
  their files.

**This report doesn't prove a saving.** Sessions do different work, so their
costs can't be compared fairly. Use it to see that the tool is used and rarely
falls back.

### The real answer: cost per accepted task (`npm run mcp-ab`)

This is the rigorous test. It runs **the same tasks** in headless Claude Code
under two arms that differ only in whether the server is available:

| Arm | MCP servers |
|---|---|
| `baseline` | none |
| `compact` | only `abl-compact` |

Model, prompt, tools and starting code are the same in both. Each run works in
its own throwaway git worktree.

**The metric**

> **Cost per accepted task (CPT)** = total cost ÷ number of accepted runs
>
> **Savings** = 1 − CPT(compact) ÷ CPT(baseline)

The cost comes from Claude Code's own report for each run
(`total_cost_usd`), and includes input, cache reads and writes, output and
thinking. A run that costs less but isn't accepted doesn't count as a saving.

**Step 1: write the tasks.** Copy `scripts/mcp/tasks.example.json`. The best
tasks are real past changes:

- `base`: the commit *before* the change (`<sha>^`)
- `prompt`: the ticket text, as a developer would type it
- `accept`: a command that exits with 0 when the result is good, for example
  a compile, ABLUnit tests, or both
- `expectFiles` (optional): files the change must touch

Aim for **20–50 tasks**. Fewer gives intervals too wide to decide anything.

**Step 2: check the plan, then run.**

```bash
# Prints the plan only: nothing is billed.
npm run mcp-ab -- --repo C:/work/my-abl-project --tasks tasks.json --out ab-2027-01

# Try one task first to see the cost per run.
npm run mcp-ab -- --repo C:/work/my-abl-project --tasks one-task.json --runs 1 --out ab-try --yes

# The real run: every task x 2 arms x 3 runs.
npm run mcp-ab -- --repo C:/work/my-abl-project --tasks tasks.json --out ab-2027-01 --yes
```

Every run is billed to the Claude Code account that runs it. If the run stops,
run the same command again: finished runs are skipped. The output folder keeps
each run's diff, the accept command's log and the server log.

**Step 3: review and analyse.**

```bash
npm run mcp-ab-analyze -- --results ab-2027-01/results.jsonl
```

If someone reviews the diffs by hand, put any changed verdicts in a
`reviews.csv` file (`key,accepted` with 1 or 0) and pass `--reviews reviews.csv`.

The analysis prints:

- cost per accepted task in each arm, and the savings with a 95% interval;
- cost per run (geometric mean of per-task ratios), with an interval;
- acceptance rate in each arm, and the difference with an interval.

The intervals come from a bootstrap that resamples **whole tasks**, because
three runs of the same task aren't independent.

**The decision rule.** Agree on it before running; the flags change it.

| Condition | Default | Flag |
|---|---|---|
| Even the pessimistic end of the interval saves at least | 5% | `--min-savings 0.05` |
| Acceptance may drop by at most (pessimistic end) | 2 points | `--max-accept-drop 0.02` |

It prints **ADOPT** only if both hold.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `ABL_COMPACT_MCP` | – | Folder with `server.js`; used by `.mcp.json` and by `mcp-ab`. |
| `ABL_MCP_ROOT` | the folder Claude Code starts the server in | Base for relative paths and for the default log location. Absolute paths anywhere are accepted. |
| `ABL_MCP_LOG` | `.abl-mcp/usage.jsonl` under the root | Per-call log. `off` disables it. |
| `ABL_MCP_WASM` | `tree-sitter-abl.wasm` next to `server.js` | ABL grammar to use instead. |

## The server log

Each call appends one JSON line:

```json
{"ts":"…","session":"…","file":"C:\\proj\\src\\order.p","ext":".p","stripComments":false,
 "status":"compact","originalChars":5120,"returnedChars":4380,
 "estOriginalTokens":1280,"estReturnedTokens":1095,"ms":12}
```

`status` is `compact`, `fallback` (returned unchanged; `reason` says why) or
`error` (the file could not be read). The token figures are characters ÷ 4: a
size estimate, not billed tokens.
