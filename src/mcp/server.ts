#!/usr/bin/env node
/**
 * ABL compact-read MCP server (stdio).
 *
 * One read-only tool, abl_read_compact: returns an ABL file minified by
 * minifyAbl, which only removes whitespace (and comments on request) and
 * verifies that the result parses to the same syntax tree. Any file that
 * does not parse cleanly, or fails that check, is returned unchanged, so the
 * tool never hands the model broken code.
 *
 * Every call is appended to a JSONL log so a pilot can see what was saved.
 * See MCP.md for setup and environment variables.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { initializeAblMinifier, minifyAbl } from "../minifier/minifyAbl";

// stdout carries the MCP protocol: anything else written there corrupts it.
console.log = (...args: unknown[]) => console.error(...args);

const SERVER_VERSION = "0.1.0";
const SESSION = `${new Date().toISOString()}-${process.pid}`;
const root = path.resolve(process.env.ABL_MCP_ROOT || process.cwd());

/** Default .abl-mcp/usage.jsonl under the project; ABL_MCP_LOG=off disables it. */
function resolveLogPath(): string | undefined {
    const setting = process.env.ABL_MCP_LOG;
    if (setting && /^(off|false|0|none)$/i.test(setting)) {
        return undefined;
    }
    return path.resolve(root, setting || path.join(".abl-mcp", "usage.jsonl"));
}
const logPath = resolveLogPath();

function findWasm(): string {
    const candidates = [
        process.env.ABL_MCP_WASM,
        // build-mcp copies the grammar here, so out/mcp runs on its own.
        path.join(__dirname, "tree-sitter-abl.wasm"),
        path.join(__dirname, "../../resources/tree-sitter-abl.wasm"),
        path.join(__dirname, "../resources/tree-sitter-abl.wasm"),
    ].filter((candidate): candidate is string => !!candidate);
    const found = candidates.find((candidate) => fs.existsSync(candidate));
    if (!found) {
        throw new Error(
            `tree-sitter-abl.wasm not found (tried: ${candidates.join(", ")}). ` +
            "Run npm run build-mcp, or set ABL_MCP_WASM."
        );
    }
    return found;
}

type Status = "compact" | "fallback" | "error";

interface LogEntry {
    version: string;
    ts: string;
    session: string;
    file: string;
    ext: string;
    stripComments: boolean;
    status: Status;
    reason?: string;
    originalChars: number;
    returnedChars: number;
    /** chars / 4: a rough estimate only; billed tokens come from Claude Code. */
    estOriginalTokens: number;
    estReturnedTokens: number;
    ms: number;
}

function writeLog(entry: LogEntry): void {
    if (!logPath) {
        return;
    }
    try {
        fs.mkdirSync(path.dirname(logPath), { recursive: true });
        fs.appendFileSync(logPath, JSON.stringify(entry) + "\n");
    } catch (error) {
        // Logging must never break the tool.
        console.error(`abl-compact-mcp: cannot write log ${logPath}: ${String(error)}`);
    }
}

function estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
}

const TOOL_DESCRIPTION = [
    "Read a Progress OpenEdge ABL source file (.p, .w, .i, .cls) in compact form to save input tokens.",
    "Whitespace and indentation are removed; the code is otherwise identical and verified to parse to the same syntax tree.",
    "Comments are kept unless stripComments is true.",
    "Files that do not parse cleanly are returned unchanged.",
    "Use it to understand code you will not change. The output has no usable line numbers:",
    "before editing a file, read that file with the normal Read tool.",
].join(" ");

const INSTRUCTIONS = [
    "Prefer abl_read_compact over Read for ABL files you only need for context",
    "(callers, includes, class hierarchies, definitions).",
    "Read a file with the normal Read tool before you edit it.",
].join(" ");

async function main(): Promise<void> {
    await initializeAblMinifier(findWasm());

    const server = new McpServer(
        { name: "abl-compact", version: SERVER_VERSION },
        { instructions: INSTRUCTIONS }
    );

    server.registerTool(
        "abl_read_compact",
        {
            title: "Read ABL file (compact)",
            description: TOOL_DESCRIPTION,
            inputSchema: {
                path: z.string().describe(
                    "Path of the ABL file, absolute or relative to the project folder."
                ),
                stripComments: z.boolean().optional().describe(
                    "Also remove comments. Default false."
                ),
            },
            annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async ({ path: requested, stripComments }) => {
            const started = Date.now();
            const strip = stripComments ?? false;
            const filePath = path.resolve(root, requested);
            const base = {
                version: SERVER_VERSION,
                ts: new Date().toISOString(),
                session: SESSION,
                file: filePath,
                ext: path.extname(filePath).toLowerCase(),
                stripComments: strip,
            };

            let source: string;
            try {
                if (!fs.statSync(filePath).isFile()) {
                    throw new Error("not a file");
                }
                source = fs.readFileSync(filePath, "utf8");
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                writeLog({
                    ...base, status: "error", reason, originalChars: 0, returnedChars: 0,
                    estOriginalTokens: 0, estReturnedTokens: 0, ms: Date.now() - started,
                });
                return {
                    isError: true,
                    content: [{ type: "text", text: `Cannot read ${filePath}: ${reason}` }],
                };
            }

            let text = source;
            let status: Status = "compact";
            let reason: string | undefined;
            try {
                text = minifyAbl(source, { stripComments: strip });
            } catch (error) {
                // Parse errors or a failed equivalence check: never return a guess.
                status = "fallback";
                reason = error instanceof Error ? error.message : String(error);
                text = source;
            }

            writeLog({
                ...base, status, reason,
                originalChars: source.length, returnedChars: text.length,
                estOriginalTokens: estimateTokens(source),
                estReturnedTokens: estimateTokens(text),
                ms: Date.now() - started,
            });
            return { content: [{ type: "text", text }] };
        }
    );

    await server.connect(new StdioServerTransport());
    console.error(
        `abl-compact-mcp ${SERVER_VERSION} ready (root ${root}, log ${logPath ?? "off"})`
    );
}

main().catch((error) => {
    console.error(`abl-compact-mcp failed to start: ${error instanceof Error ? error.stack : String(error)}`);
    process.exit(1);
});
