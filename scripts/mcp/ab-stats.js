"use strict";
/**
 * Statistics shared by ab-analyze.js (one tester) and combine.js (all testers).
 *
 * Everything works on per-task aggregates, which hold no code, names or prompts:
 *   { baseline: { runs, cost, accepted }, compact: { runs, cost, accepted } }
 * where cost is the summed cost in USD of that arm's runs of the task.
 */
const fs = require("fs");
const path = require("path");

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

const mean = (values) => values.reduce((total, value) => total + value, 0) / values.length;
const median = (values) => quantile([...values].sort((a, b) => a - b), 0.5);

/** Per-task aggregates from result rows; only tasks with runs in both arms. */
function taskAggregates(rows) {
    const tasks = new Map();
    for (const row of rows) {
        if (row.arm !== "baseline" && row.arm !== "compact") {
            continue;
        }
        const task = tasks.get(row.task) || {
            baseline: { runs: 0, cost: 0, accepted: 0 },
            compact: { runs: 0, cost: 0, accepted: 0 },
        };
        tasks.set(row.task, task);
        task[row.arm].runs++;
        task[row.arm].cost += row.costUsd;
        task[row.arm].accepted += row.accepted ? 1 : 0;
    }
    return [...tasks.values()].filter((task) => task.baseline.runs > 0 && task.compact.runs > 0);
}

/** Point estimates for one sample of tasks. */
function statistics(tasks) {
    const total = (arm) => tasks.reduce((sum, task) => ({
        runs: sum.runs + task[arm].runs,
        cost: sum.cost + task[arm].cost,
        accepted: sum.accepted + task[arm].accepted,
    }), { runs: 0, cost: 0, accepted: 0 });
    const baseline = total("baseline");
    const compact = total("compact");
    const cptBaseline = baseline.accepted ? baseline.cost / baseline.accepted : Infinity;
    const cptCompact = compact.accepted ? compact.cost / compact.accepted : Infinity;
    const perRun = (arm) => arm.cost / arm.runs;
    return {
        cptBaseline,
        cptCompact,
        cptRatio: cptCompact / cptBaseline,
        costRatio: Math.exp(mean(tasks.map((task) => Math.log(perRun(task.compact) / perRun(task.baseline))))),
        acceptBaseline: baseline.accepted / baseline.runs,
        acceptCompact: compact.accepted / compact.runs,
        acceptDiff: mean(tasks.map((task) =>
            task.compact.accepted / task.compact.runs - task.baseline.accepted / task.baseline.runs)),
    };
}

/** 95% intervals from resampling whole tasks; runs of one task are not independent. */
function bootstrap(tasks, resamples = 10000, seed = 1) {
    const random = seededRandom(seed);
    const samples = { cptRatio: [], costRatio: [], acceptDiff: [] };
    let undefinedCpt = 0;
    for (let i = 0; i < resamples; i++) {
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

/**
 * The decision rule: adopt only if even the pessimistic end of the interval
 * saves at least minSavings, and acceptance drops by at most maxAcceptDrop.
 */
function decide(ci, minSavings, maxAcceptDrop) {
    const savingsOk = ci.cptRatio[1] <= 1 - minSavings;
    const qualityOk = ci.acceptDiff[0] >= -maxAcceptDrop;
    return { savingsOk, qualityOk, adopt: savingsOk && qualityOk };
}

/** Full result in savings terms (1 - ratio), ready to print or to save. */
function analyse(tasks, { resamples = 10000, seed = 1, minSavings = 0.05, maxAcceptDrop = 0.02 } = {}) {
    const point = statistics(tasks);
    const ci = bootstrap(tasks, resamples, seed);
    const savings = (ratio) => 1 - ratio;
    return {
        tasks: tasks.length,
        cptBaseline: point.cptBaseline,
        cptCompact: point.cptCompact,
        cptSavings: savings(point.cptRatio),
        cptSavingsCI: [savings(ci.cptRatio[1]), savings(ci.cptRatio[0])],
        costSavings: savings(point.costRatio),
        costSavingsCI: [savings(ci.costRatio[1]), savings(ci.costRatio[0])],
        acceptBaseline: point.acceptBaseline,
        acceptCompact: point.acceptCompact,
        acceptDiff: point.acceptDiff,
        acceptDiffCI: ci.acceptDiff,
        resamplesWithoutAcceptedRun: ci.undefinedCpt,
        rule: { minSavings, maxAcceptDrop },
        decision: decide(ci, minSavings, maxAcceptDrop),
    };
}

const pct = (value) => Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "-";
const pts = (value) => Number.isFinite(value) ? `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)} pts` : "-";

function printAnalysis(result) {
    console.log(`Cost per accepted task:  baseline $${result.cptBaseline.toFixed(3)}, compact $${result.cptCompact.toFixed(3)}`);
    console.log(`  savings ${pct(result.cptSavings)}  interval [${pct(result.cptSavingsCI[0])}, ${pct(result.cptSavingsCI[1])}]`);
    console.log("Cost per run (geometric mean of per-task ratios):");
    console.log(`  savings ${pct(result.costSavings)}  interval [${pct(result.costSavingsCI[0])}, ${pct(result.costSavingsCI[1])}]`);
    console.log(`Acceptance:  baseline ${pct(result.acceptBaseline)}, compact ${pct(result.acceptCompact)}`);
    console.log(`  difference ${pts(result.acceptDiff)}  interval [${pts(result.acceptDiffCI[0])}, ${pts(result.acceptDiffCI[1])}]`);
    if (result.resamplesWithoutAcceptedRun > 0) {
        console.log(`  (${result.resamplesWithoutAcceptedRun} resamples had no accepted run in an arm and were left out of the CPT interval)`);
    }
    const { decision, rule } = result;
    console.log("\nDECISION");
    console.log(`  Savings: worst case ${pct(result.cptSavingsCI[0])}, needs at least ${pct(rule.minSavings)}  -> ${decision.savingsOk ? "PASS" : "FAIL"}`);
    console.log(`  Acceptance: worst case ${pts(result.acceptDiffCI[0])}, may not drop more than ${(rule.maxAcceptDrop * 100).toFixed(1)} pts  -> ${decision.qualityOk ? "PASS" : "FAIL"}`);
    console.log(`  ${decision.adopt ? "ADOPT" : "DO NOT ADOPT (yet)"}`);
    if (result.tasks < 20) {
        console.log(`\nOnly ${result.tasks} tasks: the intervals are wide. Treat this as a pilot.`);
    }
}

/** Version of the package these scripts came from (VERSION.txt in the zip), or "dev". */
function packageVersion() {
    const file = path.join(__dirname, "VERSION.txt");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split(/\r?\n/)[0] : "dev";
}

module.exports = { analyse, printAnalysis, taskAggregates, mean, median, pct, pts, packageVersion };
