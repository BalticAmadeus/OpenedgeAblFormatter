#!/usr/bin/env node
/**
 * Everyday report for the abl-compact MCP server.
 *
 * Reads Claude Code session transcripts (~/.claude/projects/<project>/*.jsonl)
 * and the server's .abl-mcp/usage.jsonl, and prints:
 *   - adoption: how many ABL file reads went through abl_read_compact vs Read
 *   - what the tool saved per call, and how often it fell back
 *   - estimated cost per session, for sessions that used the tool and those that did not
 *
 * This shows whether the tool is used and safe. It does NOT prove a saving:
 * sessions do different work, so their costs are not comparable. Use the A/B
 * benchmark (ab-run.js / ab-analyze.js) for that. See MCP.md.
 *
 * Usage:
 *   node scripts/mcp/report.js [--project <dir>]... [--transcripts <dir>]...
 *        [--log <usage.jsonl>]... [--since YYYY-MM-DD] [--until YYYY-MM-DD]
 *        [--csv <sessions.csv>] [--summary <report-summary.json>] [--label <name>]
 *        [--prices <prices.json>]
 *
 * --summary writes the figures as JSON with numbers only: no file names, paths,
 * prompts or code. That file is what testers send back.
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const ABL_EXTENSIONS = new Set([".p", ".w", ".i", ".cls"]);
const COMPACT_TOOL_SUFFIX = "__abl_read_compact";

/**
 * List prices in USD per million tokens. Cache writes are billed at 1.25x input
 * (5-minute) and 2x input (1-hour). Override with --prices if these are out of date.
 */
const DEFAULT_PRICES = {
    "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
    "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
    "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
    "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
    "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5 },
    "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5 },
    "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
    "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
    "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
    "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
    "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
};

function parseArgs(argv) {
    const options = {
        project: [], transcripts: [], log: [], since: undefined, until: undefined,
        csv: undefined, summary: undefined, label: undefined, prices: undefined,
    };
    for (let i = 0; i < argv.length; i++) {
        const flag = argv[i];
        const value = argv[i + 1];
        const take = () => {
            if (value === undefined) {
                fail(`${flag} needs a value`);
            }
            i++;
            return value;
        };
        switch (flag) {
            case "--project": options.project.push(take()); break;
            case "--transcripts": options.transcripts.push(take()); break;
            case "--log": options.log.push(take()); break;
            case "--since": options.since = new Date(take()); break;
            case "--until": options.until = new Date(take()); break;
            case "--csv": options.csv = take(); break;
            case "--summary": options.summary = take(); break;
            case "--label": options.label = take(); break;
            case "--prices": options.prices = take(); break;
            case "--help": case "-h":
                console.log(fs.readFileSync(__filename, "utf8").split("*/")[0]);
                process.exit(0);
                break;
            default: fail(`unknown option ${flag}`);
        }
    }
    if (options.project.length === 0 && options.transcripts.length === 0) {
        options.project.push(process.cwd());
    }
    return options;
}

function fail(message) {
    console.error(`mcp-report: ${message}`);
    process.exit(1);
}

function claudeHome() {
    return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
}

/** Claude Code stores a project's transcripts under its path with every non-alphanumeric character turned into '-'. */
function transcriptDirFor(projectDir) {
    const slug = path.resolve(projectDir).replace(/[^a-zA-Z0-9]/g, "-").toLowerCase();
    const root = path.join(claudeHome(), "projects");
    const match = fs.existsSync(root) && fs.readdirSync(root).find((name) => name.toLowerCase() === slug);
    if (!match) {
        fail(`no Claude Code transcripts for ${projectDir} under ${root}`);
    }
    return path.join(root, match);
}

function listJsonl(dir) {
    const files = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...listJsonl(full));
        } else if (entry.name.endsWith(".jsonl")) {
            files.push(full);
        }
    }
    return files;
}

function readJsonl(file) {
    const rows = [];
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
        if (!line.trim()) {
            continue;
        }
        try {
            rows.push(JSON.parse(line));
        } catch {
            // A session still being written can end in a partial line.
        }
    }
    return rows;
}

function priceFor(model, prices) {
    if (!model) {
        return undefined;
    }
    const keys = Object.keys(prices).sort((a, b) => b.length - a.length);
    const key = keys.find((candidate) => model.startsWith(candidate));
    return key ? prices[key] : undefined;
}

