import * as assert from "node:assert";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";

suite("CLI Regression", function () {
    this.timeout(120000);
    const extensionRoot = path.resolve(__dirname, "../../../");
    const cliPath = path.join(extensionRoot, "out/cli/cli.js");
    const fixtureDir = path.join(
        extensionRoot,
        "resources/functionalTests/assign/9newLine-RightAlign-sameEndDot"
    );
    const settingsPath = path.join(
        extensionRoot,
        "resources/functionalTests/settings.json"
    );

    test("formats a fixture copy through the built CLI and stays idempotent", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-regression-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        const originalInput = fs.readFileSync(path.join(fixtureDir, "input.p"), "utf8");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), tempInputPath);

        const writeResult = spawnSync(process.execPath, [
            cliPath,
            tempInputPath,
            "--write",
            "--config",
            settingsPath,
        ], {
            encoding: "utf8",
            env: {
                ...process.env,
                ABL_FORMATTER_QUIET: "1",
                NODE_PATH: nodePathDir,
            },
        });

        assert.strictEqual(writeResult.status, 0, writeResult.stderr);

        const formatted = fs.readFileSync(tempInputPath, "utf8");

        assert.notStrictEqual(normalize(formatted), normalize(originalInput));
        assert.match(writeResult.stdout, /Formatted:/);

        const checkResult = spawnSync(process.execPath, [
            cliPath,
            tempInputPath,
            "--check",
            "--config",
            settingsPath,
        ], {
            encoding: "utf8",
            env: {
                ...process.env,
                ABL_FORMATTER_QUIET: "1",
                NODE_PATH: nodePathDir,
            },
        });

        assert.strictEqual(checkResult.status, 0, checkResult.stderr);
        assert.match(checkResult.stdout, /already formatted/);
    });

    test("exposes telemetry opt-in without breaking help or formatting", () => {
        const helpResult = spawnSync(process.execPath, [cliPath, "--help"], {
            encoding: "utf8",
            env: {
                ...process.env,
                NODE_PATH: createVscodeModulePath(
                    fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-help-")),
                    extensionRoot
                ),
            },
        });

        assert.strictEqual(helpResult.status, 0, helpResult.stderr);
        assert.match(helpResult.stdout, /--telemetry/);

        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-telemetry-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), tempInputPath);

        const telemetryResult = spawnSync(process.execPath, [
            cliPath,
            tempInputPath,
            "--write",
            "--config",
            settingsPath,
            "--telemetry",
        ], {
            encoding: "utf8",
            env: {
                ...process.env,
                ABL_FORMATTER_QUIET: "1",
                ABL_FORMATTER_TELEMETRY: "1",
                ABL_FORMATTER_TELEMETRY_KEY: "InstrumentationKey=00000000-0000-0000-0000-000000000000",
                NODE_PATH: nodePathDir,
            },
        });

        assert.strictEqual(telemetryResult.status, 0, telemetryResult.stderr);
        assert.match(telemetryResult.stdout, /Formatted:/);
    });

    test("exits 1 with an error message when the file does not exist", () => {
        const nodePathDir = createVscodeModulePath(
            fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-missing-file-")),
            extensionRoot
        );

        const result = spawnSync(process.execPath, [
            cliPath,
            path.join(os.tmpdir(), "this-file-does-not-exist.p"),
        ], {
            encoding: "utf8",
            env: { ...process.env, NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /File not found/);
    });

    test("a nonexistent --config path exits 1 instead of silently using defaults", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-badconfig-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), tempInputPath);

        const result = spawnSync(process.execPath, [
            cliPath,
            tempInputPath,
            "--check",
            "--config",
            path.join(tempDir, "does-not-exist.json"),
        ], {
            encoding: "utf8",
            env: { ...process.env, NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /Config file not found/);
    });

    test("an invalid config file exits 1 instead of silently using defaults", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-invalidconfig-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        fs.copyFileSync(path.join(fixtureDir, "target.p"), tempInputPath);
        const configPath = path.join(tempDir, "broken.json");
        fs.writeFileSync(configPath, "{ not json", "utf8");

        const result = spawnSync(process.execPath, [
            cliPath, tempInputPath, "--check", "--config", configPath,
        ], {
            encoding: "utf8",
            env: { ...process.env, NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /Could not parse config file/);
    });

    test("--check exits 1 and reports that a file would be reformatted", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-check-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), tempInputPath);

        const checkResult = spawnSync(process.execPath, [
            cliPath,
            tempInputPath,
            "--check",
            "--config",
            settingsPath,
        ], {
            encoding: "utf8",
            env: {
                ...process.env,
                ABL_FORMATTER_QUIET: "1",
                NODE_PATH: nodePathDir,
            },
        });

        assert.strictEqual(checkResult.status, 1);
        assert.match(checkResult.stdout, /would be reformatted/);
    });

    test("--config actually changes formatting output, not just the default settings", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-config-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        // No in-file override here: an override comment rightly beats --config.
        const inputPath = path.join(tempDir, "input.p");
        fs.writeFileSync(inputPath, "ASSIGN number1 = 2\n       number2 = 3333.\n", "utf8");

        const defaultResult = spawnSync(process.execPath, [
            cliPath,
            inputPath,
            "--config",
            settingsPath,
        ], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        const customSettingsPath = path.join(tempDir, "custom.ablformatter.json");
        // tabSize is not set by the fixture's formatterSettingsOverride comment,
        // which (correctly) beats the config file for the keys it does set.
        const customSettings = {
            ...JSON.parse(fs.readFileSync(settingsPath, "utf8")),
            tabSize: 2,
        };
        fs.writeFileSync(customSettingsPath, JSON.stringify(customSettings), "utf8");

        const customResult = spawnSync(process.execPath, [
            cliPath,
            inputPath,
            "--config",
            customSettingsPath,
        ], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(defaultResult.status, 0, defaultResult.stderr);
        assert.strictEqual(customResult.status, 0, customResult.stderr);
        assert.notStrictEqual(
            normalize(defaultResult.stdout),
            normalize(customResult.stdout)
        );
    });

    test("an in-file formatterSettingsOverride beats --config, as in the extension", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-override-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const inputPath = path.join(tempDir, "input.p");
        // The config file uses bare keys; the override uses prefixed ones.
        fs.writeFileSync(inputPath, [
            "/* formatterSettingsOverride */",
            '/*  { "AblFormatter.arrayAccessFormattingAddSpaceAfterComma": "No"} */',
            "",
            "VAR INT[] a = [1, 2, 3].",
            "",
        ].join("\n"), "utf8");

        const result = spawnSync(process.execPath, [
            cliPath,
            inputPath,
            "--config",
            settingsPath,
        ], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 0, result.stderr);
        assert.match(result.stdout, /\[1,2,3\]/);
    });

    test("--config before the filename formats the file, not the config", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-argorder-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), tempInputPath);

        // The config path does not start with "-", so a naive "first non-flag
        // argument" scan picks it as the input file and formats the JSON.
        const configFirst = spawnSync(process.execPath, [
            cliPath,
            "--config",
            settingsPath,
            tempInputPath,
        ], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        const fileFirst = spawnSync(process.execPath, [
            cliPath,
            tempInputPath,
            "--config",
            settingsPath,
        ], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(configFirst.status, 0, configFirst.stderr);
        assert.strictEqual(fileFirst.status, 0, fileFirst.stderr);

        // Both orders must produce the same formatted ABL, and neither may emit
        // the config file's JSON.
        assert.strictEqual(
            normalize(configFirst.stdout),
            normalize(fileFirst.stdout)
        );
        assert.doesNotMatch(configFirst.stdout, /"assignFormatting"/);
    });

    test("--check with multiple files checks every file and exits 1 if any needs formatting", () => {
        // Guards a CI false-negative: `abl-format a.p b.p --check` must not
        // stop after (or only look at) the first, already-formatted file.
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-multifile-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);

        const formatted = path.join(tempDir, "a-formatted.p");
        const unformatted = path.join(tempDir, "b-unformatted.p");
        fs.copyFileSync(path.join(fixtureDir, "target.p"), formatted);
        fs.copyFileSync(path.join(fixtureDir, "input.p"), unformatted);

        const result = spawnSync(process.execPath, [
            cliPath,
            formatted,
            unformatted,
            "--check",
            "--config",
            settingsPath,
        ], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 1, result.stderr);
        assert.match(result.stdout, /a-formatted\.p is already formatted/);
        assert.match(result.stdout, /b-unformatted\.p would be reformatted/);
        assert.match(result.stdout, /2 file\(s\) processed: 1 would be reformatted/);
    });

    test("printing to stdout rejects multiple files instead of concatenating them", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-multistdout-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const first = path.join(tempDir, "a.p");
        const second = path.join(tempDir, "b.p");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), first);
        fs.copyFileSync(path.join(fixtureDir, "input.p"), second);

        const result = spawnSync(process.execPath, [cliPath, first, second], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /accepts exactly one file/);
        assert.strictEqual(result.stdout, "");
    });

    test("a directory is searched recursively for ABL files, skipping dot-folders", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-dir-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const srcDir = path.join(tempDir, "src");
        fs.mkdirSync(path.join(srcDir, "nested"), { recursive: true });
        fs.mkdirSync(path.join(srcDir, ".hidden"));
        fs.copyFileSync(path.join(fixtureDir, "input.p"), path.join(srcDir, "nested", "deep.cls"));
        fs.copyFileSync(path.join(fixtureDir, "input.p"), path.join(srcDir, ".hidden", "skip.p"));
        fs.writeFileSync(path.join(srcDir, "notes.txt"), "not ABL", "utf8");

        const result = spawnSync(process.execPath, [
            cliPath, srcDir, "--write", "--config", settingsPath,
        ], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 0, result.stderr);
        assert.match(result.stdout, /Formatted: .*deep\.cls/);
        assert.strictEqual(
            normalize(fs.readFileSync(path.join(srcDir, "nested", "deep.cls"), "utf8")),
            normalize(fs.readFileSync(path.join(fixtureDir, "target.p"), "utf8"))
        );
        assert.strictEqual(
            fs.readFileSync(path.join(srcDir, ".hidden", "skip.p"), "utf8"),
            fs.readFileSync(path.join(fixtureDir, "input.p"), "utf8")
        );
    });

    test("an empty directory is an error rather than a silent pass", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-emptydir-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const emptyDir = path.join(tempDir, "empty");
        fs.mkdirSync(emptyDir);

        const result = spawnSync(process.execPath, [cliPath, emptyDir, "--check"], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /No ABL files/);
    });

    test("reads from stdin with '-' and writes the formatted code to stdout", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-stdin-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);

        const result = spawnSync(process.execPath, [cliPath, "-", "--config", settingsPath], {
            encoding: "utf8",
            input: fs.readFileSync(path.join(fixtureDir, "input.p"), "utf8"),
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 0, result.stderr);
        assert.strictEqual(
            normalize(result.stdout),
            normalize(fs.readFileSync(path.join(fixtureDir, "target.p"), "utf8"))
        );
    });

    test("uses the nearest .ablformatter.json unless --config or --no-config is given", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-discover-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const nestedDir = path.join(tempDir, "project", "src");
        fs.mkdirSync(nestedDir, { recursive: true });
        const inputPath = path.join(nestedDir, "block.p");
        fs.writeFileSync(inputPath, "DO:\nMESSAGE \"x\".\nEND.\n", "utf8");
        fs.writeFileSync(
            path.join(tempDir, "project", ".ablformatter.json"),
            JSON.stringify({ tabSize: 2 }),
            "utf8"
        );
        const env = { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir };

        const discovered = spawnSync(process.execPath, [cliPath, inputPath], { encoding: "utf8", env });
        const ignored = spawnSync(process.execPath, [cliPath, inputPath, "--no-config"], { encoding: "utf8", env });

        assert.strictEqual(discovered.status, 0, discovered.stderr);
        assert.strictEqual(ignored.status, 0, ignored.stderr);
        assert.strictEqual(discovered.stdout, "DO:\n  MESSAGE \"x\".\nEND.\n");
        assert.strictEqual(ignored.stdout, "DO:\n    MESSAGE \"x\".\nEND.\n");
    });

    test("a formatterSettingsOverride comment beats the config file, prefixed or not", () => {
        // The config uses unprefixed keys ("assignFormattingEndDotLocation")
        // while the in-file override uses prefixed ones; the override must win.
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-override-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const inputPath = path.join(tempDir, "input.p");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), inputPath);

        const result = spawnSync(process.execPath, [cliPath, inputPath, "--config", settingsPath], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 0, result.stderr);
        assert.strictEqual(
            normalize(result.stdout),
            normalize(fs.readFileSync(path.join(fixtureDir, "target.p"), "utf8"))
        );
    });

    test("--tab-size changes block indentation", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-tabsize-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const inputPath = path.join(tempDir, "block.p");
        fs.writeFileSync(inputPath, "DO:\nMESSAGE \"x\".\nEND.\n", "utf8");
        const env = { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir };

        const two = spawnSync(process.execPath, [cliPath, inputPath, "--no-config", "--tab-size", "2"], { encoding: "utf8", env });
        const invalid = spawnSync(process.execPath, [cliPath, inputPath, "--tab-size=0"], { encoding: "utf8", env });

        assert.strictEqual(two.status, 0, two.stderr);
        assert.strictEqual(two.stdout, "DO:\n  MESSAGE \"x\".\nEND.\n");
        assert.strictEqual(invalid.status, 1);
        assert.match(invalid.stderr, /Invalid tabSize/);
    });

    test("--version prints the package version", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-version-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const pkg = JSON.parse(fs.readFileSync(path.join(extensionRoot, "package.json"), "utf8"));

        const result = spawnSync(process.execPath, [cliPath, "--version"], {
            encoding: "utf8",
            env: { ...process.env, NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 0, result.stderr);
        assert.strictEqual(result.stdout.trim(), pkg.version);
    });

    test("--config without a value exits 1 instead of silently using defaults", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-noconfigval-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), tempInputPath);

        const result = spawnSync(process.execPath, [cliPath, tempInputPath, "--config"], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /--config requires a value/);
    });

    test("an unknown option exits 1 instead of silently ignoring it", () => {
        // `--chek` used to be ignored: the CLI printed to stdout and exited 0,
        // so a typo in a CI formatting gate always passed.
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-unknown-flag-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), tempInputPath);

        const result = spawnSync(process.execPath, [cliPath, tempInputPath, "--chek"], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /Unknown option: --chek/);
    });

    test("stdout output is byte-identical to what --write saves", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-stdout-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), tempInputPath);
        const env = { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir };

        const stdoutResult = spawnSync(process.execPath, [
            cliPath, tempInputPath, "--config", settingsPath,
        ], { encoding: "utf8", env });
        const writeResult = spawnSync(process.execPath, [
            cliPath, tempInputPath, "--write", "--config", settingsPath,
        ], { encoding: "utf8", env });

        assert.strictEqual(stdoutResult.status, 0, stdoutResult.stderr);
        assert.strictEqual(writeResult.status, 0, writeResult.stderr);
        assert.strictEqual(stdoutResult.stdout, fs.readFileSync(tempInputPath, "utf8"));
    });

    test("an invalid telemetry key is rejected without crashing or blocking output", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-bad-telemetry-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        fs.copyFileSync(path.join(fixtureDir, "input.p"), tempInputPath);

        const result = spawnSync(process.execPath, [
            cliPath,
            tempInputPath,
            "--write",
            "--config",
            settingsPath,
            "--telemetry",
        ], {
            encoding: "utf8",
            env: {
                ...process.env,
                ABL_FORMATTER_QUIET: "1",
                ABL_FORMATTER_TELEMETRY: "1",
                ABL_FORMATTER_TELEMETRY_KEY: "not-a-real-key",
                NODE_PATH: nodePathDir,
            },
        });

        assert.strictEqual(result.status, 0, result.stderr);
        assert.match(result.stdout, /Formatted:/);
    });

    // Windows-1252 / ISO-8859-1 source must round-trip byte-for-byte: decoding it
    // as UTF-8 turns every non-ASCII byte into U+FFFD, and --write would save that.
    const NON_ASCII_LINE = '/* (c) "\u00a9" Gr\u00f6\u00dfe \u00e4 */\n';
    const REPLACEMENT_CHAR_UTF8 = Buffer.from([0xef, 0xbf, 0xbd]);

    function nonUtf8Input(): Buffer {
        const ascii = fs.readFileSync(path.join(fixtureDir, "input.p"), "utf8");
        return Buffer.from(ascii + NON_ASCII_LINE, "latin1");
    }

    function assertNonAsciiBytesKept(output: Buffer): void {
        assert.ok(
            !output.includes(REPLACEMENT_CHAR_UTF8),
            "output contains U+FFFD: non-UTF-8 source was decoded as UTF-8"
        );
        assert.ok(
            output.includes(Buffer.from(NON_ASCII_LINE.trimEnd(), "latin1")),
            "the Windows-1252 line was not preserved byte-for-byte"
        );
    }

    test("--write keeps Windows-1252 characters byte-for-byte", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-cp1252-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        const input = nonUtf8Input();
        fs.writeFileSync(tempInputPath, input);
        const env = { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir };

        const writeResult = spawnSync(process.execPath, [
            cliPath, tempInputPath, "--write", "--config", settingsPath,
        ], { encoding: "utf8", env });

        assert.strictEqual(writeResult.status, 0, writeResult.stderr);
        assert.match(writeResult.stdout, /Formatted:/);
        const written = fs.readFileSync(tempInputPath);
        assert.ok(!written.equals(input), "the fixture should have been reformatted");
        assertNonAsciiBytesKept(written);

        const checkResult = spawnSync(process.execPath, [
            cliPath, tempInputPath, "--check", "--config", settingsPath,
        ], { encoding: "utf8", env });
        assert.strictEqual(checkResult.status, 0, checkResult.stderr);
        assert.match(checkResult.stdout, /already formatted/);
    });

    test("stdin to stdout keeps Windows-1252 characters byte-for-byte", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-cp1252-stdin-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);

        const result = spawnSync(process.execPath, [cliPath, "-", "--config", settingsPath], {
            input: nonUtf8Input(),
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 0, result.stderr.toString());
        assertNonAsciiBytesKept(result.stdout);
    });

    test("--write keeps a UTF-8 BOM and UTF-8 characters", () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "abl-cli-utf8bom-"));
        const nodePathDir = createVscodeModulePath(tempDir, extensionRoot);
        const tempInputPath = path.join(tempDir, "input.p");
        const bom = Buffer.from([0xef, 0xbb, 0xbf]);
        const ascii = fs.readFileSync(path.join(fixtureDir, "input.p"), "utf8");
        fs.writeFileSync(tempInputPath, Buffer.concat([bom, Buffer.from(ascii + NON_ASCII_LINE, "utf8")]));

        const result = spawnSync(process.execPath, [
            cliPath, tempInputPath, "--write", "--config", settingsPath,
        ], {
            encoding: "utf8",
            env: { ...process.env, ABL_FORMATTER_QUIET: "1", NODE_PATH: nodePathDir },
        });

        assert.strictEqual(result.status, 0, result.stderr);
        const written = fs.readFileSync(tempInputPath);
        assert.ok(written.subarray(0, 3).equals(bom), "the UTF-8 BOM was dropped");
        assert.ok(
            written.includes(Buffer.from(NON_ASCII_LINE.trimEnd(), "utf8")),
            "UTF-8 characters were not preserved"
        );
    });
});

function normalize(text: string): string {
    return text.replaceAll("\r\n", "\n").trimEnd();
}

function createVscodeModulePath(tempDir: string, extensionRoot: string): string {
    const nodeModulesDir = path.join(tempDir, "node_modules");
    const vscodeDir = path.join(nodeModulesDir, "vscode");
    fs.mkdirSync(vscodeDir, { recursive: true });

    const stubPath = path.join(extensionRoot, "src/cli/vscode-stub.js");
    fs.writeFileSync(
        path.join(vscodeDir, "index.js"),
        `module.exports = require(${JSON.stringify(stubPath)});\n`,
        "utf8"
    );

    return nodeModulesDir;
}