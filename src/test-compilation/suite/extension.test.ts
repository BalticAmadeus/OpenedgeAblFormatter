// OpenEdge ABL Formatter - Compilation Tests
// This test suite validates that the formatter doesn't break OpenEdge compilation

import * as assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { exec, execFile } from "node:child_process";
import { promisify } from "node:util";
import * as readline from "node:readline";
import * as vscode from "vscode";
import { Test } from "mocha";
import { AblParserHelper } from "../../parser/AblParserHelper";
import { FileIdentifier } from "../../model/FileIdentifier";
import { FormattingEngine } from "../../formatterFramework/FormattingEngine";
import { ConfigurationManager } from "../../utils/ConfigurationManager";
import Parser from "web-tree-sitter";
import { enableFormatterDecorators } from "../../formatterFramework/enableFormatterDecorators";
import { DebugManagerMock } from "./DebugManagerMock";
import { EOL } from "../../model/EOL";
import {
    CompilationResults, compareOutputNames, getCompilationRegressions, getRCodeName, prepareCompilationSources,
    prepareSportsSchema, runCompilation,
} from "../compilation";

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

// Global path variables
const extensionDevelopmentPath = path.resolve(__dirname, "../../../");
const adeSourceCodePath = path.resolve(
    __dirname,
    "../../../resources/ade-sourceCode"
);
let adeSourcePath: string;
let srcBeforePath: string;
const compilatedFilesPath = path.resolve(
    __dirname,
    "../../../resources/compilationTests/_compilatedFiles.txt"
);
const testResultsDir = path.join(
    extensionDevelopmentPath,
    "resources/testResults/compilationTests"
);
const compilationTestsPath = path.join(
    extensionDevelopmentPath,
    "resources/compilationTests"
);

const knownFailures: string[] = getFailedTestCases(compilationTestsPath);
console.log(`📋 Loaded ${knownFailures.length} known compilation failures`);

let beforeResults: CompilationResults;
let afterResults: CompilationResults;
let createdFiles: Set<string> = new Set();
let testRunDir: string = "";

suite("Compilation Tests", function () {
    const compilationSuite = this;
    // Increase timeout for Docker operations
    this.timeout(3600000); // 60 minutes

    suiteTeardown(() => {
        vscode.window.showInformationMessage(
            "✓ Full compilation test completed."
        );
    });

    suiteSetup(async () => {
        await checkDockerDesktopApp();
        const image = await copyDockerImg();
        await cloneAdeSourceCode();
        testRunDir = await createResultsFolder();
        const revision = await prepareCompilationSources(adeSourceCodePath, testRunDir);
        srcBeforePath = path.join(testRunDir, "before", "src");
        adeSourcePath = path.join(testRunDir, "after", "src");
        const progressCfg = await findProgressCfg();
        const sportsSchema = await prepareSportsSchema(progressCfg, testRunDir, compilationTestsPath);
        await fs.promises.writeFile(
            path.join(testRunDir, "environment.json"),
            JSON.stringify({ adeRevision: revision, dockerImage: image }, null, 2)
        );
        const compile = (phase: "before" | "after") => runCompilation({
            sourceDirectory: phase === "before" ? srcBeforePath : adeSourcePath,
            bootstrapDirectory: srcBeforePath,
            resultsDirectory: path.join(testRunDir, phase, "compilation"),
            harnessDirectory: compilationTestsPath,
            sportsSchema, progressCfg, image,
        });
        beforeResults = await compile("before");
        const expectedFiles = [...beforeResults.outputs].sort(compareOutputNames);
        const baseline = expectedFiles.join("\n") + "\n";
        await Promise.all([
            fs.promises.writeFile(compilatedFilesPath, baseline),
            fs.promises.writeFile(path.join(testRunDir, "_compilatedFiles.txt"), baseline),
        ]);
        await fs.promises.writeFile(
            path.join(testRunDir, "_originalFailures.json"),
            JSON.stringify(Object.fromEntries(
                [...beforeResults.units].filter(([, result]) => result.failed)
            ), null, 2)
        );
        await formatAdeSrc();
        afterResults = await compile("after");
        createdFiles = afterResults.outputs;
        await fs.promises.writeFile(
            path.join(testRunDir, "_formattedCompFiles.txt"),
            [...createdFiles].sort(compareOutputNames).join("\n")
        );
        console.log(`Generating ${expectedFiles.length} individual compilation tests`);
        for (const expectedFile of expectedFiles) {
            compilationSuite.addTest(new Test(`Compilation test: ${expectedFile}`, async () => {
                await compilationTest(expectedFile, createdFiles);
            }));
        }
    });

    test("All original standalone compilations survive formatting", async () => {
        const regressions = getCompilationRegressions(beforeResults, afterResults, knownFailures);
        await fs.promises.writeFile(
            path.join(testRunDir, "_sourceRegressions.json"),
            JSON.stringify(Object.fromEntries(regressions.map(source =>
                [source, afterResults.units.get(source)]
            )), null, 2)
        );
        for (const source of regressions) {
            await copySourceArtifacts(source);
        }
        assert.strictEqual(regressions.length, 0,
            `${regressions.length} standalone compilation regressions; see _sourceRegressions.json:\n` +
            regressions.join("\n"));
    });
});

