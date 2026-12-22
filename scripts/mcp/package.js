#!/usr/bin/env node
/**
 * Build the zip that testers receive: the MCP server, the measurement scripts
 * and TESTING.md. Run it through `npm run package-mcp`, which builds the server first.
 *
 * Output: out/package/abl-compact-mcp-<version>.zip, containing one folder
 * abl-compact-mcp/ that runs on its own with Node 18+.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const repo = path.resolve(__dirname, "..", "..");
const built = path.join(repo, "out", "mcp");
const packageRoot = path.join(repo, "out", "package");
const staging = path.join(packageRoot, "abl-compact-mcp");

const FILES = [
    [path.join(built, "server.js"), "server.js"],
    [path.join(built, "tree-sitter.wasm"), "tree-sitter.wasm"],
    [path.join(built, "tree-sitter-abl.wasm"), "tree-sitter-abl.wasm"],
    [path.join(__dirname, "report.js"), "report.js"],
    [path.join(__dirname, "ab-run.js"), "ab-run.js"],
    [path.join(__dirname, "ab-analyze.js"), "ab-analyze.js"],
    [path.join(__dirname, "ab-stats.js"), "ab-stats.js"],
    [path.join(__dirname, "tasks.example.json"), "tasks.example.json"],
    [path.join(__dirname, "TESTING.md"), "TESTING.md"],
];

function fail(message) {
    console.error(`package-mcp: ${message}`);
    process.exit(1);
}

function git(args) {
    const result = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
    return result.status === 0 ? result.stdout.trim() : "";
}

function version() {
    const server = fs.readFileSync(path.join(repo, "src", "mcp", "server.ts"), "utf8");
    const match = server.match(/SERVER_VERSION = "([^"]+)"/);
    if (!match) {
        fail("SERVER_VERSION not found in src/mcp/server.ts");
    }
    const commit = git(["rev-parse", "--short", "HEAD"]) || "nogit";
    const dirty = git(["status", "--porcelain"]) ? "-dirty" : "";
    return `${match[1]}+${commit}${dirty}`;
}

function zip(zipFile) {
    fs.rmSync(zipFile, { force: true });
    const result = process.platform === "win32"
        ? spawnSync("powershell", ["-NoProfile", "-Command",
            `Compress-Archive -Path '${staging}' -DestinationPath '${zipFile}' -Force`], { encoding: "utf8" })
        : spawnSync("zip", ["-r", "-q", zipFile, path.basename(staging)], { cwd: packageRoot, encoding: "utf8" });
    if (result.status !== 0) {
        fail(`could not create the zip: ${result.stderr || result.error}`);
    }
}

function main() {
    for (const [source] of FILES) {
        if (!fs.existsSync(source)) {
            fail(`${source} is missing; run npm run package-mcp (it builds the server first)`);
        }
    }
    const packageVersion = version();
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging, { recursive: true });
    for (const [source, target] of FILES) {
        fs.copyFileSync(source, path.join(staging, target));
    }
    fs.writeFileSync(path.join(staging, "VERSION.txt"),
        `${packageVersion}\nbuilt ${new Date().toISOString()}\n`);

    const zipFile = path.join(packageRoot, `abl-compact-mcp-${packageVersion.replace(/\+/g, "-")}.zip`);
    zip(zipFile);
    console.log(`Package ${packageVersion}`);
    console.log(`  folder: ${staging}`);
    console.log(`  zip:    ${zipFile}`);
    if (packageVersion.endsWith("-dirty")) {
        console.log("Note: built from uncommitted changes. Commit first for a version you can trace.");
    }
}

main();
