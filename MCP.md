# ABL compact-read MCP server

A small MCP server that lets Claude Code read OpenEdge ABL files in compact
form, so it spends fewer input tokens on code it only needs for context.

If you have this repo checked out, start with
[Try it from this branch](#try-it-from-this-branch). To have people without the
repo try it, see [Running a trial](#running-a-trial): they get a zip with
[scripts/mcp/TESTING.md](scripts/mcp/TESTING.md) inside.

## What the server does

It has one read-only tool, `abl_read_compact`:

- It returns the file minified by `minifyAbl`: whitespace and indentation are
  removed, and comments are kept unless `stripComments: true` is passed.
- Before returning, it checks that the compact text parses to **the same syntax
  tree** as the original.
- A file that does not parse cleanly, or fails that check, is returned
  **unchanged**. The tool never returns code it could not verify.
- The output has no usable line numbers. The server tells Claude to read a file
  with the normal Read tool before editing it.

The server never writes source files and makes no network calls.

## Try it from this branch

You need Node 18+ and Claude Code. From the repo root:

```bash
git fetch
git checkout mcp-compact-read
npm run mcp-setup -- C:/path/to/your-abl-project
```

Give the folder you start `claude` in. The command:

- installs dependencies if `node_modules` is missing (`npm ci`);
- builds the server into `out/mcp/`;
- registers it with Claude Code with **local scope**: only for you, only for
  that folder, and nothing is written into the project's files;
- adds `.abl-mcp/` (the usage log) to the project's `.git/info/exclude`.

Running it again rebuilds and re-registers. Then start Claude Code in the
project and run `/mcp`: `abl-compact` should show as connected. Work as usual;
Claude uses `abl_read_compact` for files it only needs for context.

**How much could it save on your code?** This runs without Claude, uploads
nothing and changes no files:

```bash
npm run benchmark-minify -- C:/path/to/your-abl-project
```

It reports how many files pass the syntax-tree check (only those get compacted;
the server returns the rest unchanged) and the token savings with comments kept
and stripped. Every rejected file is listed on stderr and the exit code is 1;
that is normal on real code.

**After a week or two**, see what it did:

```bash
npm run mcp-report -- --project C:/path/to/your-abl-project
```

Add `--summary report-<name>.json --label <name>` to get a numbers-only file
you can send to whoever collects results (see [Combine the results](#3-combine-the-results)).

After changing the minifier or the server, run `npm run build-mcp` and restart
Claude Code. To unregister: `npm run mcp-remove -- C:/path/to/your-abl-project`.

## Running a trial

### 1. Build the zip

On branch `mcp-compact-read`, with everything committed:

```bash
npm install
npm run package-mcp
```

This creates `out/package/abl-compact-mcp-<version>.zip`. It holds one folder
that runs on its own with Node 18+:

| File | What it is |
|---|---|
| `server.js`, `tree-sitter.wasm`, `tree-sitter-abl.wasm` | the server |
| `report.js` | everyday report from the tester's Claude Code sessions |
| `ab-run.js`, `ab-analyze.js`, `ab-stats.js` | the A/B benchmark |
| `tasks.example.json` | example A/B tasks |
| `TESTING.md` | instructions for testers |
| `VERSION.txt` | server version + commit, also written into every summary |

The version ends in `-dirty` if the build had uncommitted changes. Don't send
those out: you won't be able to tell which code a summary came from.

### 2. Send it

Send the zip and ask testers to follow `TESTING.md`. In short:

1. Unzip it, then run
   `claude mcp add --scope local abl-compact -- node "<folder>/server.js"` in
   their project. This only affects them; nothing is committed.
2. Use Claude Code as usual for 1–2 weeks.
3. Run `report.js --summary` and send back `report-<name>.json`.
4. Optional: run the A/B test and send back `ab-<name>.json`.

Both summary files contain **numbers only**: no code, file names, paths, task
names or prompts.

### 3. Combine the results

Put the files you receive in one folder and run:

```bash
npm run mcp-combine -- path/to/summaries
```

It prints:

- **Everyday use, per tester:** sessions, adoption, fallback rate and how much
  files shrank. Then the same totals pooled by file type.
- **A/B, per tester:** cost-per-accepted-task savings and acceptance change,
  each with a 95% interval, and that tester's own verdict.
- **A/B, pooled:** the same analysis over every tester's tasks together, with
  one verdict.

If testers' own A/B results point in different directions, the effect depends
on the codebase; report that rather than only the pooled number.

## How the benefit is measured

### The metric

> **Cost per accepted task (CPT)** = total cost ÷ number of accepted runs
>
> **Savings** = 1 − CPT(with the tool) ÷ CPT(without)

Only the A/B test can measure this. It runs **the same tasks** in headless
Claude Code with and without the server, 3 times each, in throwaway git
worktrees:

- **Cost:** Claude Code's own `total_cost_usd` for each run, which includes
  input, cache, output and thinking.
- **Accepted:** the task's own check command (a compile, tests) exited 0.

A cheaper run that isn't accepted doesn't count as a saving.

**Intervals.** They come from a bootstrap that resamples **whole tasks**,
because runs of one task aren't independent.

**The decision rule** is fixed in advance; flags change it:

| Condition | Default | Flag |
|---|---|---|
| Even the pessimistic end of the savings interval is at least | 5% | `--min-savings` |
| Acceptance drops by at most (pessimistic end) | 2 points | `--max-accept-drop` |

It says **ADOPT** only if both hold.

### Why the everyday report isn't enough

The report compares sessions that used the tool with sessions that didn't.
Those sessions did different work, so their costs can't be compared fairly.
What the report does show:

- **Adoption:** does Claude actually use the tool?
- **Shrinkage:** how much smaller do files get, by file type?
- **Fallback rate:** how often does the file have to be sent unchanged?

Those explain an A/B result. They don't replace it.

## Development

```bash
npm run build-mcp                 # out/mcp/ only
npm run mcp-setup -- <dir>        # build + register for <dir>
npm run mcp-remove -- <dir>       # unregister
npm run mcp-report -- --project <dir>
npm run mcp-ab -- --repo <dir> --tasks tasks.json            # dry run
npm run mcp-ab-analyze -- --results <dir>/results.jsonl
```

To change the server's behaviour, bump `SERVER_VERSION` in
`src/mcp/server.ts`. Every log line and summary records it.

## Environment variables (server)

| Variable | Default | Meaning |
|---|---|---|
| `ABL_MCP_ROOT` | the folder Claude Code starts the server in | Base for relative paths and for the default log location. Absolute paths anywhere are accepted. |
| `ABL_MCP_LOG` | `.abl-mcp/usage.jsonl` under the root | Per-call log. `off` disables it. |
| `ABL_MCP_WASM` | `tree-sitter-abl.wasm` next to `server.js` | ABL grammar to use instead. |

## The server log

Each call appends one JSON line to `.abl-mcp/usage.jsonl`:

```json
{"version":"0.1.0","ts":"…","session":"…","file":"C:\\proj\\src\\order.p","ext":".p",
 "stripComments":false,"status":"compact","originalChars":5120,"returnedChars":4380,
 "estOriginalTokens":1280,"estReturnedTokens":1095,"ms":12}
```

`status` is `compact`, `fallback` (returned unchanged; `reason` says why) or
`error` (the file could not be read). The log stays on the tester's machine.
`report.js` turns it into numbers only.
