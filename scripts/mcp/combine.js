#!/usr/bin/env node
/**
 * Combine the summary files testers send back.
 *
 * Accepts any mix of report summaries (report.js --summary) and A/B summaries
 * (ab-analyze.js --summary), as files or folders containing them.
 *
 * Prints:
 *   - per tester: adoption, fallback rate and size reduction from the report;
 *     A/B savings and acceptance with intervals, if they ran it
 *   - pooled: the same A/B analysis over every tester's tasks together, and
 *     total size reduction per file type
 *
 * Usage:
 *   node scripts/mcp/combine.js <file or folder>... [--min-savings 0.05]
 *        [--max-accept-drop 0.02] [--resamples 10000] [--seed 1]
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { analyse, printAnalysis, pct, pts } = require("./ab-stats");

function fail(message) {
    console.error(`combine: ${message}`);
    process.exit(1);
}

function parseArgs(argv) {
    const options = { inputs: [], minSavings: 0.05, maxAcceptDrop: 0.02, resamples: 10000, seed: 1 };
    for (let i = 0; i < argv.length; i++) {
        const flag = argv[i];
        const take = () => {
            if (argv[i + 1] === undefined) {
                fail(`${flag} needs a value`);
            }
            return argv[++i];
        };
        switch (flag) {
            case "--min-savings": options.minSavings = Number(take()); break;
            case "--max-accept-drop": options.maxAcceptDrop = Number(take()); break;
            case "--resamples": options.resamples = Number(take()); break;
            case "--seed": options.seed = Number(take()); break;
            case "--help": case "-h":
                console.log(fs.readFileSync(__filename, "utf8").split("*/")[0]);
                process.exit(0);
                break;
            default:
                if (flag.startsWith("--")) {
                    fail(`unknown option ${flag}`);
                }
                options.inputs.push(flag);
        }
    }
    if (options.inputs.length === 0) {
        fail("give at least one summary file or folder (see --help)");
    }
    return options;
}

function loadSummaries(inputs) {
    const files = inputs.flatMap((input) => fs.statSync(input).isDirectory()
        ? fs.readdirSync(input).filter((name) => name.endsWith(".json")).map((name) => path.join(input, name))
        : [input]);
    const summaries = [];
    for (const file of files) {
        let data;
        try {
            data = JSON.parse(fs.readFileSync(file, "utf8"));
        } catch {
            console.error(`skipping ${file}: not valid JSON`);
            continue;
        }
        if (data.kind === "abl-compact-report-summary" || data.kind === "abl-compact-ab-summary") {
            data.name = data.label || path.basename(file, ".json");
            summaries.push(data);
        } else {
            console.error(`skipping ${file}: not a summary file`);
        }
    }
    return summaries;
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

function sumExtensions(summaries) {
    const totals = {};
    for (const summary of summaries) {
        for (const [ext, bucket] of Object.entries(summary.serverLog.byExtension)) {
            const total = totals[ext] ||= {};
            for (const [key, value] of Object.entries(bucket)) {
                total[key] = (total[key] || 0) + value;
            }
        }
    }
    return totals;
}

function reportSection(reports) {
    if (reports.length === 0) {
        return;
    }
    console.log(`\nEVERYDAY USE (${reports.length} report summaries)`);
    printTable(
        ["tester", "period", "sessions", "used tool", "adoption", "calls", "fallback", "smaller (compacted)", "smaller (all calls)"],
        reports.map((report) => {
            const all = Object.values(report.serverLog.byExtension).reduce((sum, bucket) => {
                Object.entries(bucket).forEach(([key, value]) => { sum[key] = (sum[key] || 0) + value; });
                return sum;
            }, {});
            const compact = report.sessions.usedTool.compactCalls + report.sessions.didNotUseTool.compactCalls;
            const reads = report.sessions.usedTool.ablReads + report.sessions.didNotUseTool.ablReads;
            return [
                report.name,
                `${(report.period.from || "").slice(0, 10)}..${(report.period.to || "").slice(0, 10)}`,
                report.sessions.total,
                report.sessions.usedTool.sessions,
                pct(compact / (compact + reads)),
                report.serverLog.calls,
                pct((all.fallback || 0) / (report.serverLog.calls || NaN)),
                pct(1 - all.compactReturnedChars / all.compactOriginalChars),
                pct(1 - all.returnedChars / all.originalChars),
            ];
        })
    );

    console.log("\nPOOLED BY FILE TYPE (all testers)");
    const totals = sumExtensions(reports);
    printTable(
        ["ext", "calls", "fallback", "errors", "smaller (compacted)", "smaller (all calls)"],
        Object.entries(totals).sort().map(([ext, total]) => [
            ext, total.calls, pct(total.fallback / total.calls), total.errors,
            pct(1 - total.compactReturnedChars / total.compactOriginalChars),
            pct(1 - total.returnedChars / total.originalChars),
        ])
    );
    const reasons = {};
    reports.forEach((report) => Object.entries(report.serverLog.fallbackReasons)
        .forEach(([reason, number]) => { reasons[reason] = (reasons[reason] || 0) + number; }));
    if (Object.keys(reasons).length > 0) {
        console.log(`Fallback reasons: ${Object.entries(reasons).map(([reason, number]) => `${reason} ${number}`).join(", ")}`);
    }
    console.log("Sizes are characters. Session costs are not pooled: sessions do different work.");
}

function abSection(abs, options) {
    if (abs.length === 0) {
        console.log("\nNo A/B summaries yet: savings can't be judged from everyday use alone.");
        return;
    }
    console.log(`\nA/B BENCHMARK (${abs.length} testers)`);
    printTable(
        ["tester", "model", "tasks", "CPT savings", "interval", "acceptance diff", "interval", "own decision"],
        abs.map((ab) => [
            ab.name, ab.models.join(" "), ab.result.tasks,
            pct(ab.result.cptSavings), `[${pct(ab.result.cptSavingsCI[0])}, ${pct(ab.result.cptSavingsCI[1])}]`,
            pts(ab.result.acceptDiff), `[${pts(ab.result.acceptDiffCI[0])}, ${pts(ab.result.acceptDiffCI[1])}]`,
            ab.result.decision.adopt ? "ADOPT" : "not yet",
        ])
    );
    const models = new Set(abs.flatMap((ab) => ab.models));
    if (models.size > 1) {
        console.log(`Note: testers used different models (${[...models].join(", ")}); the pooled result mixes them.`);
    }
    const tasks = abs.flatMap((ab) => ab.perTask);
    console.log(`\nPOOLED over ${tasks.length} tasks from ${abs.length} codebases (95% intervals, task-level bootstrap)`);
    printAnalysis(analyse(tasks, options));
    if (abs.length > 1) {
        console.log("\nCodebases differ. If the testers' own results point in different directions,");
        console.log("trust that over the pooled number: it means the effect depends on the codebase.");
    }
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const summaries = loadSummaries(options.inputs);
    if (summaries.length === 0) {
        fail("no summary files found");
    }
    const versions = new Set(summaries.map((summary) => summary.packageVersion));
    console.log(`Combined ${summaries.length} summaries (package versions: ${[...versions].join(", ")})`);
    reportSection(summaries.filter((summary) => summary.kind === "abl-compact-report-summary"));
    abSection(summaries.filter((summary) => summary.kind === "abl-compact-ab-summary"), options);
}

main();
