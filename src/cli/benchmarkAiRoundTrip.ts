#!/usr/bin/env node
/**
 * Production benchmark for the AI-compact workflow, on real ABL code.
 *
 * For each file: compact = minifyAbl(source, stripComments) stands in for what a
 * model writes in compact mode; formatted = format(compact) stands in for what it
 * writes normally (same code, conventional layout, no comments). The pipeline must
 * keep the AST through formatting, and formatting must be idempotent. USING
 * sorting is off in this run because it reorders statements by design.
 *
 * Usage: npm run benchmark-ai-roundtrip -- [<folder>] [--limit N] [--max-bytes N]
 *        [--workers N] [--json <file>] [--claude-sample N]
 * Tokens: cl100k_base locally; --claude-sample N also counts N files with Claude's
 * count_tokens endpoint (needs `ant auth login` or ANTHROPIC_API_KEY).
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawn } from "child_process";
import { getEncoding } from "js-tiktoken";
import Anthropic from "@anthropic-ai/sdk";
import { FormattingEngine } from "../formatterFramework/FormattingEngine";
import { enableFormatterDecorators } from "../formatterFramework/enableFormatterDecorators";
import { CliParserHelper } from "./CliParserHelper";
import { CliConfigurationManager } from "./CliConfigurationManager";
import { CliDebugManager } from "./CliDebugManager";
import { FileIdentifier } from "../model/FileIdentifier";
import { EOL } from "../model/EOL";
import {
    findGluedStatementPeriods, initializeAblMinifier, minifyAbl, verifyAblEquivalence,
} from "../minifier/minifyAbl";

type Outcome =
    | "ok"
    | "skipped-size"
    | "source-parse-error"
    | "minify-failed"
    | "format-failed"
    | "format-changed-ast"
    | "worker-crashed";

interface Tokens {
    original: number;
    compactWithComments: number;
    compact: number;
    formatted: number;
}

interface FileResult {
    file: string;
    ext: string;
    bytes: number;
    outcome: Outcome;
    error?: string;
    gluedPeriods?: number;
    idempotent?: boolean;
    tokens?: Tokens;
}

interface Options {
    folder: string;
    limit?: number;
    maxBytes: number;
    workers: number;
    json?: string;
    claudeSample: number;
}

const repoRoot = path.resolve(__dirname, "..", "..");
const wasmPath = path.join(repoRoot, "resources", "tree-sitter-abl.wasm");
const CHUNK_SIZE = 100;

function parseArgs(args: string[]): Options {
    const options: Options = {
        folder: path.join(repoRoot, "resources", "ade"),
        maxBytes: 200_000,
        workers: Math.max(1, Math.min(os.cpus().length - 1, 8)),
        claudeSample: 0,
    };
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        const value = () => {
            const next = args[++i];
            if (next === undefined || next.startsWith("--")) {
                throw new Error(`${arg} needs a value`);
            }
            return next;
        };
        const count = () => {
            const n = Number(value());
            if (!Number.isInteger(n) || n < 0) {
                throw new Error(`${arg} needs a non-negative integer`);
            }
            return n;
        };
        switch (arg) {
        case "--limit": options.limit = count(); break;
        case "--max-bytes": options.maxBytes = count(); break;
        case "--workers": options.workers = Math.max(1, count()); break;
        case "--json": options.json = path.resolve(value()); break;
        case "--claude-sample": options.claudeSample = count(); break;
        default:
            if (arg.startsWith("-")) {
                throw new Error(`Unknown argument: ${arg}`);
            }
            options.folder = path.resolve(arg);
        }
    }
    return options;
}

function findFiles(folder: string): string[] {
    return fs.readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.name !== ".git" && entry.name !== "node_modules")
        .sort((a, b) => a.name.localeCompare(b.name))
        .flatMap((entry) => {
            const file = path.join(folder, entry.name);
            if (entry.isDirectory()) {
                return findFiles(file);
            }
            return entry.isFile() && /\.(p|cls|i|w)$/i.test(entry.name) ? [file] : [];
        });
}

/** One formatter + minifier per worker process; trees leak in CliParserHelper, so workers are short-lived. */
async function createPipeline() {
    const parserHelper = new CliParserHelper(wasmPath);
    await parserHelper.awaitLanguage();
    await initializeAblMinifier(wasmPath);
    enableFormatterDecorators();
    const format = (text: string, id: string) =>
        new FormattingEngine(
            parserHelper,
            new FileIdentifier(id, 1),
            // USING sorting reorders statements on purpose, which the AST check
            // would report as a change; everything else runs with defaults.
            new CliConfigurationManager(undefined, { "AblFormatter.usingFormatting": false }),
            new CliDebugManager(false)
        ).formatText(text, new EOL("\n"), false);
    return { format };
}

