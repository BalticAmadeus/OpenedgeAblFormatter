#!/usr/bin/env node

import * as fs from "fs";
import * as path from "path";

// Suppress formatter registration logs unless verbose mode
if (!process.argv.includes("--verbose") && !process.argv.includes("-v")) {
    process.env.ABL_FORMATTER_QUIET = "1";
}

import { FormattingEngine } from "../formatterFramework/FormattingEngine";
import { CliParserHelper } from "./CliParserHelper";
import { CliConfigurationManager } from "./CliConfigurationManager";
import { CliDebugManager, countParseErrors } from "./CliDebugManager";
import { CliTelemetry } from "./CliTelemetry";
import { FileIdentifier } from "../model/FileIdentifier";
import { EOL } from "../model/EOL";
import { enableFormatterDecorators } from "../formatterFramework/enableFormatterDecorators";

const ABL_EXTENSIONS = new Set([".p", ".i", ".cls", ".w"]);
const STDIN_INPUT = "-";

interface CliOptions {
    write: boolean;
    check: boolean;
    quiet: boolean;
    verbose: boolean;
    telemetry: boolean;
    noConfig: boolean;
    configFile?: string;
    tabSize?: number;
    inputs: string[];
}

interface FormatTarget {
    label: string;
    filePath?: string; // undefined for stdin
}

class UsageError extends Error {}

type BooleanOption = "write" | "check" | "quiet" | "verbose" | "telemetry" | "noConfig";

const BOOLEAN_FLAGS: Record<string, BooleanOption> = {
    "--write": "write",
    "-w": "write",
    "--check": "check",
    "-c": "check",
    "--quiet": "quiet",
    "-q": "quiet",
    "--verbose": "verbose",
    "-v": "verbose",
    "--telemetry": "telemetry",
    "--no-config": "noConfig",
};
// Options that consume the following argument, so its value is never
// mistaken for an input file (e.g. `--config settings.json file.p`).
const VALUE_FLAGS = new Set(["--config", "--tab-size"]);

function parseArgs(args: string[]): CliOptions {
    const options: CliOptions = {
        write: false,
        check: false,
        quiet: false,
        verbose: false,
        telemetry: ["1", "true", "yes"].includes(
            (process.env.ABL_FORMATTER_TELEMETRY || "").toLowerCase()
        ),
        noConfig: false,
        inputs: [],
    };

    for (let i = 0; i < args.length; i++) {
        let arg = args[i];
        let inlineValue: string | undefined;
        const equalsIndex = arg.indexOf("=");
        if (arg.startsWith("--") && equalsIndex > 0) {
            inlineValue = arg.slice(equalsIndex + 1);
            arg = arg.slice(0, equalsIndex);
        }

        if (VALUE_FLAGS.has(arg)) {
            const value = inlineValue ?? args[++i];
            if (value === undefined || value === "" || (inlineValue === undefined && value.startsWith("-"))) {
                throw new UsageError(`${arg} requires a value`);
            }
            if (arg === "--config") {
                options.configFile = value;
            } else {
                try {
                    options.tabSize = CliConfigurationManager.parseTabSize(value);
                } catch (error) {
                    throw new UsageError(error instanceof Error ? error.message : String(error));
                }
            }
            continue;
        }

        if (arg === STDIN_INPUT || !arg.startsWith("-")) {
            options.inputs.push(arg);
            continue;
        }

        // A typo such as `--chek` must not silently fall back to stdout mode
        // and exit 0, which would pass a CI gate.
        const flag = Object.prototype.hasOwnProperty.call(BOOLEAN_FLAGS, arg)
            ? BOOLEAN_FLAGS[arg]
            : undefined;
        if (flag === undefined || inlineValue !== undefined) {
            throw new UsageError(`Unknown option: ${args[i]}`);
        }
        options[flag] = true;
    }

    if (options.configFile !== undefined && options.noConfig) {
        throw new UsageError("--config and --no-config cannot be used together");
    }
    if (options.inputs.length === 0) {
        throw new UsageError("No file specified");
    }
    if (options.inputs.includes(STDIN_INPUT)) {
        if (options.inputs.length > 1) {
            throw new UsageError(`"${STDIN_INPUT}" (stdin) cannot be combined with other inputs`);
        }
        if (options.write) {
            throw new UsageError("--write cannot be used with stdin");
        }
    }

    return options;
}