function costOf(usage, price) {
    const cacheCreation = usage.cache_creation || {};
    const write1h = cacheCreation.ephemeral_1h_input_tokens || 0;
    const write5m = cacheCreation.ephemeral_5m_input_tokens ??
        Math.max(0, (usage.cache_creation_input_tokens || 0) - write1h);
    return ((usage.input_tokens || 0) * price.input +
        write5m * price.input * 1.25 +
        write1h * price.input * 2 +
        (usage.cache_read_input_tokens || 0) * price.cacheRead +
        (usage.output_tokens || 0) * price.output) / 1e6;
}

function newSession(id) {
    return {
        id, cwd: "", first: undefined, last: undefined, models: new Set(),
        requests: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0,
        cost: 0, unpricedRequests: 0, compactCalls: 0, ablReads: 0,
    };
}

function collectSessions(files, options, prices) {
    const sessions = new Map();
    const seenMessages = new Set();
    for (const file of files) {
        for (const row of readJsonl(file)) {
            if (row.type !== "assistant" || !row.message || !row.sessionId) {
                continue;
            }
            const when = row.timestamp ? new Date(row.timestamp) : undefined;
            if (when && ((options.since && when < options.since) || (options.until && when >= options.until))) {
                continue;
            }
            const session = sessions.get(row.sessionId) || newSession(row.sessionId);
            sessions.set(row.sessionId, session);
            session.cwd ||= row.cwd || "";
            if (when) {
                session.first = !session.first || when < session.first ? when : session.first;
                session.last = !session.last || when > session.last ? when : session.last;
            }

            for (const block of row.message.content || []) {
                if (block.type !== "tool_use") {
                    continue;
                }
                if (block.name.endsWith(COMPACT_TOOL_SUFFIX)) {
                    session.compactCalls++;
                } else if (block.name === "Read" && block.input &&
                    ABL_EXTENSIONS.has(path.extname(String(block.input.file_path || "")).toLowerCase())) {
                    session.ablReads++;
                }
            }

            // One API response is written as several rows sharing message.id; count it once.
            const messageKey = `${row.sessionId}:${row.message.id || row.uuid}`;
            const usage = row.message.usage;
            if (!usage || seenMessages.has(messageKey) || row.message.model === "<synthetic>") {
                continue;
            }
            seenMessages.add(messageKey);
            session.requests++;
            session.models.add(row.message.model);
            session.input += usage.input_tokens || 0;
            session.cacheWrite += usage.cache_creation_input_tokens || 0;
            session.cacheRead += usage.cache_read_input_tokens || 0;
            session.output += usage.output_tokens || 0;
            const price = priceFor(row.message.model, prices);
            if (price) {
                session.cost += costOf(usage, price);
            } else {
                session.unpricedRequests++;
            }
        }
    }
    return [...sessions.values()].filter((session) => session.requests > 0);
}