async function promptForProgressCfgPath(): Promise<string> {
    return new Promise((resolve, reject) => {
        const rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
        });

        console.log("\n⚠️  Could not automatically find progress.cfg file.");
        console.log("Please provide the full path to your progress.cfg file:");
        console.log(String.raw`Example: C:\Progress\OpenEdge\progress.cfg`);

        rl.question("Enter full path to progress.cfg: ", (userPath) => {
            rl.close();

            if (!userPath.trim()) {
                reject(
                    new Error(
                        "No path provided. Please enter a valid path to progress.cfg"
                    )
                );
                return;
            }

            const trimmedPath = userPath.trim();

            // Validate that the file exists
            if (!fs.existsSync(trimmedPath)) {
                reject(
                    new Error(
                        `File not found: ${trimmedPath}. Please check the path and try again.`
                    )
                );
                return;
            }

            // Validate that it's actually a progress.cfg file
            if (!trimmedPath.toLowerCase().endsWith("progress.cfg")) {
                reject(
                    new Error(
                        `Invalid file: ${trimmedPath}. Please provide path to progress.cfg file.`
                    )
                );
                return;
            }

            console.log(`✓ Using progress.cfg from: ${trimmedPath}`);
            resolve(trimmedPath);
        });
    });
}

async function findProgressCfg(): Promise<string> {
    const commonPaths = [
        String.raw`C:\Progress\OpenEdge\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 12.8\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 12.7\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 12.6\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 12.5\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 12.4\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 12.3\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 12.2\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 12.1\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 12.0\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 11.7\progress.cfg`,
        String.raw`C:\Progress\OpenEdge 11.6\progress.cfg`,
        String.raw`C:\OpenEdge\progress.cfg`,
        String.raw`C:\dlc\progress.cfg`,
    ];

    console.log("Searching for progress.cfg file...");

    for (const configPath of commonPaths) {
        if (fs.existsSync(configPath)) {
            console.log(`✓ Found progress.cfg at: ${configPath}`);
            return configPath;
        }
    }

    // Check if DLC environment variable is set
    const dlcPath = process.env.DLC;
    if (dlcPath) {
        const configPath = path.join(dlcPath, "progress.cfg");
        if (fs.existsSync(configPath)) {
            console.log(
                `✓ Found progress.cfg via DLC environment variable: ${configPath}`
            );
            return configPath;
        }
    }

    // If not found anywhere, prompt user for manual input
    console.log("❌ Could not find progress.cfg in any standard locations:");
    for (const p of commonPaths) {
        console.log(`   - ${p}`);
    }
    console.log(`   - DLC environment variable (${dlcPath || "not set"})`);

    try {
        return await promptForProgressCfgPath();
    } catch (error) {
        throw new Error(
            `Failed to locate progress.cfg file: ${
                error instanceof Error ? error.message : error
            }`
        );
    }
}