function collectAblFiles(directory: string): string[] {
    return fs
        .readdirSync(directory, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name))
        .flatMap((entry) => {
            const entryPath = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                // Skip dependency/VCS/tool folders such as node_modules and .git.
                return entry.name === "node_modules" || entry.name.startsWith(".")
                    ? []
                    : collectAblFiles(entryPath);
            }
            return entry.isFile() && ABL_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
                ? [entryPath]
                : [];
        });
}

/** Expands inputs into files; missing inputs are reported and skipped. */
function resolveTargets(inputs: string[]): { targets: FormatTarget[]; errors: number } {
    if (inputs[0] === STDIN_INPUT) {
        return { targets: [{ label: "<stdin>" }], errors: 0 };
    }

    const seen = new Set<string>();
    const targets: FormatTarget[] = [];
    let errors = 0;
    const add = (filePath: string) => {
        if (!seen.has(filePath)) {
            seen.add(filePath);
            targets.push({ label: filePath, filePath });
        }
    };

    for (const input of inputs) {
        const resolved = path.resolve(input);
        if (!fs.existsSync(resolved)) {
            console.error(`Error: File not found: ${resolved}`);
            errors++;
        } else if (fs.statSync(resolved).isDirectory()) {
            const files = collectAblFiles(resolved);
            if (files.length === 0) {
                console.error(
                    `Error: No ABL files (${[...ABL_EXTENSIONS].join(", ")}) found in: ${resolved}`
                );
                errors++;
            }
            files.forEach(add);
        } else if (fs.statSync(resolved).isFile()) {
            add(resolved);
        } else {
            console.error(`Error: Not a file or directory: ${resolved}`);
            errors++;
        }
    }

    return { targets, errors };
}

function findWasm(): string {
    // `resources/` is the canonical location and is already shipped with the
    // extension, so the CLI reads it from there rather than requiring a
    // duplicate ~3MB copy next to the bundle.
    const candidates = [
        path.join(__dirname, "../../resources/tree-sitter-abl.wasm"),
        path.join(__dirname, "../resources/tree-sitter-abl.wasm"),
        path.join(__dirname, "tree-sitter-abl.wasm"),
        path.join(__dirname, "../tree-sitter-abl.wasm"),
        path.join(__dirname, "../../tree-sitter-abl.wasm"),
    ];
    const wasmPath = candidates.find((candidate) => fs.existsSync(candidate));
    if (!wasmPath) {
        throw new Error("tree-sitter-abl.wasm not found. Make sure to run 'npm run build-cli'");
    }
    return wasmPath;
}

function readVersion(): string {
    for (const candidate of ["../../package.json", "../package.json"]) {
        try {
            const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, candidate), "utf-8"));
            if (pkg.name === "openedge-abl-formatter" && typeof pkg.version === "string") {
                return pkg.version;
            }
        } catch {
            // try the next location
        }
    }
    return "unknown";
}

class ConfigResolver {
    private readonly cache = new Map<string, Record<string, any>>();

    constructor(private readonly options: CliOptions) {}

    /** Explicit --config wins; otherwise the nearest .ablformatter.json above the file. */
    public settingsFor(target: FormatTarget): { settings: Record<string, any>; source?: string } {
        let source: string | undefined;
        if (this.options.configFile !== undefined) {
            source = path.resolve(this.options.configFile);
        } else if (!this.options.noConfig) {
            source = CliConfigurationManager.findConfigFile(
                target.filePath ? path.dirname(target.filePath) : process.cwd()
            );
        }

        const fileSettings = source === undefined ? {} : this.read(source);
        const cliOverrides = this.options.tabSize === undefined ? {} : { tabSize: this.options.tabSize };
        return { settings: { ...fileSettings, ...cliOverrides }, source };
    }

    private read(source: string): Record<string, any> {
        let settings = this.cache.get(source);
        if (settings === undefined) {
            settings = CliConfigurationManager.readConfigFile(source);
            this.cache.set(source, settings);
        }
        return settings;
    }
}