async function runWorker(listFile: string, maxBytes: number): Promise<void> {
    const files: string[] = JSON.parse(fs.readFileSync(listFile, "utf8"));
    const { format } = await createPipeline();
    const encoding = getEncoding("cl100k_base");
    const tokens = (text: string) => encoding.encode(text, [], []).length;

    for (const file of files) {
        const source = fs.readFileSync(file, "utf8");
        const result: FileResult = {
            file,
            ext: path.extname(file).toLowerCase(),
            bytes: Buffer.byteLength(source),
            outcome: "ok",
        };
        const fail = (outcome: Outcome, error: unknown) => {
            result.outcome = outcome;
            result.error = (error instanceof Error ? error.message : String(error)).slice(0, 200);
        };
        try {
            if (result.bytes > maxBytes) {
                result.outcome = "skipped-size";
                continue;
            }
            let compact: string;
            let compactWithComments: string;
            try {
                compactWithComments = minifyAbl(source);
                compact = minifyAbl(source, { stripComments: true });
            } catch (error) {
                fail(/parse error/.test(String(error)) ? "source-parse-error" : "minify-failed", error);
                continue;
            }
            result.gluedPeriods = findGluedStatementPeriods(source).length;
            let formatted: string;
            try {
                formatted = format(compact, file);
            } catch (error) {
                fail("format-failed", error);
                continue;
            }
            try {
                verifyAblEquivalence(compact, formatted);
            } catch (error) {
                fail("format-changed-ast", error);
                continue;
            }
            result.idempotent = format(formatted, file) === formatted;
            result.tokens = {
                original: tokens(source),
                compactWithComments: tokens(compactWithComments),
                compact: tokens(compact),
                formatted: tokens(formatted),
            };
        } finally {
            process.stdout.write(JSON.stringify(result) + "\n");
        }
    }
}

function runtimeFlags(): string[] {
    const flags: string[] = [];
    for (let i = 0; i < process.execArgv.length; i++) {
        const arg = process.execArgv[i];
        if (/^(-e|--eval|-p|--print)$/.test(arg)) {
            i++;
        } else if (!/^(--eval|--print)=/.test(arg)) {
            flags.push(arg);
        }
    }
    return flags;
}

function runChunk(files: string[], maxBytes: number, temp: string, index: number): Promise<FileResult[]> {
    const listFile = path.join(temp, `chunk-${index}.json`);
    fs.writeFileSync(listFile, JSON.stringify(files));
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [
            ...runtimeFlags(), "--max-old-space-size=4096", __filename,
            "--worker", listFile, "--max-bytes", String(maxBytes),
        ], { env: { ...process.env, ABL_FORMATTER_QUIET: "1" }, stdio: ["ignore", "pipe", "pipe"] });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (data) => { stdout += data; });
        child.stderr.on("data", (data) => { stderr += data; });
        child.on("close", (code) => {
            const results: FileResult[] = stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
            const seen = new Set(results.map((r) => r.file));
            const crash = `worker exited with code ${code}: ${stderr.trim().split("\n").pop() ?? ""}`.slice(0, 200);
            for (const file of files.filter((f) => !seen.has(f))) {
                // The first unreported file is the one the worker died on; the rest never ran.
                results.push({ file, ext: path.extname(file).toLowerCase(), bytes: fs.statSync(file).size, outcome: "worker-crashed", error: crash });
            }
            resolve(results);
        });
    });
}

const pct = (part: number, whole: number) => whole === 0 ? "N/A" : `${((1 - part / whole) * 100).toFixed(1)}%`;
const share = (part: number, whole: number) => whole === 0 ? "N/A" : `${(part / whole * 100).toFixed(1)}%`;

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function sum(results: FileResult[], key: keyof Tokens): number {
    return results.reduce((total, r) => total + (r.tokens ? r.tokens[key] : 0), 0);
}

function report(results: FileResult[], options: Options, seconds: number): string {
    const ok = results.filter((r) => r.outcome === "ok");
    const outcomes = new Map<Outcome, number>();
    results.forEach((r) => outcomes.set(r.outcome, (outcomes.get(r.outcome) ?? 0) + 1));
    const lines: string[] = [];
    lines.push(`Corpus: ${options.folder}`);
    lines.push(`Files: ${results.length}; verified round trips: ${ok.length} (${share(ok.length, results.length)}); ${seconds.toFixed(0)} s`);
    lines.push("");
    lines.push("| Outcome | Files |");
    lines.push("|---|---:|");
    for (const [outcome, n] of [...outcomes.entries()].sort((a, b) => b[1] - a[1])) {
        lines.push(`| ${outcome} | ${n} |`);
    }
    lines.push("");
    const formatted = sum(ok, "formatted");
    const compact = sum(ok, "compact");
    const original = sum(ok, "original");
    const withComments = sum(ok, "compactWithComments");
    lines.push("| Scenario (cl100k_base, verified files only) | Before | After | Saved |");
    lines.push("|---|---:|---:|---:|");
    lines.push(`| Output: model writes compact instead of formatted | ${formatted} | ${compact} | ${pct(compact, formatted)} |`);
    lines.push(`| Input: send source minified, comments kept | ${original} | ${withComments} | ${pct(withComments, original)} |`);
    lines.push(`| Input: send source minified, comments stripped | ${original} | ${compact} | ${pct(compact, original)} |`);
    lines.push("");
    const perFile = ok.filter((r) => r.tokens!.formatted > 0).map((r) => 1 - r.tokens!.compact / r.tokens!.formatted);
    if (perFile.length) {
        const sorted = [...perFile].sort((a, b) => a - b);
        const at = (q: number) => `${(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 100).toFixed(1)}%`;
        lines.push(`Per-file output saving: median ${(median(perFile) * 100).toFixed(1)}%, p10 ${at(0.1)}, p90 ${at(0.9)}`);
    }
    lines.push("");
    lines.push("| Extension | Verified files | Formatted tokens | Compact tokens | Output saved |");
    lines.push("|---|---:|---:|---:|---:|");
    for (const ext of [...new Set(ok.map((r) => r.ext))].sort()) {
        const group = ok.filter((r) => r.ext === ext);
        lines.push(`| ${ext} | ${group.length} | ${sum(group, "formatted")} | ${sum(group, "compact")} | ${pct(sum(group, "compact"), sum(group, "formatted"))} |`);
    }
    lines.push("");
    const notIdempotent = ok.filter((r) => r.idempotent === false).length;
    lines.push(`Formatting not idempotent on ${notIdempotent} of ${ok.length} verified files (${share(notIdempotent, ok.length)}).`);
    const glued = results.filter((r) => (r.gluedPeriods ?? 0) > 0);
    lines.push(`Production sources with a glued statement period (detector hits): ${glued.length}.`);
    return lines.join("\n");
}

