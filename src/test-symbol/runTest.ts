import * as path from "path";

import { runTests } from "@vscode/test-electron";
import { TEST_VSCODE_VERSION } from "../test/testVsCodeVersion";

async function main() {
    try {
        // The folder containing the Extension Manifest package.json
        // Passed to `--extensionDevelopmentPath`
        const extensionDevelopmentPath = path.resolve(__dirname, "../../");

        // The path to test runner
        // Passed to --extensionTestsPath
        const extensionTestsPath = path.resolve(__dirname, "./suite/index");

        // Download VS Code, unzip it and run the integration test
        await runTests({
            extensionDevelopmentPath,
            extensionTestsPath: extensionTestsPath,
            version: TEST_VSCODE_VERSION,
        });
    } catch (err) {
        console.error("\n❌ Failed to run symbol tests");
        console.error(err);
        console.error(
            "\n💡 TIP: If tests show '0 passing', symbol test data may be missing.",
        );
        console.error("   Run: npm run get-ade-test");
        console.error(
            "   This clones the Progress ADE repository with test files.\n",
        );
        process.exit(1);
    }
}

main();