async function checkDockerDesktopApp(): Promise<void> {
    console.log("Checking if Docker Desktop is running...");
    try {
        await execAsync("docker info");
        console.log("✓ Docker Desktop is running and accessible");
    } catch (error) {
        console.error("❌ Docker Desktop is not running or not accessible");
        throw new Error(
            `Docker Desktop is not available. Please start Docker Desktop and ensure it's running properly:
            ${error instanceof Error ? error.message : error}`
        );
    }
}

async function copyDockerImg(): Promise<string> {
    const imageName = "devbfvio/openedge-compiler:latest";

    try {
        console.log(`Checking if Docker image ${imageName} exists...`);
        await execAsync(`docker image inspect ${imageName}`);
        console.log("✓ Docker image already exists, skipping pull");
    } catch (error) {
        console.error(
            "Docker image not found, pulling from registry...",
            error
        );
        try {
            await execAsync(`docker pull ${imageName}`);
            console.log("✓ Docker image pulled successfully");
        } catch (pullError) {
            console.error("Failed to pull Docker image:", pullError);
            throw pullError;
        }
    }
    const { stdout } = await execFileAsync("docker", ["image", "inspect", imageName, "--format", "{{.Id}}"]);
    return stdout.trim();
}

async function cloneAdeSourceCode(): Promise<void> {
    console.log("Checking for ADE-Sourcecode repository...");

    if (fs.existsSync(adeSourceCodePath)) {
        if (!fs.existsSync(path.join(adeSourceCodePath, ".git"))) {
            throw new Error(`Not an ADE Git checkout: ${adeSourceCodePath}`);
        }
        console.log("Using existing ADE checkout HEAD without modifying its working tree.");
        return;
    }

    console.log("Cloning ADE-Sourcecode repository...");

    try {
        await execFileAsync("git", ["clone", "https://github.com/GytRag/ADE-Sourcecode", adeSourceCodePath]);

        console.log("✓ ADE-Sourcecode repository cloned successfully");

    } catch (error) {
        console.error("Failed to clone ADE-Sourcecode repository:", error);
        throw error;
    }
}

async function formatAdeSrc(): Promise<void> {
    console.log("Formatting ADE source code files...");

    if (!fs.existsSync(adeSourcePath)) {
        throw new Error(`ADE source directory not found: ${adeSourcePath}`);
    }

    try {
        // Function to detect EOL from file content (like in the test suites)
        function getFileEOL(fileText: string): string {
            if (fileText.includes("\r\n")) {
                return "\r\n";
            } else if (fileText.includes("\n")) {
                return "\n";
            } else if (fileText.includes("\r")) {
                return "\r";
            }
            return "\r\n"; // Default to Windows EOL
        }

        // Initialize parser
        await Parser.init();

        enableFormatterDecorators(); // This is crucial for formatter initialization!

        const debugManager = new DebugManagerMock();
        const parserHelper = new AblParserHelper(
            __dirname + "/../../../",
            debugManager
        );

        // Wait for parser to be fully loaded
        await parserHelper.awaitLanguage();

        // ABL file extensions to format
        const ablExtensions = new Set([".p", ".i", ".cls", ".w"]);
        let filesFormatted = 0;
        let filesSkipped = 0;

        // Recursive function to find and format ABL files
        // Helper function to format a single file
        const formatFile = async (fullPath: string, extension: string) => {
            if (ablExtensions.has(extension)) {
                try {
                    console.log(
                        `Formatting: ${path.relative(adeSourcePath, fullPath)}`
                    );

                    // Read file content
                    const content = fs.readFileSync(fullPath, "utf-8");

                    // Create formatting engine
                    const formatter = new FormattingEngine(
                        parserHelper,
                        new FileIdentifier(fullPath, 1),
                        ConfigurationManager.getInstance(),
                        debugManager
                    );

                    // Format the content (using detected EOL)
                    const detectedEOL = getFileEOL(content);
                    const formattedContent = formatter.formatText(
                        content,
                        new EOL(detectedEOL)
                    );

                    // Write formatted content back to file
                    fs.writeFileSync(fullPath, formattedContent, "utf-8");

                    filesFormatted++;
                } catch (error) {
                    const errorMessage =
                        error instanceof Error ? error.message : String(error);
                    const relativePath = path.relative(adeSourcePath, fullPath);

                    console.warn(
                        `Failed to format ${relativePath}: ${errorMessage}`
                    );
                    filesSkipped++;
                    throw error;
                }
            }
        };

        const formatDirectory = async (dirPath: string): Promise<void> => {
            try {
                const entries = fs.readdirSync(dirPath, {
                    withFileTypes: true,
                });

                for (const entry of entries) {
                    const fullPath = path.join(dirPath, entry.name);

                    if (entry.isDirectory()) {
                        // Recursively process subdirectories
                        await formatDirectory(fullPath);
                    } else if (entry.isFile()) {
                        const extension = path
                            .extname(entry.name)
                            .toLowerCase();
                        await formatFile(fullPath, extension);
                    }
                }
            } catch (error) {
                console.error(
                    `Error processing directory ${dirPath}: ${error}`
                );
                throw error;
            }
        };

        await formatDirectory(adeSourcePath);

        console.log(
            `✓ Formatting complete: ${filesFormatted} files formatted, ${filesSkipped} files skipped`
        );
    } catch (error) {
        console.error("Failed to format ADE source files:", error);
        throw error;
    }
}

