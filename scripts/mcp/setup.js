#!/usr/bin/env node
/**
 * Build the abl-compact MCP server from this repo and register it with
 * Claude Code for one ABL project, or remove it again.
 *
 * Usage (from the repo root):
 *   npm run mcp-setup  -- <ABL project folder>
 *   npm run mcp-remove -- <ABL project folder>
 *
 * The project folder is the one you start `claude` in. The server is added
 * with local scope: it is stored in your own Claude Code config for that
 * folder only, nothing is written into the project's files, and nobody else
 * is affected. The server's usage log (.abl-mcp/) is added to the project's
 * .git/info/exclude so it never shows up in git status.
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const NAME = "abl-compact";
const repoRoot = path.resolve(__dirname, "..", "..");
const serverJs = path.join(repoRoot, "out", "mcp", "server.js");

function fail(message) {
    console.error(`\nError: ${message}`);
    process.exit(1);
}

/** On Windows `npm` and `claude` may be .cmd shims, which need a shell; quote every argument for it. */
function run(cmd, args, cwd, inherit = false) {
    const settings = { cwd, encoding: "utf8", stdio: inherit ? "inherit" : "pipe" };
    if (process.platform !== "win32") {
        return spawnSync(cmd, args, settings);
    }
    const command = [cmd, ...args].map((arg) => `"${arg.replace(/"/g, '\\"')}"`).join(" ");
    return spawnSync(command, { ...settings, shell: true });
}

/**
 * Run npm. Under `npm run`, use the npm that started us: on Windows a nested
 * `npm.cmd` can resolve its own install wrongly and fail.
 */
function npm(args) {
    const npmCli = process.env.npm_execpath;
    if (npmCli && /\.c?js$/i.test(npmCli)) {
        return spawnSync(process.execPath, [npmCli, ...args], { cwd: repoRoot, stdio: "inherit" });
    }
    return run("npm", args, repoRoot, true);
}

function output(result) {
    return `${result.stdout || ""}${result.stderr || ""}`.trim();
}

function projectFolder(arg) {
    if (!arg) {
        fail("give the ABL project folder, e.g.\n  npm run mcp-setup -- C:/work/my-abl-app");
    }
    const folder = path.resolve(arg);
    if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
        fail(`not a folder: ${folder}`);
    }
    return folder;
}

function requireClaude(manualCommand) {
    const result = run("claude", ["--version"], repoRoot);
    if (result.status !== 0) {
        fail(
            "the `claude` command was not found on PATH. Install Claude Code, or run this yourself\n" +
                `in the project folder:\n  ${manualCommand}`
        );
    }
}

function build() {
    if (!fs.existsSync(path.join(repoRoot, "node_modules", "@modelcontextprotocol", "sdk"))) {
        console.log("Installing dependencies (npm ci)...");
        if (npm(["ci"]).status !== 0) {
            fail("npm ci failed; see the output above.");
        }
    }
    console.log("Building the server (npm run build-mcp)...");
    if (npm(["run", "build-mcp"]).status !== 0) {
        fail("the build failed; see the output above.");
    }
    for (const file of ["server.js", "tree-sitter.wasm", "tree-sitter-abl.wasm"]) {
        if (!fs.existsSync(path.join(repoRoot, "out", "mcp", file))) {
            fail(`the build did not produce out/mcp/${file}.`);
        }
    }
}

/** Keep the server's log folder out of the project's git status. */
function excludeLog(folder) {
    const gitPath = run("git", ["rev-parse", "--git-path", "info/exclude"], folder);
    if (gitPath.status !== 0) {
        return "not a git repository, nothing to exclude";
    }
    const exclude = path.resolve(folder, gitPath.stdout.trim());
    const current = fs.existsSync(exclude) ? fs.readFileSync(exclude, "utf8") : "";
    if (current.split(/\r?\n/).some((line) => line.trim() === ".abl-mcp/")) {
        return "already in .git/info/exclude";
    }
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    const separator = current === "" || current.endsWith("\n") ? "" : "\n";
    fs.appendFileSync(exclude, `${separator}.abl-mcp/\n`);
    return "added to .git/info/exclude";
}

function setup(folder) {
    const serverArg = serverJs.replace(/\\/g, "/");
    const addArgs = ["mcp", "add", "--scope", "local", NAME, "--", "node", serverArg];
    requireClaude(`claude ${addArgs.slice(0, -1).join(" ")} "${serverArg}"`);
    build();

    // Replace an earlier registration (e.g. one pointing at an unzipped package).
    run("claude", ["mcp", "remove", "--scope", "local", NAME], folder);
    const added = run("claude", addArgs, folder);
    if (added.status !== 0) {
        fail(`claude mcp add failed:\n${output(added)}`);
    }
    const excluded = excludeLog(folder);

    console.log(`
Done. ${NAME} is registered for:
  ${folder}
Server: ${serverArg}
Usage log: ${path.join(folder, ".abl-mcp", "usage.jsonl")} (${excluded})

Next:
  1. Start (or restart) Claude Code in that folder and run /mcp:
     ${NAME} should show as connected.
  2. Work as usual. Claude uses abl_read_compact for ABL files it only needs
     for context, and the normal Read tool for files it edits. To see it work,
     ask e.g. "Use abl_read_compact to read <some .p file> and summarise it".
  3. After a week or two, from this repo:
     npm run mcp-report -- --project "${folder.replace(/\\/g, "/")}"

After you change the minifier or server code, run npm run build-mcp and
restart Claude Code. To unregister: npm run mcp-remove -- "${folder.replace(/\\/g, "/")}"`);
}

function remove(folder) {
    const removeArgs = ["mcp", "remove", "--scope", "local", NAME];
    requireClaude(`claude ${removeArgs.join(" ")}`);
    const removed = run("claude", removeArgs, folder);
    if (removed.status !== 0) {
        fail(`claude mcp remove failed:\n${output(removed)}`);
    }
    console.log(`Removed ${NAME} for ${folder}. Restart Claude Code there to drop it.
The usage log in .abl-mcp/ was kept; delete it if you no longer need it.`);
}

const [mode, arg] = process.argv.slice(2);
if (mode === "add") {
    setup(projectFolder(arg));
} else if (mode === "remove") {
    remove(projectFolder(arg));
} else {
    fail("usage: node scripts/mcp/setup.js add|remove <ABL project folder>");
}
