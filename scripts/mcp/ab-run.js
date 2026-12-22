#!/usr/bin/env node
/**
 * A/B benchmark for the abl-compact MCP server.
 *
 * Runs every task in tasks.json under two arms, several times each, with
 * headless Claude Code (`claude -p`):
 *   baseline  no MCP servers at all
 *   compact   only the abl-compact server
 * Everything else (model, prompt, tools, repository state) is identical.
 * Each run works in its own throwaway git worktree at the task's base commit.
 * After the run, the task's `accept` command decides whether the result is accepted.
 *
 * Results go to <out>/results.jsonl (one line per run); analyse them with
 * ab-analyze.js. Re-running with the same --out skips runs already done.
 *
 * Without --yes it only prints the plan: every run is billed.
 *
 * Usage:
 *   node ab-run.js --repo <abl repo> --tasks <tasks.json>
 *        [--out <dir>] [--runs 3] [--model claude-opus-5-5]
 *        [--server <path to server.js>] [--timeout-min 30]
 *        [--allowed-tools Read,Edit,Write,Glob,Grep] [--claude claude]
 *        [--seed 1] [--keep-worktrees] [--yes]
 *
 * tasks.json:
 *   [{ "id": "fix-order-total",
 *      "base": "<commit to start from; default HEAD>",
 *      "prompt": "<what the developer would type>",
 *      "accept": "<shell command run in the worktree; exit 0 = accepted>",
 *      "acceptTimeoutSec": 600,
 *      "expectFiles": ["src/order.p"] }]
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const ARMS = ["baseline", "compact"];
const COMPACT_TOOL = "mcp__abl-compact__abl_read_compact";

function fail(message) {
    console.error(`mcp-ab: ${message}`);
    process.exit(1);
}

function parseArgs(argv) {
    const options = {
        repo: undefined, tasks: undefined, out: undefined, runs: 3, model: "claude-opus-5-5",
        server: undefined, timeoutMin: 30, allowedTools: "Read,Edit,Write,Glob,Grep",
        claude: "claude", seed: 1, keepWorktrees: false, yes: false,
    };
    for (let i = 0; i < argv.length; i++) {
        const flag = argv[i];
        const take = () => {
            if (argv[i + 1] === undefined) {
                fail(`${flag} needs a value`);
            }
            return argv[++i];
        };
        switch (flag) {
            case "--repo": options.repo = path.resolve(take()); break;
            case "--tasks": options.tasks = path.resolve(take()); break;
            case "--out": options.out = path.resolve(take()); break;
            case "--runs": options.runs = Number(take()); break;
            case "--model": options.model = take(); break;
            case "--server": options.server = path.resolve(take()); break;
            case "--timeout-min": options.timeoutMin = Number(take()); break;
            case "--allowed-tools": options.allowedTools = take(); break;
            case "--claude": options.claude = take(); break;
            case "--seed": options.seed = Number(take()); break;
            case "--keep-worktrees": options.keepWorktrees = true; break;
            case "--yes": options.yes = true; break;
            case "--help": case "-h":
                console.log(fs.readFileSync(__filename, "utf8").split("*/")[0]);
                process.exit(0);
                break;
            default: fail(`unknown option ${flag}`);
        }
    }
    if (!options.repo || !options.tasks) {
        fail("--repo and --tasks are required (see --help)");
    }
    if (!Number.isInteger(options.runs) || options.runs < 1) {
        fail("--runs must be a positive whole number");
    }
    options.out ??= path.resolve("mcp-ab-results", new Date().toISOString().slice(0, 10));
    // In the zip, server.js sits next to this script; in the repository it is in out/mcp.
    options.server ??= [
        process.env.ABL_COMPACT_MCP && path.join(process.env.ABL_COMPACT_MCP, "server.js"),
        path.join(__dirname, "server.js"),
        path.resolve(__dirname, "..", "..", "out", "mcp", "server.js"),
    ].find((candidate) => candidate && fs.existsSync(candidate)) || path.join(__dirname, "server.js");
    return options;
}