async function createResultsFolder(): Promise<string> {
    const testRunTimestamp = new Date()
        .toLocaleString("lt-LT", {
            timeZone: "Europe/Vilnius",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
        })
        .replaceAll(/[/\s:]/g, "_");

    await fs.promises.mkdir(testResultsDir, { recursive: true });
    return fs.promises.mkdtemp(path.join(testResultsDir, testRunTimestamp + "_"));
}

async function copyFailedFiles(failedRFile: string): Promise<void> {
    for (const source of beforeResults.units.keys()) {
        if (getRCodeName(source) === failedRFile) {
            await copySourceArtifacts(source);
        }
    }
}

async function copySourceArtifacts(source: string): Promise<void> {
    const destination = path.join(testRunDir, "regressions", source);
    await fs.promises.mkdir(path.dirname(destination), { recursive: true });
    await Promise.all([
        fs.promises.copyFile(path.join(srcBeforePath, source), destination + ".before"),
        fs.promises.copyFile(path.join(adeSourcePath, source), destination + ".after"),
    ]);
}

function getFailedTestCases(filePath: string): string[] {
    const failedFilePath = path.join(filePath, "_failures.txt");

    // Check if the file exists to avoid errors
    if (!fs.existsSync(failedFilePath)) {
        console.log("Known Failures file does not exist!");
        return [];
    }

    // Read the file and split lines into an array
    const data = fs.readFileSync(failedFilePath, "utf8");
    const failures = data
        .split("\n")
        .map(line => line.trim())
        .filter((line) => line.trim() !== "" && !line.trim().startsWith("//"));

    console.log("Known failures list has ", failures.length, "cases");

    return failures;
}

function addFailedTestCase(
    filePath: string,
    fileName: string,
    failedCase: string
): void {
    const failedFilePath = path.join(filePath, fileName);

    // Append the failed test case to the file with a newline
    fs.appendFileSync(failedFilePath, failedCase + "\n", "utf8");
}

async function compilationTest(
    expectedFile: string,
    createdFiles: Set<string>
): Promise<void> {
    // Check if the expected file exists in the created files set
    if (!createdFiles.has(expectedFile)) {
        // Check if this is a known failure
        if (knownFailures.includes(expectedFile)) {
            console.log(`Known compilation issue: ${expectedFile}`);
            return; // Skip the failure - it's expected
        }

        // This is a NEW failure - record it and fail the test
        addFailedTestCase(testRunDir, "_failures.txt", expectedFile);

        // Copy before/after files for debugging
        await copyFailedFiles(expectedFile);

        assert.fail(
            `Expected file not found in compiled results: ${expectedFile}`
        );
    }

    // Regression detection: if test passes but file was marked as failing
    if (knownFailures.includes(expectedFile)) {
        addFailedTestCase(testRunDir, "_new_passes.txt", expectedFile);

        assert.fail(
            `File should fail but compilation succeeded: ${expectedFile}`
        );
    }
}
