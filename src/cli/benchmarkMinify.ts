#!/usr/bin/env node

import * as fs from "fs";
import * as path from "path";
import { getEncoding } from "js-tiktoken";
import { initializeAblMinifier, minifyAbl } from "../minifier/minifyAbl";

function findFiles(folder: string): string[] {
    return fs.readdirSync(folder, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name))
        .flatMap((entry) => {
            const file = path.join(folder, entry.name);
            if (entry.isDirectory()) {
                return findFiles(file);
            }
            return entry.isFile() && /\.(p|cls|i)$/i.test(entry.name) ? [file] : [];
        });
}

function lineCount(source: string): number {
    return source.length === 0 ? 0 :
        source.split(/\r\n|\r|\n/).length - (/\r$|\n$/.test(source) ? 1 : 0);
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
        console.log("Usage: npm run benchmark-minify -- <folder>\nRecursively benchmarks .p, .cls, .i files with cl100k_base; never writes source files.");
        return;
    }
    if (args.length !== 1 || args[0].startsWith("-")) {
        throw new Error("Expected one folder. Usage: npm run benchmark-minify -- <folder>");
    }
    const folder = path.resolve(args[0]);
    if (!fs.statSync(folder).isDirectory()) {
        throw new Error(`Not a folder: ${folder}`);
    }
    const files = findFiles(folder);
    if (files.length === 0) {
        throw new Error(`No .p, .cls, or .i files found in ${folder}`);
    }
    await initializeAblMinifier();
    const encoding = getEncoding("cl100k_base");
    const tokens = (text: string) => encoding.encode(text, [], []).length;
    let lines = 0;
    let originalTokens = 0;
    let keptTokens = 0;
    let strippedTokens = 0;
    let passed = 0;
    let passedLines = 0;
    for (const file of files) {
        try {
            const source = fs.readFileSync(file, "utf8");
            lines += lineCount(source);
            const kept = minifyAbl(source);
            const stripped = minifyAbl(source, { stripComments: true });
            const counts = [tokens(source), tokens(kept), tokens(stripped)];
            originalTokens += counts[0];
            keptTokens += counts[1];
            strippedTokens += counts[2];
            passed++;
            passedLines += lineCount(source);
        } catch (error) {
            console.error(`FAIL ${path.relative(folder, file)}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    const reduction = (count: number) => originalTokens === 0 ? "N/A" :
        `${((1 - count / originalTokens) * 100).toFixed(2)}%`;
    console.log(`Tokenizer: cl100k_base (js-tiktoken; local, no uploads)`);
    console.log(`Files discovered: ${files.length}; lines read: ${lines}`);
    console.log(`Verified corpus: ${passed} files; ${passedLines} lines`);
    console.table([
        { mode: "Original", tokens: originalTokens, reduction: originalTokens ? "0.00%" : "N/A" },
        { mode: "Formatting only", tokens: keptTokens, reduction: reduction(keptTokens) },
        { mode: "Formatting + comments", tokens: strippedTokens, reduction: reduction(strippedTokens) },
    ]);
    console.log(`Verification (both modes): ${passed}/${files.length} (${(passed / files.length * 100).toFixed(2)}% AST match)`);
    console.log("Token totals use only files verified in BOTH modes. Opaque preprocessor regions remain verbatim, including comments.");
    if (passed !== files.length) {
        process.exitCode = 1;
    }
}

main().catch((error: unknown) => {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
});
