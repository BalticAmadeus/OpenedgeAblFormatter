#!/usr/bin/env node
/**
 * Analyse an A/B benchmark run by ab-run.js.
 *
 * Primary metric: cost per accepted task (CPT) = total cost / accepted runs.
 * Compared per arm with a paired, task-level bootstrap:
 *   - CPT ratio compact / baseline, with a 95% confidence interval
 *   - per-task cost ratio (geometric mean), with a 95% interval
 *   - acceptance rate difference (compact - baseline), with a 95% interval
 * Tasks are resampled as whole units, because runs of the same task are not independent.
 *
 * Decision rule, fixed before the run (change with the flags below):
 *   ADOPT only if the whole CPT-ratio interval is at or below 1 - min-savings
 *   (even the pessimistic end saves at least that much), AND the lower end of the
 *   acceptance difference is at or above -max-accept-drop.
 *
 * Usage:
 *   node scripts/mcp/ab-analyze.js --results <results.jsonl>
 *        [--reviews <reviews.csv>] [--min-savings 0.05] [--max-accept-drop 0.02]
 *        [--resamples 10000] [--seed 1]
 *
 * reviews.csv (optional) overrides "accepted" after a human looked at the diffs:
 *   key,accepted
 *   fix-order-total__compact__2,0
 */
"use strict";

const fs = require("fs");

function fail(message) {
    console.error(`mcp-ab-analyze: ${message}`);
    process.exit(1);
}