function loadTasks(file) {
    const tasks = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(tasks) || tasks.length === 0) {
        fail(`${file} must be a non-empty JSON array`);
    }
    const ids = new Set();
    for (const task of tasks) {
        if (!task.id || !task.prompt) {
            fail(`every task needs "id" and "prompt": ${JSON.stringify(task).slice(0, 120)}`);
        }
        if (!/^[A-Za-z0-9._-]+$/.test(task.id)) {
            fail(`task id "${task.id}" may only use letters, digits, '.', '_' and '-'`);
        }
        if (ids.has(task.id)) {
            fail(`duplicate task id "${task.id}"`);
        }
        ids.add(task.id);
    }
    return tasks;
}

/** Seeded shuffle, so arms are interleaved over time but the order is reproducible. */
function shuffle(items, seed) {
    let state = seed >>> 0;
    const random = () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
}

function git(cwd, args, allowFailure = false) {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    if (result.status !== 0 && !allowFailure) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.error}`);
    }
    return result.stdout;
}

/** On Windows `claude` may be a .cmd shim, which needs a shell; quote every argument for it. */
function runClaude(options, args, input, cwd, timeoutMs) {
    const settings = { cwd, input, encoding: "utf8", timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024 };
    if (process.platform !== "win32") {
        return spawnSync(options.claude, args, settings);
    }
    const command = [options.claude, ...args].map((arg) => `"${arg.replace(/"/g, '\\"')}"`).join(" ");
    return spawnSync(command, { ...settings, shell: true });
}

function mcpConfig(arm, options, worktree, logFile) {
    if (arm === "baseline") {
        return { mcpServers: {} };
    }
    return {
        mcpServers: {
            "abl-compact": {
                command: process.execPath,
                args: [options.server],
                env: { ABL_MCP_ROOT: worktree, ABL_MCP_LOG: logFile },
            },
        },
    };
}

function countLines(file) {
    return fs.existsSync(file)
        ? fs.readFileSync(file, "utf8").split(/\r?\n/).filter((line) => line.trim()).length
        : 0;
}

