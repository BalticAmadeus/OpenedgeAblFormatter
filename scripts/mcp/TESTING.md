# Testing the ABL compact-read tool

Thanks for helping test this. It's a small add-on for Claude Code that should
make it cheaper to work on ABL code. We want to know whether it really does,
on real codebases like yours.

**What it does.** It gives Claude Code one extra tool, `abl_read_compact`.
When Claude reads an ABL file only to understand it, the tool sends it the file
without indentation and extra spaces, so it costs fewer tokens.

- **Same code:** it checks that the compact file is the same code (the same
  syntax tree). If it can't verify that, it sends the original file.
- **Edits unchanged:** before editing a file, Claude still reads it normally,
  so edits work as before.
- **Read-only, and your code stays local:** it never changes your files and
  sends nothing anywhere itself.

**What we ask.** About 10 minutes of setup, then use Claude Code as usual for
1–2 weeks, then run one command and send us a small file. There's also an
optional, more rigorous test (Part 4) if you have time.

## What you need

- Claude Code, which you already use
- **Node.js 18 or later** (`node --version`)
- an ABL project in a git repository

## Part 1: Set up (about 10 minutes)

**1. Unzip** the package somewhere permanent, for example `C:\tools\abl-compact-mcp\`.
The folder holds `server.js`, two `.wasm` files and the scripts used below.

**2. Add the tool to your project.** In a terminal, in your project's root
folder, run:

```
claude mcp add --scope local abl-compact -- node "C:/tools/abl-compact-mcp/server.js"
```

`--scope local` means it applies only to you, in this project. Nothing is
committed, and your colleagues aren't affected.

**3. Keep its log out of git.** The tool writes a log to `.abl-mcp/` in your
project. Add that folder to your *local* ignore list, which isn't committed:

```
echo .abl-mcp/>> .git/info/exclude
```

**4. Check it works.** Start Claude Code in the project and type `/mcp`.
`abl-compact` should show as connected.

**5. Note today's date.** You'll need it in Part 3.

## Part 2: Use Claude Code as usual (1–2 weeks)

Don't change anything about how you work. Claude decides when to use the tool.
You'll sometimes see `abl_read_compact` in its tool calls.

If Claude never uses it, add these lines to a file named `CLAUDE.local.md` in
the project root. It's personal and not committed.

```markdown
Use the abl_read_compact tool to read ABL files you only need for context.
Read a file with the normal Read tool before you edit it.
```

If anything looks wrong, tell us. Examples: a compact file that looks broken,
or Claude struggling where it normally wouldn't. To switch the tool off at
any time:

```
claude mcp remove --scope local abl-compact
```

## Part 3: Make the report and send it (5 minutes)

In a terminal, run this. Use your own project path, today's date for
`--until`, and a start date **two weeks before you installed the tool** for
`--since`, so the report also covers your normal use before it:

```
node "C:/tools/abl-compact-mcp/report.js" --project "C:/work/my-abl-project" --since 2027-01-04 --until 2027-02-01 --summary report-yourname.json --label yourname
```

`--project` must be the folder you start Claude Code in.

It prints a report and writes `report-yourname.json`. **Send us that file.**

**What's in the file:** only numbers. Session counts, estimated costs, how
often the tool was used, how much it shrank files by file type, and how often
it fell back to the original file.

**What's not in it:** no code, file names, paths, prompts or conversation
text. Open it in an editor and check before sending.

## Part 4 (optional): The A/B test

This is the test that can show real savings. It runs **the same tasks** twice
in headless Claude Code, once with the tool and once without, and compares the
**cost per accepted task**. A cheaper run doesn't count as a saving unless its
result is accepted.

**Only do this if all of these apply:**

- You can pick **20 or more past changes** from your repository's history:
  bug fixes or small features that each touched one to a few files.
- There's a command that checks a result automatically without anyone
  watching, for example a compile (PCT, `prowin -b`) and/or ABLUnit tests. It
  must exit with code 0 when the result is good.
- You're fine using about **$50–150 of Claude usage**. The runs use your
  Claude Code login. Check with your manager if unsure.

### Step 1: Write the tasks

Copy `tasks.example.json` and fill in one entry per past change:

| Field | What to put |
|---|---|
| `id` | a short name with no spaces, e.g. `order-rounding` |
| `base` | the commit **before** the change: `<commit id>^` |
| `prompt` | what you'd type to Claude for that change, e.g. the ticket text. Don't describe the solution. |
| `accept` | command that exits 0 when the result is good. It runs from the root of a temporary copy of your repository; on Windows it runs in `cmd`. |
| `expectFiles` | optional: files the change must touch |

### Step 2: Check the plan

This prints the plan and doesn't start anything:

```
node "C:/tools/abl-compact-mcp/ab-run.js" --repo "C:/work/my-abl-project" --tasks tasks.json --out ab-results
```

### Step 3: Try one task

Put one task in `one-task.json`, then run:

```
node "C:/tools/abl-compact-mcp/ab-run.js" --repo "C:/work/my-abl-project" --tasks one-task.json --runs 1 --out ab-try --yes
```

This shows the cost of a run and checks that your `accept` command works. Look
at `ab-try/accept/` and `ab-try/diffs/`.

### Step 4: Run everything

Each task runs 3 times with and 3 times without the tool:

```
node "C:/tools/abl-compact-mcp/ab-run.js" --repo "C:/work/my-abl-project" --tasks tasks.json --out ab-results --yes
```

It takes a while; you can stop it and run the same command again later, and it
continues where it stopped. Each run uses a temporary git worktree, so your
working copy is never touched.

### Step 5: Analyse and send

```
node "C:/tools/abl-compact-mcp/ab-analyze.js" --results ab-results/results.jsonl --summary ab-yourname.json --label yourname
```

It prints the result, including an ADOPT / DO NOT ADOPT verdict for your
codebase. **Send us `ab-yourname.json`.** Like the report, it holds only
numbers: no task names, prompts, file names or code.

If you look at the diffs in `ab-results/diffs/` and disagree with a verdict,
write a `reviews.csv`:

```
key,accepted
order-rounding__compact__2,0
```

Then run the analysis again with `--reviews reviews.csv`.

## Troubleshooting

- **`/mcp` shows the tool as failed:**
  - check `node --version` is 18 or later;
  - use forward slashes in the path;
  - check that `server.js` is where the command says.
- **The report finds no sessions:** `--project` must be exactly the folder you
  start Claude Code in.
- **Many fallbacks:** fine. A file the parser can't fully read is sent
  unchanged. The report shows how often it happens, which is useful for us.
- **Anything else:** send us the error text.