function median(values) {
    if (values.length === 0) {
        return NaN;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : NaN;
}

const money = (value) => Number.isFinite(value) ? `$${value.toFixed(2)}` : "-";
const count = (value) => Number.isFinite(value) ? Math.round(value).toLocaleString("en-US") : "-";
const percent = (value) => Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "-";

function isoWeek(date) {
    const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const weekday = day.getUTCDay() || 7;
    day.setUTCDate(day.getUTCDate() + 4 - weekday);
    const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
    const week = Math.ceil(((day - yearStart) / 86400000 + 1) / 7);
    return `${day.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function printTable(headers, rows) {
    const widths = headers.map((header, column) =>
        Math.max(header.length, ...rows.map((row) => String(row[column]).length)));
    const line = (cells) => cells.map((cell, column) =>
        column === 0 ? String(cell).padEnd(widths[column]) : String(cell).padStart(widths[column])).join("  ");
    console.log(line(headers));
    console.log(widths.map((width) => "-".repeat(width)).join("  "));
    rows.forEach((row) => console.log(line(row)));
}

function sessionReport(sessions) {
    console.log(`\nSESSIONS (${sessions.length})`);
    const groups = [
        ["used abl_read_compact", sessions.filter((session) => session.compactCalls > 0)],
        ["did not use it", sessions.filter((session) => session.compactCalls === 0)],
    ];
    printTable(
        ["group", "sessions", "median cost", "mean cost", "median requests", "median output tok", "ABL reads (compact/Read)"],
        groups.map(([name, group]) => [
            name, group.length,
            money(median(group.map((session) => session.cost))),
            money(mean(group.map((session) => session.cost))),
            count(median(group.map((session) => session.requests))),
            count(median(group.map((session) => session.output))),
            `${group.reduce((sum, session) => sum + session.compactCalls, 0)}/${group.reduce((sum, session) => sum + session.ablReads, 0)}`,
        ])
    );

    const compact = sessions.reduce((sum, session) => sum + session.compactCalls, 0);
    const reads = sessions.reduce((sum, session) => sum + session.ablReads, 0);
    console.log(`\nAdoption: ${percent(compact / (compact + reads))} of ABL file reads went through abl_read_compact (${compact} compact, ${reads} Read).`);
    console.log("Read is expected before every edit, so adoption well below 100% is normal.");

    const weeks = new Map();
    for (const session of sessions) {
        const week = session.first ? isoWeek(session.first) : "unknown";
        weeks.set(week, [...(weeks.get(week) || []), session]);
    }
    console.log("\nBY WEEK");
    printTable(
        ["week", "sessions", "used tool", "median cost", "total cost"],
        [...weeks.entries()].sort().map(([week, group]) => [
            week, group.length,
            percent(group.filter((session) => session.compactCalls > 0).length / group.length),
            money(median(group.map((session) => session.cost))),
            money(group.reduce((sum, session) => sum + session.cost, 0)),
        ])
    );

    const unpriced = sessions.reduce((sum, session) => sum + session.unpricedRequests, 0);
    if (unpriced > 0) {
        console.log(`\nNote: ${unpriced} requests used a model with no price in the table and are not in the costs. Use --prices.`);
    }
}

function serverLogReport(entries) {
    if (entries.length === 0) {
        console.log("\nSERVER LOG: no entries (pass --log <path to .abl-mcp/usage.jsonl>).");
        return;
    }
    console.log(`\nSERVER LOG (${entries.length} calls)`);
    const byExtension = new Map();
    for (const entry of entries) {
        const key = entry.ext || "(none)";
        byExtension.set(key, [...(byExtension.get(key) || []), entry]);
    }
    const row = (name, group) => {
        const ok = group.filter((entry) => entry.status !== "error");
        const original = ok.reduce((sum, entry) => sum + entry.originalChars, 0);
        const returned = ok.reduce((sum, entry) => sum + entry.returnedChars, 0);
        const compacted = ok.filter((entry) => entry.status === "compact");
        const compactOriginal = compacted.reduce((sum, entry) => sum + entry.originalChars, 0);
        const compactReturned = compacted.reduce((sum, entry) => sum + entry.returnedChars, 0);
        return [
            name, group.length,
            percent(group.filter((entry) => entry.status === "fallback").length / group.length),
            group.filter((entry) => entry.status === "error").length,
            percent(1 - compactReturned / compactOriginal),
            percent(1 - returned / original),
            count((original - returned) / 4),
        ];
    };
    printTable(
        ["ext", "calls", "fallback", "errors", "saved (compacted files)", "saved (all calls)", "est. tokens saved"],
        [...[...byExtension.entries()].sort().map(([ext, group]) => row(ext, group)), row("ALL", entries)]
    );
    const reasons = fallbackReasons(entries);
    if (Object.keys(reasons).length > 0) {
        console.log("\nFallback reasons:");
        Object.entries(reasons).sort((a, b) => b[1] - a[1])
            .forEach(([reason, number]) => console.log(`  ${number}  ${reason}`));
    }
    console.log("Token figures here are characters / 4: a rough size estimate, not billed tokens.");
}

/** Fallback reasons as fixed categories, so nothing from the code or file name is kept. */
function fallbackReasons(entries) {
    const reasons = {};
    for (const entry of entries.filter((item) => item.status === "fallback")) {
        const text = String(entry.reason || "");
        const category = /parse error/i.test(text) ? "parse error"
            : /mismatch/i.test(text) ? "syntax tree mismatch after minifying"
            : "other";
        reasons[category] = (reasons[category] || 0) + 1;
    }
    return reasons;
}

function sessionGroupSummary(group) {
    return {
        sessions: group.length,
        medianCost: median(group.map((session) => session.cost)),
        meanCost: mean(group.map((session) => session.cost)),
        totalCost: group.reduce((sum, session) => sum + session.cost, 0),
        medianRequests: median(group.map((session) => session.requests)),
        medianOutputTokens: median(group.map((session) => session.output)),
        compactCalls: group.reduce((sum, session) => sum + session.compactCalls, 0),
        ablReads: group.reduce((sum, session) => sum + session.ablReads, 0),
    };
}

/** Version of the package these scripts came from (VERSION.txt in the zip), or "dev". */
function packageVersion() {
    const file = path.join(__dirname, "VERSION.txt");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split(/\r?\n/)[0] : "dev";
}

/** Numbers only: no file names, paths, prompts or code. */
function buildSummary(sessions, entries, options) {
    const times = sessions.flatMap((session) => [session.first, session.last]).filter(Boolean);
    const weeks = new Map();
    for (const session of sessions) {
        const week = session.first ? isoWeek(session.first) : "unknown";
        weeks.set(week, [...(weeks.get(week) || []), session]);
    }
    const byExtension = {};
    for (const entry of entries) {
        const ext = ABL_EXTENSIONS.has(entry.ext) ? entry.ext : "other";
        const bucket = byExtension[ext] ||= {
            calls: 0, compact: 0, fallback: 0, errors: 0,
            originalChars: 0, returnedChars: 0, compactOriginalChars: 0, compactReturnedChars: 0,
        };
        bucket.calls++;
        if (entry.status === "error") {
            bucket.errors++;
            continue;
        }
        bucket[entry.status === "compact" ? "compact" : "fallback"]++;
        bucket.originalChars += entry.originalChars;
        bucket.returnedChars += entry.returnedChars;
        if (entry.status === "compact") {
            bucket.compactOriginalChars += entry.originalChars;
            bucket.compactReturnedChars += entry.returnedChars;
        }
    }
    return {
        kind: "abl-compact-report-summary",
        schema: 1,
        packageVersion: packageVersion(),
        serverVersions: [...new Set(entries.map((entry) => entry.version || "0.1.0"))],
        label: options.label || null,
        createdAt: new Date().toISOString(),
        period: {
            from: times.length ? new Date(Math.min(...times)).toISOString() : null,
            to: times.length ? new Date(Math.max(...times)).toISOString() : null,
        },
        models: [...new Set(sessions.flatMap((session) => [...session.models]))],
        sessions: {
            total: sessions.length,
            usedTool: sessionGroupSummary(sessions.filter((session) => session.compactCalls > 0)),
            didNotUseTool: sessionGroupSummary(sessions.filter((session) => session.compactCalls === 0)),
        },
        weeks: [...weeks.entries()].sort().map(([week, group]) => ({
            week,
            sessions: group.length,
            sessionsUsingTool: group.filter((session) => session.compactCalls > 0).length,
            medianCost: median(group.map((session) => session.cost)),
            totalCost: group.reduce((sum, session) => sum + session.cost, 0),
        })),
        serverLog: {
            calls: entries.length,
            stripCommentsCalls: entries.filter((entry) => entry.stripComments).length,
            byExtension,
            fallbackReasons: fallbackReasons(entries),
        },
    };
}

function writeCsv(file, sessions) {
    const header = ["session", "cwd", "first", "last", "models", "requests", "input", "cache_write", "cache_read", "output", "est_cost_usd", "compact_calls", "abl_reads"];
    const quote = (value) => `"${String(value).replace(/"/g, '""')}"`;
    const lines = sessions.map((session) => [
        session.id, session.cwd, session.first?.toISOString() || "", session.last?.toISOString() || "",
        [...session.models].join(" "), session.requests, session.input, session.cacheWrite,
        session.cacheRead, session.output, session.cost.toFixed(4), session.compactCalls, session.ablReads,
    ].map(quote).join(","));
    fs.writeFileSync(file, [header.join(","), ...lines].join("\n") + "\n");
    console.log(`\nWrote ${sessions.length} sessions to ${file}`);
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const prices = options.prices
        ? { ...DEFAULT_PRICES, ...JSON.parse(fs.readFileSync(options.prices, "utf8")) }
        : DEFAULT_PRICES;

    const dirs = [...options.project.map(transcriptDirFor), ...options.transcripts];
    const files = dirs.flatMap(listJsonl);
    const sessions = collectSessions(files, options, prices);

    const logs = options.log.length > 0 ? options.log : options.project
        .map((project) => path.join(project, ".abl-mcp", "usage.jsonl"))
        .filter((file) => fs.existsSync(file));

    console.log("ABL compact MCP report");
    console.log(`Transcripts: ${dirs.join(", ")}`);
    console.log("Costs are list-price estimates from token counts in the transcripts.");
    sessionReport(sessions);
    const entries = logs.flatMap((file) => readJsonl(file));
    serverLogReport(entries);
    console.log("\nThis report shows use and safety, not savings: sessions do different work.");
    console.log("Compare costs with the A/B benchmark (ab-run.js).");
    if (options.csv) {
        writeCsv(options.csv, sessions);
    }
    if (options.summary) {
        fs.writeFileSync(options.summary, JSON.stringify(buildSummary(sessions, entries, options), null, 2) + "\n");
        console.log(`\nWrote ${options.summary} (numbers only: no file names, paths, prompts or code).`);
    }
}

main();