async function claudeSample(results: FileResult[], n: number): Promise<string> {
    const ok = results.filter((r) => r.outcome === "ok");
    const step = Math.max(1, Math.floor(ok.length / n));
    const sample = ok.filter((_, i) => i % step === 0).slice(0, n);
    const { format } = await createPipeline();
    const client = new Anthropic();
    const model = "claude-opus-5-5";
    const count = async (text: string) => (await client.messages.countTokens({
        model, messages: [{ role: "user", content: text }],
    })).input_tokens;
    const overhead = (await count("x")) - 1;
    let claudeCompact = 0;
    let claudeFormatted = 0;
    let cl100kCompact = 0;
    let cl100kFormatted = 0;
    for (const r of sample) {
        const compact = minifyAbl(fs.readFileSync(r.file, "utf8"), { stripComments: true });
        const formatted = format(compact, r.file);
        claudeCompact += (await count(compact)) - overhead;
        claudeFormatted += (await count(formatted)) - overhead;
        cl100kCompact += r.tokens!.compact;
        cl100kFormatted += r.tokens!.formatted;
    }
    return [
        `Claude tokenizer sample (${model} count_tokens, ${sample.length} files):`,
        `| Tokenizer | Formatted | Compact | Output saved |`,
        `|---|---:|---:|---:|`,
        `| Claude | ${claudeFormatted} | ${claudeCompact} | ${pct(claudeCompact, claudeFormatted)} |`,
        `| cl100k_base (same files) | ${cl100kFormatted} | ${cl100kCompact} | ${pct(cl100kCompact, cl100kFormatted)} |`,
    ].join("\n");
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args[0] === "--worker") {
        const maxBytesAt = args.indexOf("--max-bytes");
        await runWorker(args[1], Number(args[maxBytesAt + 1]));
        return;
    }
    if (args.includes("--help") || args.includes("-h")) {
        console.log("Usage: npm run benchmark-ai-roundtrip -- [<folder>] [--limit N] [--max-bytes N] [--workers N] [--json <file>] [--claude-sample N]");
        return;
    }
    const options = parseArgs(args);
    if (!fs.existsSync(options.folder) || !fs.statSync(options.folder).isDirectory()) {
        throw new Error(`Not a folder: ${options.folder} (for the default corpus run: npm run get-ade-test)`);
    }
    let files = findFiles(options.folder);
    if (options.limit !== undefined) {
        files = files.slice(0, options.limit);
    }
    if (files.length === 0) {
        throw new Error(`No .p, .cls, .i or .w files in ${options.folder}`);
    }

    const started = Date.now();
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "abl-ai-benchmark-"));
    const results: FileResult[] = [];
    try {
        const chunks: string[][] = [];
        for (let i = 0; i < files.length; i += CHUNK_SIZE) {
            chunks.push(files.slice(i, i + CHUNK_SIZE));
        }
        let next = 0;
        const worker = async () => {
            while (next < chunks.length) {
                const index = next++;
                results.push(...await runChunk(chunks[index], options.maxBytes, temp, index));
                process.stderr.write(`\r${results.length}/${files.length} files`);
            }
        };
        await Promise.all(Array.from({ length: Math.min(options.workers, chunks.length) }, worker));
        process.stderr.write("\n");
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }

    results.sort((a, b) => a.file.localeCompare(b.file));
    console.log(report(results, options, (Date.now() - started) / 1000));
    if (options.json) {
        fs.writeFileSync(options.json, JSON.stringify(results.map((r) => ({
            ...r, file: path.relative(options.folder, r.file).split(path.sep).join("/"),
        })), null, 1));
        console.log(`\nPer-file results: ${options.json}`);
    }
    if (options.claudeSample > 0) {
        console.log("\n" + await claudeSample(results, options.claudeSample));
    }
}

main().catch((error: unknown) => {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
});
