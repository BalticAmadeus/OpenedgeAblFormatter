import * as fs from "node:fs/promises";
import * as path from "node:path";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const namespaceRoots = [
    "ablunit", "businesscomponents", "corelib", "netlib",
    "rules", "seclib", "serveradmin",
];

export interface CompilationUnit {
    failed: boolean;
    messages: string[];
}

export interface CompilationResults {
    units: Map<string, CompilationUnit>;
    outputs: Set<string>;
}

export function compareOutputNames(a: string, b: string): number {
    const lowerA = a.toLowerCase();
    const lowerB = b.toLowerCase();
    return lowerA < lowerB ? -1 : lowerA > lowerB ? 1 : a < b ? -1 : a > b ? 1 : 0;
}

export function getCompilationRegressions(
    before: CompilationResults,
    after: CompilationResults,
    knownFailures: string[]
): string[] {
    return [...before.units].filter(([source, result]) =>
        !source.endsWith(".i") && !result.failed &&
        (after.units.get(source)?.failed !== false || !after.outputs.has(getRCodeName(source))) &&
        !knownFailures.includes(getRCodeName(source))
    ).map(([source]) => source);
}

export function getRCodeName(source: string): string {
    const parts = source.replaceAll("\\", "/").split("/");
    if (source.endsWith(".cls") && namespaceRoots.includes(parts[0])) {
        parts.shift();
    }
    return parts.join("_").replace(/\.(p|w|cls|i)$/, ".r");
}

export function parseCompilationResults(
    diagnostics: string,
    outputs: string,
    sources: string[]
): CompilationResults {
    const expected = new Set(sources);
    const units = new Map<string, CompilationUnit>();
    const messageCounts = new Map<string, number>();
    let completed = false;
    for (const line of diagnostics.split(/\r?\n/).filter(Boolean)) {
        const [type, source, failed, count] = line.split("\t");
        if (type === "RESULT") {
            if (!expected.has(source) || units.has(source) ||
                !["yes", "no"].includes(failed) || !/^\d+$/.test(count)) {
                throw new Error(`Invalid compiler result: ${line}`);
            }
            units.set(source, { failed: failed === "yes", messages: [] });
            messageCounts.set(source, Number(count));
        } else if (type === "MESSAGE") {
            const unit = units.get(source);
            if (!unit) {
                throw new Error(`Compiler message has no source result: ${line}`);
            }
            unit.messages.push(line.split("\t").slice(2).join(": "));
        } else if (type === "COMPLETE") {
            if (completed || Number(source) !== sources.length) {
                throw new Error(`Invalid compiler completion: ${line}`);
            }
            completed = true;
        } else if (type !== "VERSION") {
            throw new Error(`Unexpected compiler diagnostic: ${line}`);
        }
    }
    if (!completed || units.size !== expected.size || expected.size === 0) {
        throw new Error(`Incomplete compilation: ${units.size}/${expected.size} sources`);
    }
    for (const [source, unit] of units) {
        if (unit.messages.length !== messageCounts.get(source)) {
            throw new Error(`Missing compiler messages for ${source}`);
        }
    }
    const names = outputs.split(/\r?\n/).filter(Boolean)
        .map(name => name.replaceAll("/", "_"));
    if (names.length === 0) {
        throw new Error("Compilation produced no r-code outputs");
    }
    return { units, outputs: new Set(names) };
}

export async function prepareCompilationSources(checkout: string, runDirectory: string): Promise<string> {
    const before = path.join(runDirectory, "before");
    await execFileAsync("git", ["clone", "--local", "--no-hardlinks", "--no-checkout", checkout, before]);
    await execFileAsync("git", ["-c", "core.longpaths=true", "-C", before, "checkout", "HEAD", "--", "src"]);
    await fs.cp(path.join(before, "src"), path.join(runDirectory, "after", "src"), { recursive: true });
    const { stdout } = await execFileAsync("git", ["-C", before, "rev-parse", "HEAD"]);
    return stdout.trim();
}

