import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";

export const repoRoot = path.resolve(__dirname, "..", "..");
const cliPath = path.join(repoRoot, "out", "cli", "cli.js");

/**
 * Keep V8/Node flags such as --liftoff-only (see CLI.md), but never an inline
 * script: under `node -e`, execArgv holds the script and the child would re-run it.
 */
function runtimeFlags(): string[] {
    const flags: string[] = [];
    const args = process.execArgv;
    for (let i = 0; i < args.length; i++) {
        if (/^(-e|--eval|-p|--print)$/.test(args[i])) {
            i++;
        } else if (!/^(--eval|--print)=/.test(args[i])) {
            flags.push(args[i]);
        }
    }
    return flags;
}

/** Formats through the bundled CLI (same engine as the extension); requires `npm run build-cli`. */
export function formatWithCli(source: string, extension: string): string {
    if (!fs.existsSync(cliPath)) {
        throw new Error(`CLI bundle not found at ${cliPath}; run npm run build-cli first.`);
    }
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "abl-ai-format-"));
    try {
        const input = path.join(temp, `sample.${extension}`);
        fs.writeFileSync(input, source);
        const result = spawnSync(process.execPath, [...runtimeFlags(), cliPath, input], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1" },
        });
        if (result.status !== 0) {
            throw new Error(`Formatter CLI failed (${result.status}): ${result.stderr}`);
        }
        // The CLI's console.log adds one output-protocol newline.
        return result.stdout.endsWith("\n") ? result.stdout.slice(0, -1) : result.stdout;
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

export function lineCount(source: string): number {
    return source.length === 0 ? 0 :
        source.split(/\r\n|\r|\n/).length - (/\r$|\n$/.test(source) ? 1 : 0);
}