function runJob(job, options, dirs) {
    const { task, arm, run, key } = job;
    const started = new Date();
    const worktree = path.join(os.tmpdir(), `abl-ab-${crypto.randomBytes(4).toString("hex")}`);
    const base = task.base || "HEAD";
    const logFile = path.join(dirs.mcpLogs, `${key}.jsonl`);
    const row = { key, task: task.id, arm, run, base, model: options.model, startedAt: started.toISOString() };

    try {
        const baseCommit = git(options.repo, ["rev-parse", `${base}^{commit}`]).trim();
        row.baseCommit = baseCommit;
        git(options.repo, ["worktree", "add", "--detach", worktree, baseCommit]);

        const configFile = path.join(dirs.configs, `${key}.json`);
        fs.writeFileSync(configFile, JSON.stringify(mcpConfig(arm, options, worktree, logFile), null, 2));
        const allowed = arm === "compact"
            ? `${options.allowedTools},${COMPACT_TOOL}`
            : options.allowedTools;

        const result = runClaude(options, [
            "-p", "--output-format", "json",
            "--model", options.model,
            "--mcp-config", configFile, "--strict-mcp-config",
            "--permission-mode", "acceptEdits",
            "--allowedTools", allowed,
        ], task.prompt, worktree, options.timeoutMin * 60000);

        fs.writeFileSync(path.join(dirs.raw, `${key}.json`), result.stdout || "");
        if (result.error || result.status !== 0) {
            row.claudeError = String(result.error || `exit ${result.status}: ${(result.stderr || "").slice(-2000)}`);
        }
        let output;
        try {
            output = JSON.parse(result.stdout);
        } catch {
            row.claudeError ??= "could not parse claude -p JSON output";
        }
        if (output) {
            row.isError = !!output.is_error;
            row.subtype = output.subtype;
            row.costUsd = output.total_cost_usd;
            row.usage = output.usage;
            row.numTurns = output.num_turns;
            row.durationMs = output.duration_ms;
            row.sessionId = output.session_id;
        }
        row.compactCalls = countLines(logFile);

        git(worktree, ["add", "-A"]);
        const diff = git(worktree, ["diff", "--cached", baseCommit]);
        fs.writeFileSync(path.join(dirs.diffs, `${key}.diff`), diff);
        row.changedFiles = git(worktree, ["diff", "--cached", "--name-only", baseCommit])
            .split(/\r?\n/).filter(Boolean);
        if (Array.isArray(task.expectFiles)) {
            const changed = new Set(row.changedFiles.map((file) => file.replace(/\\/g, "/")));
            row.expectedFilesTouched = task.expectFiles.every((file) => changed.has(file.replace(/\\/g, "/")));
        }

        if (task.accept) {
            const accept = spawnSync(task.accept, {
                cwd: worktree, shell: true, encoding: "utf8",
                timeout: (task.acceptTimeoutSec || 600) * 1000,
                env: { ...process.env, ABL_AB_WORKTREE: worktree, ABL_AB_TASK: task.id, ABL_AB_ARM: arm },
                maxBuffer: 64 * 1024 * 1024,
            });
            row.acceptExit = accept.status;
            fs.writeFileSync(path.join(dirs.accept, `${key}.log`),
                `${accept.stdout || ""}\n${accept.stderr || ""}\n${accept.error || ""}`);
            row.accepted = accept.status === 0 && !row.claudeError && !row.isError &&
                row.expectedFilesTouched !== false;
        } else {
            // No check: only a clean finish with some change counts. Review the diffs.
            row.accepted = !row.claudeError && !row.isError && row.changedFiles.length > 0 &&
                row.expectedFilesTouched !== false;
            row.acceptUnverified = true;
        }
    } catch (error) {
        row.harnessError = error instanceof Error ? error.message : String(error);
    } finally {
        row.finishedAt = new Date().toISOString();
        if (!options.keepWorktrees) {
            git(options.repo, ["worktree", "remove", "--force", worktree], true);
        }
    }
    return row;
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const tasks = loadTasks(options.tasks);
    if (!fs.existsSync(options.server)) {
        fail(`MCP server not found at ${options.server}; run npm run build-mcp or pass --server`);
    }
    git(options.repo, ["rev-parse", "--git-dir"]);

    const dirs = {
        out: options.out,
        raw: path.join(options.out, "raw"),
        diffs: path.join(options.out, "diffs"),
        accept: path.join(options.out, "accept"),
        configs: path.join(options.out, "configs"),
        mcpLogs: path.join(options.out, "mcp-logs"),
    };
    const resultsFile = path.join(options.out, "results.jsonl");
    const done = new Set(fs.existsSync(resultsFile)
        ? fs.readFileSync(resultsFile, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
            .filter((row) => !row.harnessError).map((row) => row.key)
        : []);

    const jobs = shuffle(tasks.flatMap((task) => ARMS.flatMap((arm) =>
        Array.from({ length: options.runs }, (_, index) => ({
            task, arm, run: index + 1, key: `${task.id}__${arm}__${index + 1}`,
        })))), options.seed);
    const pending = jobs.filter((job) => !done.has(job.key));

    console.log(`Repo:    ${options.repo}`);
    console.log(`Tasks:   ${tasks.length} x ${ARMS.length} arms x ${options.runs} runs = ${jobs.length} runs (${pending.length} still to do)`);
    console.log(`Model:   ${options.model}`);
    console.log(`Server:  ${options.server}`);
    console.log(`Tools:   ${options.allowedTools} (+ ${COMPACT_TOOL} in the compact arm)`);
    console.log(`Output:  ${options.out}`);
    if (!options.yes) {
        console.log("\nDry run: nothing was started. Every run is billed; add --yes to run.");
        console.log("Tip: try one task with --runs 1 first to see the cost per run.");
        return;
    }

    Object.values(dirs).forEach((dir) => fs.mkdirSync(dir, { recursive: true }));
    let spent = 0;
    pending.forEach((job, index) => {
        process.stdout.write(`[${index + 1}/${pending.length}] ${job.key} ... `);
        const row = runJob(job, options, dirs);
        fs.appendFileSync(resultsFile, JSON.stringify(row) + "\n");
        spent += row.costUsd || 0;
        const status = row.harnessError ? `HARNESS ERROR: ${row.harnessError}`
            : row.claudeError ? `CLAUDE ERROR: ${row.claudeError.slice(0, 200)}`
            : `${row.accepted ? "accepted" : "rejected"}, $${(row.costUsd || 0).toFixed(3)}, ${row.numTurns} turns, ${row.compactCalls} compact reads`;
        console.log(`${status} (total $${spent.toFixed(2)})`);
    });
    const analyze = path.join(__dirname, "ab-analyze.js");
    console.log(`\nDone. Analyse with: node "${analyze}" --results "${resultsFile}" --summary ab-summary.json`);
}

main();