export async function prepareSportsSchema(
    progressCfg: string,
    runDirectory: string,
    harnessDirectory: string
): Promise<string> {
    if (process.env.ABL_COMPILATION_SPORTS_SCHEMA) {
        const schema = path.resolve(process.env.ABL_COMPILATION_SPORTS_SCHEMA);
        await fs.access(schema);
        return schema;
    }
    const dlc = process.env.DLC || path.dirname(progressCfg);
    const executable = (name: string) => path.join(dlc, "bin", name + (process.platform === "win32" ? ".exe" : ""));
    const sampleDirectory = path.join(runDirectory, "sports-export");
    await fs.mkdir(sampleDirectory);
    const database = path.join(sampleDirectory, "sports");
    const schema = path.join(sampleDirectory, "sports.df");
    const env = { ...process.env, DLC: dlc };
    try {
        await execFileAsync(executable("prodb"), [database, path.join(dlc, "sports")], { env });
        await execFileAsync(executable("_progres"), [
            "-b", "-1", "-db", database, "-p",
            path.join(harnessDirectory, "export-sports.p"), "-param", schema,
        ], { env });
        if ((await fs.stat(schema)).size === 0) {
            throw new Error("The exported sports schema is empty");
        }
    } catch (error) {
        throw new Error(
            "Could not export the installed sports sample schema. Set DLC to the OpenEdge installation " +
            "or ABL_COMPILATION_SPORTS_SCHEMA to an existing sports .df export.",
            { cause: error }
        );
    }
    return schema;
}

export async function runCompilation(options: {
    sourceDirectory: string;
    bootstrapDirectory: string;
    resultsDirectory: string;
    harnessDirectory: string;
    sportsSchema: string;
    progressCfg: string;
    image: string;
}): Promise<CompilationResults> {
    await fs.mkdir(options.resultsDirectory, { recursive: true });
    await fs.writeFile(
        path.join(options.resultsDirectory, "roots.txt"),
        namespaceRoots.map(root => "/inputs/src/" + root).join(",") + "\n"
    );
    const args = [
        "run", "--rm", "--name", `abl-formatter-${randomUUID()}`, "--network", "none",
        "--cpus", "2", "--memory", "3g",
        "--tmpfs", "/work:rw,mode=1777,size=1g",
        "--tmpfs", "/inputs:rw,mode=1777,size=512m",
        "--mount", `type=bind,source=${options.sourceDirectory},target=/source,readonly`,
        "--mount", `type=bind,source=${options.bootstrapDirectory},target=/bootstrap,readonly`,
        "--mount", `type=bind,source=${options.resultsDirectory},target=/results`,
        "--mount", `type=bind,source=${options.harnessDirectory},target=/harness,readonly`,
        "--mount", `type=bind,source=${options.sportsSchema},target=/sports.df,readonly`,
        "--mount", `type=bind,source=${options.progressCfg},target=/usr/dlc/progress.cfg,readonly`,
        options.image, "bash", "-c",
        "sed 's/\\r$//' /harness/run.sh > /tmp/abl-formatter-run.sh && bash /tmp/abl-formatter-run.sh",
    ];
    await new Promise<void>((resolve, reject) => {
        const proc = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
        proc.stdout.on("data", data => process.stdout.write(data));
        proc.stderr.on("data", data => process.stderr.write(data));
        proc.once("error", reject);
        proc.once("close", code => {
            if (code === 0) {
                resolve();
            } else {
                reject(new Error(`Compilation container exited with code ${code}; see ${options.resultsDirectory}`));
            }
        });
    });
    const [diagnostics, outputs, sources] = await Promise.all([
        fs.readFile(path.join(options.resultsDirectory, "diagnostics.tsv"), "utf8"),
        fs.readFile(path.join(options.resultsDirectory, "outputs.txt"), "utf8"),
        fs.readFile(path.join(options.resultsDirectory, "sources.txt"), "utf8"),
    ]);
    return parseCompilationResults(diagnostics, outputs, sources.trim().split(/\r?\n/));
}