function parseArgs(argv) {
    const options = { results: undefined, reviews: undefined, minSavings: 0.05, maxAcceptDrop: 0.02, resamples: 10000, seed: 1 };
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

function seededRandom(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function quantile(sorted, q) {
    const position = (sorted.length - 1) * q;
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const sum = (values) => values.reduce((total, value) => total + value, 0);
const median = (values) => quantile([...values].sort((a, b) => a - b), 0.5);
const pct = (value) => `${(value * 100).toFixed(1)}%`;
const signedPct = (value) => `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)} pts`;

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

/** Per task and arm: the costs and accept flags of its valid runs. */
function groupByTask(rows) {
    const tasks = new Map();
    for (const row of rows) {
        const task = tasks.get(row.task) || { id: row.task, baseline: [], compact: [] };
        tasks.set(row.task, task);
        task[row.arm]?.push(row);
    }
    return [...tasks.values()].filter((task) => task.baseline.length > 0 && task.compact.length > 0);
}

/** Statistics of one sample of tasks (the real one, or a bootstrap resample). */
function statistics(tasks) {
    const arm = (name) => {
        const runs = tasks.flatMap((task) => task[name]);
        const accepted = runs.filter((run) => run.accepted).length;
        return { cost: sum(runs.map((run) => run.costUsd)), accepted, runs: runs.length };
    };
    const baseline = arm("baseline");
    const compact = arm("compact");
    const cptBaseline = baseline.accepted ? baseline.cost / baseline.accepted : Infinity;
    const cptCompact = compact.accepted ? compact.cost / compact.accepted : Infinity;
    const logRatios = tasks.map((task) =>
        Math.log(mean(task.compact.map((run) => run.costUsd)) / mean(task.baseline.map((run) => run.costUsd))));
    const acceptDiff = mean(tasks.map((task) =>
        mean(task.compact.map((run) => (run.accepted ? 1 : 0))) - mean(task.baseline.map((run) => (run.accepted ? 1 : 0)))));
    return {
        cptBaseline, cptCompact,
        cptRatio: cptCompact / cptBaseline,
        costRatio: Math.exp(mean(logRatios)),
        acceptDiff,
        acceptBaseline: baseline.accepted / baseline.runs,
        acceptCompact: compact.accepted / compact.runs,
    };
}

function bootstrap(tasks, options) {
    const random = seededRandom(options.seed);
    const samples = { cptRatio: [], costRatio: [], acceptDiff: [] };
    let undefinedCpt = 0;
    for (let i = 0; i < options.resamples; i++) {
        const sample = Array.from({ length: tasks.length }, () => tasks[Math.floor(random() * tasks.length)]);
        const stats = statistics(sample);
        if (Number.isFinite(stats.cptRatio)) {
            samples.cptRatio.push(stats.cptRatio);
        } else {
            undefinedCpt++;
        }
        samples.costRatio.push(stats.costRatio);
        samples.acceptDiff.push(stats.acceptDiff);
    }
    const interval = (values) => {
        const sorted = [...values].sort((a, b) => a - b);
        return sorted.length ? [quantile(sorted, 0.025), quantile(sorted, 0.975)] : [NaN, NaN];
    };
    return {
        cptRatio: interval(samples.cptRatio),
        costRatio: interval(samples.costRatio),
        acceptDiff: interval(samples.acceptDiff),
        undefinedCpt,
    };
}

function printArmTable(rows) {
    const line = (cells) => cells.map((cell, index) => (index === 0 ? String(cell).padEnd(10) : String(cell).padStart(14))).join("");
    console.log(line(["arm", "runs", "accepted", "mean cost", "median cost", "median turns", "median output", "compact reads"]));
    for (const arm of ["baseline", "compact"]) {
        const runs = rows.filter((row) => row.arm === arm);
        if (runs.length === 0) {
            continue;
        }
        console.log(line([
            arm, runs.length,
            pct(runs.filter((run) => run.accepted).length / runs.length),
            `$${mean(runs.map((run) => run.costUsd)).toFixed(3)}`,
            `$${median(runs.map((run) => run.costUsd)).toFixed(3)}`,
            median(runs.map((run) => run.numTurns || 0)),
            Math.round(median(runs.map((run) => run.usage?.output_tokens || 0))),
            (mean(runs.map((run) => run.compactCalls || 0))).toFixed(1),
        ]));
    }
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const all = loadRows(options);
    const valid = all.filter((row) => !row.harnessError && !row.claudeError && Number.isFinite(row.costUsd));
    const dropped = all.length - valid.length;
    const tasks = groupByTask(valid);
    if (tasks.length === 0) {
        fail("no task has valid runs in both arms");
    }
    const pairedRows = valid.filter((row) => tasks.some((task) => task.id === row.task));

    console.log(`A/B benchmark: ${options.results}`);
    console.log(`${tasks.length} tasks with runs in both arms, ${pairedRows.length} runs used, ${dropped} runs dropped (harness or claude errors).`);
    if (all.some((row) => row.acceptUnverified)) {
        console.log("Some tasks have no accept command: acceptance there only means 'finished with a change'. Review those diffs.");
    }
    if (all.some((row) => row.reviewed)) {
        console.log(`${all.filter((row) => row.reviewed).length} runs have a human review override.`);
    }
    const missingCompact = valid.filter((row) => row.arm === "compact" && !row.compactCalls).length;
    if (missingCompact > 0) {
        console.log(`${missingCompact} compact-arm runs never called abl_read_compact.`);
    }

    console.log("\nPER ARM");
    printArmTable(pairedRows);

    const point = statistics(tasks);
    const ci = bootstrap(tasks, options);
    const range = ([low, high], format) => `[${format(low)}, ${format(high)}]`;
    const savings = (ratio) => pct(1 - ratio);

    console.log("\nRESULT (compact vs baseline, 95% intervals from a task-level bootstrap)");
    console.log(`Cost per accepted task:  baseline $${point.cptBaseline.toFixed(3)}, compact $${point.cptCompact.toFixed(3)}`);
    console.log(`  savings ${savings(point.cptRatio)}  interval ${range([ci.cptRatio[1], ci.cptRatio[0]], savings)}`);
    console.log(`Cost per run (geometric mean of per-task ratios):`);
    console.log(`  savings ${savings(point.costRatio)}  interval ${range([ci.costRatio[1], ci.costRatio[0]], savings)}`);
    console.log(`Acceptance:  baseline ${pct(point.acceptBaseline)}, compact ${pct(point.acceptCompact)}`);
    console.log(`  difference ${signedPct(point.acceptDiff)}  interval ${range(ci.acceptDiff, signedPct)}`);
    if (ci.undefinedCpt > 0) {
        console.log(`  (${ci.undefinedCpt} resamples had no accepted run in an arm and were left out of the CPT interval)`);
    }

    const savingsOk = ci.cptRatio[1] <= 1 - options.minSavings;
    const qualityOk = ci.acceptDiff[0] >= -options.maxAcceptDrop;
    console.log("\nDECISION");
    console.log(`  Savings: worst case ${savings(ci.cptRatio[1])}, needs at least ${pct(options.minSavings)}  -> ${savingsOk ? "PASS" : "FAIL"}`);
    console.log(`  Acceptance: worst case ${signedPct(ci.acceptDiff[0])}, may not drop more than ${(options.maxAcceptDrop * 100).toFixed(1)} pts  -> ${qualityOk ? "PASS" : "FAIL"}`);
    console.log(`  ${savingsOk && qualityOk ? "ADOPT" : "DO NOT ADOPT (yet)"}`);
    if (tasks.length < 20) {
        console.log(`\nOnly ${tasks.length} tasks: the intervals are wide. Treat this as a pilot and size the real run from it.`);
    }
}

main();
