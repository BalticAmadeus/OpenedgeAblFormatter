#!/usr/bin/env node
/**
 * Analyse an A/B benchmark run by ab-run.js.
 *
 * Primary metric: cost per accepted task (CPT) = total cost / accepted runs.
 * Compared per arm with a paired, task-level bootstrap:
 *   - CPT savings of compact vs baseline, with a 95% interval
 *   - per-run cost savings (geometric mean of per-task ratios), with an interval
 *   - acceptance rate difference (compact - baseline), with an interval
 * Tasks are resampled as whole units, because runs of the same task are not independent.
 *
 * Decision rule, fixed before the run (change with the flags below):
 *   ADOPT only if even the pessimistic end of the CPT savings interval is at least
 *   min-savings, AND the pessimistic end of the acceptance difference is at least
 *   -max-accept-drop.
 *
 * Usage:
 *   node ab-analyze.js --results <results.jsonl>
 *        [--summary <ab-summary.json>] [--label <name>]
 *        [--reviews <reviews.csv>] [--min-savings 0.05] [--max-accept-drop 0.02]
 *        [--resamples 10000] [--seed 1]
 *
 * --summary writes the result as JSON with numbers only: no task names, prompts,
 * file names or code. That file is what testers send back.
 *
 * reviews.csv (optional) overrides "accepted" after a human looked at the diffs:
 *   key,accepted
 *   fix-order-total__compact__2,0
 */
"use strict";

const fs = require("fs");
const { analyse, printAnalysis, taskAggregates, mean, median, pct, packageVersion } = require("./ab-stats");

function fail(message) {
    console.error(`ab-analyze: ${message}`);
    process.exit(1);
}

function parseArgs(argv) {
    const options = {
        results: undefined, summary: undefined, label: undefined, reviews: undefined,
        minSavings: 0.05, maxAcceptDrop: 0.02, resamples: 10000, seed: 1,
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
            case "--results": options.results = take(); break;
            case "--summary": options.summary = take(); break;
            case "--label": options.label = take(); break;
            case "--reviews": options.reviews = take(); break;
            case "--min-savings": options.minSavings = Number(take()); break;
            case "--max-accept-drop": options.maxAcceptDrop = Number(take()); break;
            case "--resamples": options.resamples = Number(take()); break;
            case "--seed": options.seed = Number(take()); break;
            case "--help": case "-h":
                console.log(fs.readFileSync(__filename, "utf8").split("*/")[0]);
                process.exit(0);
                break;
            default: fail(`unknown option ${flag}`);
        }
    }
    if (!options.results) {
        fail("--results is required (see --help)");
    }
    return options;
}

function loadRows(options) {
    const rows = fs.readFileSync(options.results, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    if (options.reviews) {
        const overrides = new Map(fs.readFileSync(options.reviews, "utf8").split(/\r?\n/).slice(1)
            .filter(Boolean).map((line) => line.split(",")).map(([key, accepted]) => [key.trim(), accepted.trim() === "1"]));
        rows.forEach((row) => {
            if (overrides.has(row.key)) {
                row.accepted = overrides.get(row.key);
                row.reviewed = true;
            }
        });
    }
    return rows;
}

function armStats(rows, arm) {
    const runs = rows.filter((row) => row.arm === arm);
    if (runs.length === 0) {
        return undefined;
    }
    return {
        runs: runs.length,
        accepted: runs.filter((run) => run.accepted).length,
        meanCost: mean(runs.map((run) => run.costUsd)),
        medianCost: median(runs.map((run) => run.costUsd)),
        medianTurns: median(runs.map((run) => run.numTurns || 0)),
        medianOutputTokens: median(runs.map((run) => run.usage?.output_tokens || 0)),
        meanCompactReads: mean(runs.map((run) => run.compactCalls || 0)),
    };
}

function printArmTable(arms) {
    const line = (cells) => cells.map((cell, index) => (index === 0 ? String(cell).padEnd(10) : String(cell).padStart(14))).join("");
    console.log(line(["arm", "runs", "accepted", "mean cost", "median cost", "median turns", "median output", "compact reads"]));
    for (const [name, stats] of Object.entries(arms)) {
        if (stats) {
            console.log(line([
                name, stats.runs, pct(stats.accepted / stats.runs),
                `$${stats.meanCost.toFixed(3)}`, `$${stats.medianCost.toFixed(3)}`,
                stats.medianTurns, Math.round(stats.medianOutputTokens), stats.meanCompactReads.toFixed(1),
            ]));
        }
    }
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const all = loadRows(options);
    const valid = all.filter((row) => !row.harnessError && !row.claudeError && Number.isFinite(row.costUsd));
    const tasks = taskAggregates(valid);
    if (tasks.length === 0) {
        fail("no task has valid runs in both arms");
    }
    const pairedTaskIds = new Set(valid.map((row) => row.task).filter((id) =>
        valid.some((row) => row.task === id && row.arm === "baseline") &&
        valid.some((row) => row.task === id && row.arm === "compact")));
    const paired = valid.filter((row) => pairedTaskIds.has(row.task));

    const notes = {
        runsDropped: all.length - valid.length,
        unverifiedRuns: paired.filter((row) => row.acceptUnverified).length,
        reviewedRuns: paired.filter((row) => row.reviewed).length,
        compactRunsWithoutCompactReads: paired.filter((row) => row.arm === "compact" && !row.compactCalls).length,
    };

    console.log(`A/B benchmark: ${options.results}`);
    console.log(`${tasks.length} tasks with runs in both arms, ${paired.length} runs used, ${notes.runsDropped} runs dropped (harness or claude errors).`);
    if (notes.unverifiedRuns > 0) {
        console.log(`${notes.unverifiedRuns} runs have no accept command: there "accepted" only means "finished with a change". Review those diffs.`);
    }
    if (notes.reviewedRuns > 0) {
        console.log(`${notes.reviewedRuns} runs have a human review override.`);
    }
    if (notes.compactRunsWithoutCompactReads > 0) {
        console.log(`${notes.compactRunsWithoutCompactReads} compact-arm runs never called abl_read_compact.`);
    }

    const arms = { baseline: armStats(paired, "baseline"), compact: armStats(paired, "compact") };
    console.log("\nPER ARM");
    printArmTable(arms);

    const result = analyse(tasks, options);
    console.log("\nRESULT (compact vs baseline, 95% intervals from a task-level bootstrap)");
    printAnalysis(result);

    if (options.summary) {
        const summary = {
            kind: "abl-compact-ab-summary",
            schema: 1,
            packageVersion: packageVersion(),
            label: options.label || null,
            createdAt: new Date().toISOString(),
            models: [...new Set(paired.map((row) => row.model).filter(Boolean))],
            notes,
            arms,
            result,
            // Per-task numbers, without task ids, so results can be pooled across testers.
            perTask: tasks,
        };
        fs.writeFileSync(options.summary, JSON.stringify(summary, null, 2) + "\n");
        console.log(`\nWrote ${options.summary} (numbers only: no task names, prompts, file names or code).`);
    }
}

main();