function formatText(
    text: string,
    target: FormatTarget,
    settings: Record<string, any>,
    parserHelper: CliParserHelper,
    debugManager: CliDebugManager,
    options: CliOptions
): string {
    // A fresh manager per file: formatterSettingsOverride comments in one file
    // must not leak into the next.
    const configManager = new CliConfigurationManager(undefined, settings);
    const fileIdentifier = new FileIdentifier(target.label, 1);

    const initialTree = parserHelper.parse(fileIdentifier, text).tree;
    const parseErrors = countParseErrors(initialTree.rootNode);
    initialTree.delete();
    if (parseErrors > 0) {
        console.error(
            `Warning: ${target.label}: tree-sitter detected ${parseErrors} syntax error(s); formatting may be incomplete.`
        );
    }

    const startTime = Date.now();
    const formatted = new FormattingEngine(
        parserHelper,
        fileIdentifier,
        configManager,
        debugManager
    ).formatText(text, new EOL(text.includes("\r\n") ? "\r\n" : "\n"), false);

    if (options.telemetry) {
        sendFormatTelemetry(target, text, parseErrors, Date.now() - startTime, configManager, options);
    }

    return formatted;
}

function sendFormatTelemetry(
    target: FormatTarget,
    text: string,
    parseErrors: number,
    durationMs: number,
    configManager: CliConfigurationManager,
    options: CliOptions
): void {
    const enabledFormatters = Object.entries(configManager.getAll())
        .filter(([key, value]) => key.endsWith("Formatting") && value === true)
        .map(([key]) => key.replace(/^AblFormatter\./, ""));

    CliTelemetry.sendEvent(
        "CLI.Format",
        {
            mode: options.write ? "write" : options.check ? "check" : "stdout",
            verbose: options.verbose ? "true" : "false",
            fileExtension: target.filePath
                ? path.extname(target.filePath).toLowerCase() || "none"
                : "stdin",
        },
        {
            characters: text.length,
            lines: text.split(/\r?\n/).length,
            parseErrors,
            durationMs,
        }
    );
    // Separate from CLI.Format so a run's performance/error data isn't
    // bloated with a per-formatter property list on every event.
    CliTelemetry.sendEvent(
        "CLI.Settings",
        { enabledFormatters: enabledFormatters.join(",") },
        { enabledFormatterCount: enabledFormatters.length }
    );
}

interface DecodedSource {
    text: string;
    encoding: BufferEncoding;
}

/**
 * Decodes source bytes so that writing the result back with the returned
 * encoding reproduces every byte the formatter did not change.
 *
 * Valid UTF-8 is decoded as UTF-8 (a BOM is kept as U+FEFF, so it is written
 * back). Anything else - typically Windows-1252 / ISO-8859-1 ABL source - is
 * decoded as latin1, which maps each byte to exactly one code point, so
 * non-ASCII characters such as "©" survive a --write untouched. Decoding such
 * a file as UTF-8 would replace them with U+FFFD and corrupt the file on save.
 */
function decodeSource(bytes: Buffer): DecodedSource {
    try {
        const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
        return { text, encoding: "utf-8" };
    } catch {
        return { text: bytes.toString("latin1"), encoding: "latin1" };
    }
}

/**
 * Telemetry properties for a failure. Only the error class and Node's error
 * code (e.g. ENOENT) are sent - never the message, which can contain file
 * names or paths.
 */
function errorTelemetry(error: unknown): Record<string, string> {
    const errorType = error instanceof Error ? error.name : typeof error;
    const code = (error as NodeJS.ErrnoException)?.code;
    return code ? { errorType, code: String(code) } : { errorType };
}

function writeStdout(text: string, encoding: BufferEncoding): Promise<void> {
    // Wait for the flush so exit() cannot truncate output on asynchronous
    // (POSIX pipe) stdout.
    const bytes = Buffer.from(text, encoding);
    return new Promise((resolve) => process.stdout.write(bytes, () => resolve()));
}

