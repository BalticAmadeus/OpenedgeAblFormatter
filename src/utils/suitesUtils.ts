import * as assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { join } from "node:path";
import Parser from "web-tree-sitter";
import { AblParserHelper } from "../parser/AblParserHelper";
import { FileIdentifier } from "../model/FileIdentifier";
import { FormattingEngine } from "../formatterFramework/FormattingEngine";
import { ConfigurationManager } from "./ConfigurationManager";
import { DebugManagerMock } from "../test-ast/suite/DebugManagerMock";
import { MetamorphicEngine } from "../mtest/MetamorphicEngine";
import { ISuiteConfig } from "./ISuiteConfig";
import { EOL } from "../model/EOL";

// Shared constants
export const extensionDevelopmentPath = path.resolve(__dirname, "../../");

// Determine extension resource path
export function getExtensionResourcePath(): string {
    if (globalThis.__ablFormatterExtensionContext?.extensionPath) {
        return globalThis.__ablFormatterExtensionContext.extensionPath;
    }
    return extensionDevelopmentPath;
}

export function getTestResultsDir(endpoint: string): string {
    return join(extensionDevelopmentPath, `resources/testResults/${endpoint}`);
}

export const stabilityTestDir = join(extensionDevelopmentPath, "resources/ade");
export const extensionsToFind = [".p", ".w", ".cls", ".i"];

export function getStabilityTestCases(): string[] {
    if (!fs.existsSync(stabilityTestDir)) {
        return [];
    }
    return getFilesWithExtensions(stabilityTestDir, extensionsToFind);
}

export function runGenericTest<TResult>(
    name: string,
    parserHelper: AblParserHelper,
    config: ISuiteConfig<TResult>,
    metamorphicEngine?: MetamorphicEngine<any>
): void {
    ConfigurationManager.getInstance();

    const beforeText = getSettingsOverride(true) + getInput(name);
    const beforeResult = config.processBeforeText(beforeText);
    const afterText = format(beforeText, name, parserHelper);
    const afterResult = config.processAfterText(afterText, parserHelper);

    if (beforeResult === null || afterResult === null) {
        return;
    }
    
    if (beforeResult === undefined || afterResult === undefined) {
        return;
    }

    const fileName = getTestCaseFileName(name);
    const knownFailures = getKnownFailures(config.knownFailuresFile);
    const currentTestRunDir = getTestRunDir(config.testType + "Tests");

    const hasMismatch = config.compareResults(
        beforeResult,
        afterResult,
        parserHelper
    );

    if (hasMismatch) {
        if (knownFailures.includes(fileName)) {
            console.log("Known issue");
            return;
        }

        config.onMismatch?.(beforeResult, afterResult, fileName);

        addFailedTestCase(
            currentTestRunDir,
            config.resultFailuresFile,
            fileName
        );

        const beforeFilePath = join(
            currentTestRunDir,
            `${fileName}_before${path.extname(name)}`
        );
        const afterFilePath = join(
            currentTestRunDir,
            `${fileName}_after${path.extname(name)}`
        );

        fs.mkdirSync(currentTestRunDir, { recursive: true });

        fs.writeFileSync(beforeFilePath, beforeText);
        fs.writeFileSync(afterFilePath, afterText);

        assert.fail(`${config.testType} mismatch
        Before: ${beforeFilePath}
        After: ${afterFilePath}
        `);
    }

    if (knownFailures.includes(fileName)) {
        addFailedTestCase(currentTestRunDir, "_new_passes.txt", fileName);
        config.cleanup?.(beforeResult, afterResult);
        assert.fail(`File should fail ${fileName}`);
    }

    if (metamorphicEngine) {
        // Type guard to check if value is TextTree
        const isTextTree = (val: any): val is { text: string; tree: any } =>
            val && typeof val.text === "string" && val.tree !== undefined;
        if (isTextTree(beforeResult) && isTextTree(afterResult)) {
            metamorphicEngine.addNameInputAndOutputPair(
                name,
                { eolDel: getFileEOL(beforeText) },
                beforeResult,
                afterResult
            );
        }
    }

    config.cleanup?.(beforeResult, afterResult);
}

export const testRunTimestamp = new Date()
    .toISOString()
    .replaceAll(/[:.T-]/g, "_")
    .substring(0, 19);

