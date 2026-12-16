#!/usr/bin/env node
/**
 * Records real model output for the AI-compact round-trip suite.
 * For each task the model writes the code twice (normal and compact); both are
 * saved with token measurements, and the compact one is formatted and verified.
 *
 * Manual, billed, never run in CI. Credentials: `ant auth login` or ANTHROPIC_API_KEY.
 * Usage: npm run record-ai-samples -- [--tasks <file>] [--out <dir>] [--model <id>] [--only <id>] [--force]
 */

import * as fs from "fs";
import * as path from "path";
import Anthropic from "@anthropic-ai/sdk";
import {
    findGluedStatementPeriods, initializeAblMinifier, minifyAbl, verifyAblEquivalence,
} from "../minifier/minifyAbl";
import { buildSystemPrompt, extractCode, GenerationMode } from "../aiMinify/compactPrompt";
import { formatWithCli, lineCount, repoRoot } from "../aiMinify/formatWithCli";

interface Task {
    id: string;
    extension: "p" | "cls" | "i";
    prompt: string;
}

interface Options {
    tasks: string;
    out: string;
    model: string;
    only?: string;
    force: boolean;
}

const fixtures = path.join(repoRoot, "resources", "aiMinifyTests");

function parseArgs(args: string[]): Options {
    const options: Options = {
        tasks: path.join(fixtures, "tasks.json"),
        out: fixtures,
        model: "claude-opus-5-5",
        force: false,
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
        switch (arg) {
        case "--tasks": options.tasks = path.resolve(value()); break;
        case "--out": options.out = path.resolve(value()); break;
        case "--model": options.model = value(); break;
        case "--only": options.only = value(); break;
        case "--force": options.force = true; break;
        default: throw new Error(`Unknown argument: ${arg}`);
        }
    }
    return options;
}

function tryMinify(source: string): string | undefined {
    try {
        return minifyAbl(source, { stripComments: true });
    } catch {
        return undefined;
    }
}

async function main(): Promise<void> {
    const options = parseArgs(process.argv.slice(2));
    const tasks: Task[] = JSON.parse(fs.readFileSync(options.tasks, "utf8"));
    await initializeAblMinifier();
    const client = new Anthropic();

    // The prompt's example comes from the minifier itself, not hand-written text.
    const exampleSource = fs.readFileSync(path.join(repoRoot, "resources", "minifierTests", "basic.p"), "utf8");

    const generate = async (task: Task, mode: GenerationMode) => {
        const response = await client.beta.messages.create({
            model: options.model,
            max_tokens: 16000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            // Low effort keeps thinking tokens (counted in output_tokens) from drowning the signal.
            output_config: { effort: "low" },
            system: buildSystemPrompt(mode, mode === "compact" ? exampleSource : undefined),
            messages: [{ role: "user", content: task.prompt }],
        });
        if (response.stop_reason !== "end_turn") {
            throw new Error(`${task.id}/${mode}: stop_reason ${response.stop_reason}`);
        }
        const text = response.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("");
        return { code: extractCode(text), outputTokens: response.usage.output_tokens, model: response.model };
    };

    // count_tokens wraps text in a message; subtract a one-token message's overhead.
    const countRaw = async (text: string) => (await client.messages.countTokens({
        model: options.model,
        messages: [{ role: "user", content: text }],
    })).input_tokens;
    const overhead = (await countRaw("x")) - 1;
    const codeTokens = async (text: string | undefined) =>
        text === undefined || text === "" ? null : (await countRaw(text)) - overhead;

    const rows: Record<string, unknown>[] = [];
    for (const task of tasks.filter((t) => !options.only || t.id === options.only)) {
        const dir = path.join(options.out, task.id);
        if (fs.existsSync(path.join(dir, "meta.json")) && !options.force) {
            console.error(`skip ${task.id}: already recorded (use --force to re-record)`);
            continue;
        }
        fs.mkdirSync(dir, { recursive: true });
        const [normal, compact] = await Promise.all([generate(task, "normal"), generate(task, "compact")]);
        const file = (name: string) => path.join(dir, `${name}.${task.extension}`);
        fs.writeFileSync(path.join(dir, "prompt.md"), task.prompt + "\n");
        fs.writeFileSync(file("normal"), normal.code);
        fs.writeFileSync(file("compact"), compact.code);

        let status: "valid" | "invalid" = "valid";
        let error: string | undefined;
        try {
            const glued = findGluedStatementPeriods(compact.code);
            if (glued.length > 0) {
                throw new Error(`statement period glued to next token at ${glued.map((g) => `${g.line}:${g.column}`).join(", ")}`);
            }
            const formatted = formatWithCli(compact.code, task.extension);
            verifyAblEquivalence(compact.code, formatted);
            const expected = file("expected");
            if (!fs.existsSync(expected) || options.force) {
                fs.writeFileSync(expected, formatted);
            }
        } catch (e) {
            status = "invalid";
            error = e instanceof Error ? e.message : String(e);
        }

        const tokens = {
            normal: await codeTokens(normal.code),
            compact: await codeTokens(compact.code),
            minifiedNormal: await codeTokens(tryMinify(normal.code)),
            minifiedCompact: await codeTokens(tryMinify(compact.code)),
        };
        const meta = {
            source: "api-recording",
            model: compact.model,
            recordedAt: new Date().toISOString(),
            extension: task.extension,
            status,
            ...(error ? { error } : {}),
            outputTokens: { normal: normal.outputTokens, compact: compact.outputTokens },
            codeTokens: tokens,
            lines: { normal: lineCount(normal.code), compact: lineCount(compact.code) },
        };
        fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
        rows.push({
            task: task.id,
            status,
            "code normal": tokens.normal,
            "code compact": tokens.compact,
            "minify floor": tokens.minifiedNormal,
            saved: tokens.normal && tokens.compact ? `${((1 - tokens.compact / tokens.normal) * 100).toFixed(1)}%` : "N/A",
            "out normal": normal.outputTokens,
            "out compact": compact.outputTokens,
        });
        if (error) {
            console.error(`INVALID ${task.id}: ${error}`);
        }
    }
    console.table(rows);
    console.log("code = Claude tokens of the returned source (count_tokens); out = usage.output_tokens incl. thinking.");
    console.log("minify floor = minifyAbl(normal output): the smallest a compact answer could be.");
    console.log("Review every new expected.* before committing: it becomes the snapshot.");
}

main().catch((error: unknown) => {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
});