async function run(options: CliOptions): Promise<number> {
    if (options.telemetry) {
        CliTelemetry.initialize();
    }

    const { targets, errors: inputErrors } = resolveTargets(options.inputs);
    let errors = inputErrors;

    const stdoutMode = !options.write && !options.check;
    if (stdoutMode && targets.length + inputErrors > 1) {
        throw new UsageError(
            "Printing to stdout accepts exactly one file. Use --check or --write for several files or a directory."
        );
    }
    if (targets.length === 0) {
        return 1;
    }

    const parserHelper = new CliParserHelper(findWasm());
    await parserHelper.awaitLanguage();
    enableFormatterDecorators();
    const debugManager = new CliDebugManager(options.verbose);
    const configResolver = new ConfigResolver(options);

    let changedCount = 0;
    for (const target of targets) {
        try {
            const { settings, source } = configResolver.settingsFor(target);
            if (options.verbose) {
                console.error(`${target.label}: using ${source ?? "default settings"}`);
            }

            const { text: original, encoding } = decodeSource(
                target.filePath ? fs.readFileSync(target.filePath) : fs.readFileSync(0)
            );
            const formatted = formatText(original, target, settings, parserHelper, debugManager, options);
            const changed = formatted !== original;
            if (changed) {
                changedCount++;
            }

            if (options.check) {
                if (changed) {
                    console.log(`${target.label} would be reformatted`);
                } else if (!options.quiet) {
                    console.log(`${target.label} is already formatted`);
                }
            } else if (options.write && target.filePath) {
                // Unchanged files are not rewritten, so their timestamps survive.
                if (changed) {
                    fs.writeFileSync(target.filePath, formatted, encoding);
                    console.log(`Formatted: ${target.label}`);
                } else if (!options.quiet) {
                    console.log(`Unchanged: ${target.label}`);
                }
            } else {
                // Byte-for-byte what --write would save; console.log would add a newline.
                await writeStdout(formatted, encoding);
            }
        } catch (error) {
            errors++;
            const message = error instanceof Error ? error.message : String(error);
            console.error(`Error: ${target.label}: ${message}`);
            CliTelemetry.sendEvent("CLI.Error", errorTelemetry(error));
        }
    }

    if (!stdoutMode && !options.quiet && targets.length > 1) {
        const verb = options.check ? "would be reformatted" : "reformatted";
        console.log(
            `${targets.length} file(s) processed: ${changedCount} ${verb}` +
                (errors > 0 ? `, ${errors} error(s)` : "") +
                "."
        );
    }

    return errors > 0 || (options.check && changedCount > 0) ? 1 : 0;
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);

    if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
        printUsage();
        process.exit(0);
    }
    if (args.includes("--version")) {
        console.log(readVersion());
        process.exit(0);
    }

    let exitCode: number;
    try {
        exitCode = await run(parseArgs(args));
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        if (error instanceof UsageError) {
            console.error("Run 'abl-format --help' for usage.");
        } else {
            CliTelemetry.sendEvent("CLI.Error", errorTelemetry(error));
        }
        exitCode = 1;
    }

    await CliTelemetry.dispose();
    process.exit(exitCode);
}

function printUsage() {
    console.log(`
abl-format - OpenEdge ABL Code Formatter CLI

USAGE:
  abl-format <file> [OPTIONS]                 Print the formatted file to stdout
  abl-format <file|dir>... --check [OPTIONS]  Report files that need formatting
  abl-format <file|dir>... --write [OPTIONS]  Format files in place
  abl-format - [OPTIONS]                      Read from stdin, print to stdout

Directories are searched recursively for ${[...ABL_EXTENSIONS].join(", ")} files
(skipping node_modules and folders starting with ".").

OPTIONS:
  --write, -w        Write formatted code back to the file(s)
  --check, -c        Exit 1 if any file would be reformatted
  --quiet, -q        Only print files that change (and errors)
  --config <path>    Use this config file instead of the nearest .ablformatter.json
  --no-config        Ignore .ablformatter.json files; use default settings
  --tab-size <n>     Indentation width (overrides "tabSize" in the config; default 4)
  --telemetry        Enable CLI telemetry if a telemetry key is available
  --verbose, -v      Show verbose output on stderr
  --version          Print the formatter version
  --help, -h         Show this help message

EXIT CODES:
  0  Success (with --check: every file is already formatted)
  1  --check found files to reformat, or an error occurred

EXAMPLES:
  abl-format myfile.p                       # print formatted code
  abl-format myfile.p --write               # format in place
  abl-format src --check                    # CI gate for a whole folder
  abl-format src --write --quiet            # format a folder, list changes only
  abl-format myfile.p --config team.json    # explicit config
  cat myfile.p | abl-format -               # stdin to stdout
`);
}

main().catch(async (error) => {
    console.error("Unexpected error:", error);
    CliTelemetry.sendEvent("CLI.FatalError", errorTelemetry(error));
    await CliTelemetry.dispose();
    process.exit(1);
});