// Key a test case is recorded under in the known-failures files: its path
// relative to resources/ade, so the lists match on every machine.
export function getTestCaseFileName(name: string): string {
    const nameWithRelativePath = name.startsWith(stabilityTestDir)
        ? name.slice(stabilityTestDir.length + 1)
        : name;

    return nameWithRelativePath.replaceAll(/[\s/\\:*?"<>|]+/g, "_");
}

export function getTestRunDir(testType: string): string {
    const baseDir = getTestResultsDir(testType);
    return join(baseDir, testRunTimestamp);
}

// Function to get known failures for a specific test type
export function getKnownFailures(fileName: string): string[] {
    return getFailedTestCases(
        join(extensionDevelopmentPath, "resources/stabilityTests"),
        fileName
    );
}

// Function to log known failures count once at suite setup
export function logKnownFailures(
    testType: string,
    knownFailuresFile: string
): void {
    const knownFailures = getKnownFailures(knownFailuresFile);
    console.log(
        `${testType} Test Suite: ${knownFailures.length} known failures loaded`
    );
}

export function getSettingsOverride(forPreview?: boolean): string {
    const basePath = forPreview ? getExtensionResourcePath() : extensionDevelopmentPath;
    // Always LF: a Windows checkout gives settings.json CRLF endings, and
    // one CRLF in the header would make the whole input format as CRLF
    // while the ADE sources (cloned with LF) and the CI runner use LF.
    const settings = readFile(
        join(basePath, "resources/stabilityTests/.vscode/settings.json")
    ).replaceAll("\r\n", "\n");
    return "/* formatterSettingsOverride */\n/*" + settings + "*/\n";
}

// Shared setup function
export async function setupParserHelper(): Promise<AblParserHelper> {
    await Parser.init();
    const parserHelper = new AblParserHelper(
        extensionDevelopmentPath,
        new DebugManagerMock()
    );
    await parserHelper.awaitLanguage();
    return parserHelper;
}

// Utility functions
export function getInput(fileName: string): string {
    return readFile(fileName);
}

export function format(
    text: string,
    name: string,
    parserHelper: AblParserHelper,
    isMetamorphicEnabled: boolean = false,
    isPreview?: boolean
): string {
    const configurationManager = ConfigurationManager.getInstance();

    const formattingEngine = new FormattingEngine(
        parserHelper,
        new FileIdentifier(name, 1),
        configurationManager,
        new DebugManagerMock(),
        undefined
    );
    const result = formattingEngine.formatText(
        text,
        new EOL(getFileEOL(text)),
        isMetamorphicEnabled,
        isPreview
    );
    return result;
}

export function readFile(fileUri: string): string {
    return fs.readFileSync(fileUri, "utf-8");
}

export function getDirs(fileUri: string): string[] {
    return fs.readdirSync(fileUri, "utf-8");
}

export function getFilesWithExtensions(
    rootDir: string,
    extensions: string[]
): string[] {
    let results: string[] = [];

    const items = getDirs(rootDir); // Get all items in the directory

    for (const item of items) {
        const fullPath = path.join(rootDir, item); // Get full path to the item
        const stat = fs.statSync(fullPath); // Get info about the item (file or directory)

        if (stat.isDirectory()) {
            // If it's a directory, recursively scan it
            results = results.concat(
                getFilesWithExtensions(fullPath, extensions)
            );
        } else {
            // If it's a file, check if its extension matches
            const ext = path.extname(item).toLowerCase();
            if (extensions.includes(ext)) {
                results.push(fullPath);
            }
        }
    }

    return results;
}

export function getFileEOL(fileText: string): string {
    if (fileText.includes("\r\n")) {
        return "\r\n"; // Windows EOL
    } else if (fileText.includes("\n")) {
        return "\n"; // Unix/Linux/Mac EO
    } else {
        return ""; // No EOL found
    }
}

export function getFailedTestCases(filePath: string, file: string): string[] {
    const failedFilePath = path.join(filePath, file);

    // Check if the file exists to avoid errors
    if (!fs.existsSync(failedFilePath)) {
        console.log("Known Failures file does not exist!");
        return [];
    }

    // Read the file and split lines into an array
    const data = fs.readFileSync(failedFilePath, "utf8");
    // Trim each line: a Windows checkout has CRLF line endings.
    const failures = data
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "");

    return failures;
}

export function addFailedTestCase(
    filePath: string,
    fileName: string,
    failedCase: string
): void {
    const failedFilePath = path.join(filePath, fileName);

    fs.mkdirSync(filePath, { recursive: true });

    // Append the failed test case to the file with a newline
    fs.appendFileSync(failedFilePath, failedCase + "\n", "utf8");
}

/**
 * Validates that test cases are available and logs a warning if not.
 * This is a common check for all ADE-dependent test suites.
 * 
 * @param testType - Name of the test type (e.g., "Symbol", "AST", "Idempotency")
 * @param testCases - Array of test cases from getStabilityTestCases()
 * @returns true if test cases are available, false otherwise
 */
export function validateAdeTestCases(testType: string, testCases: string[]): boolean {
    if (testCases.length === 0) {
        console.warn(
            `\n⚠️  WARNING: No test cases found for ${testType} tests!\n` +
            "This usually means the 'resources/ade' directory is missing or empty.\n" +
            "To set up ${testType} tests, run:\n" +
            "  npm run get-ade-test\n" +
            "This will clone the Progress ADE repository containing test files.\n"
        );
        return false;
    }
    return true;
}

/**
 * Generates a fallback test that explains ADE setup requirement.
 * Use this when test cases are empty to provide helpful guidance.
 * 
 * @param testType - Name of the test type (e.g., "Symbol", "AST", "Idempotency")
 * @returns Error message for the fallback test
 */
export function generateAdeSetupErrorMessage(testType: string): string {
    return (
        `No test cases found! Please run: npm run get-ade-test\n` +
        `This will clone the Progress ADE repository with test files needed for ${testType} testing.`
    );
}
