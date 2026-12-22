/**
 * VS Code version the test suites download and run, unless the
 * VSCODE_VERSION environment variable overrides it (CI sets it).
 *
 * Pinned rather than "stable": downloading the latest build broke the
 * pipeline (for example the Electron path on macOS arm64). Switch back to
 * "stable" once that works again.
 */
export const TEST_VSCODE_VERSION = process.env.VSCODE_VERSION || "1.109.5";
