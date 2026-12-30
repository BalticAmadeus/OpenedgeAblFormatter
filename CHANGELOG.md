# Change Log

All notable changes to the "OpenEdge ABL Formatter" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## Unreleased

- Added call ARGUMENTS formatting: spacing around the commas between arguments (`argumentsFormatting`, `argumentsFormattingAddSpaceAfterComma`). Fixes the known `CAST(a,   B)` and method-call argument spacing cases
- Fixed ARRAY ACCESS formatting adding one more space before an array access on every run (`STRING( a[1])`, `INPUT  a[1]`), which made formatting non-idempotent
- Fixed compact-code expansion splitting `RELEASE db.Table.` into two lines (the parser misreads the inner period); no line break is inserted where the source has no whitespace
- Added AI compact-code round-trip tests, a recorder for real model output (`npm run record-ai-samples`) and a production token benchmark (`npm run benchmark-ai-roundtrip`); see [AI_COMPACT_TOKEN_SAVINGS.md](AI_COMPACT_TOKEN_SAVINGS.md)

## 0.6.0 (2026-12-14)

- Added WHERE keyword location settings for FIND and FOR statements (`findFormattingWhereLocation`, `forFormattingWhereLocation`)
- Fixed ASSIGN statement alignment inside IF ... THEN, ELSE IF and ELSE blocks
- Fixed parse errors for preprocessor GET and SET calls with handle arguments
- Fixed `MOD` keyword parsing and formatting of includes ending with a dot
- Added idempotency tests and an ABL parser inspector CLI for diagnosing parser issues
- Modernised CI/CD and improved ADE test data setup guidance
- Other Improvements [See all](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/24?closed=1)

## 0.5.5 (2026-07-23)

- Added **Format Selection** command — thanks for the contribution @simondrum! 🎉
- Added FORM statement formatting
- Fixed single-line comments issues in IF and CASE statements
- Cleaned up webinar-related information
- Removed deprecated `abl.completion.upperCase` usage from tests
- Other Improvements [See all](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/23?closed=1)

## 0.5.4 (2026-04-24)

- Improved Method Call formatting
- Improved USING statement formatting
- Fixed some issues with the Includes
- Other Improvements [See all](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/22?closed=1)

## 0.5.3 (2026-04-03)

- Added option to disable marketing information

## 0.5.2 (2026-04-02)

- Improved USING statement formatting
- Added formatting for DELETE statement
- Added information about upcoming Free Webinar

## 0.5.1 (2026-03-19)

- Implemented new UI experience for changing Formatter settings
- Improved Array formatting
- **tree-sitter-abl** version bump and other Improvements [See all](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/20?closed=1)

## 0.5.0 (2026-02-06)

- Returned to synchronous one worker implementation
- Improved ASSIGN statement formatting
- Improved UPDATE statement formatting
- Added configuration for TEMP-TABLE formatting
- **tree-sitter-abl** version bump and other Improvements [See all](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/19?closed=1)

## 0.4.6 (2025-12-01)

- Improved ASSIGN statement formatting
- Improved INPUT/OUTPUT statement formatting
- Fixed issue for selection formatting
- **tree-sitter-abl** version bump and other Improvements [See all](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/18?closed=1)

## 0.4.5 (2025-11-17)

- Implemented functionality to exclude code from formatting
- Improved RUN statement formatting
- Improved MESSAGE statement formatting
- **tree-sitter-abl** version bump and other Improvements [See all](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/12?closed=1)

## 0.4.4 (2025-11-07)

- Fixed a startup issue

## 0.4.0 (2025-10-27)

- Improved processing of WASM file to avoid memory limitations in VS Code
- Added Bug reporting from VS Code
- Added Compilation and AST testing
- **tree-sitter-abl** version bump and other Improvements [See all](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/13?closed=1)

## 0.3.0 (2025-07-30)

- Improved ASSIGN formatting
- Improved statement formatting

## 0.2.1 (2025-07-10)

- Improved alignment of Variable Definitions
- Added support for Frame Definitions
- Various Bug fixes and Improvements [See all](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/14?closed=1)

## 0.2.0 (2025-06-06)

- Added formatting of Return Statement
- Improved formatting of temp-table definition
- Bug fixes [See all fixed issues](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/7?closed=1)

## 0.1.5 (2025-05-27)

- Added Extension Telemetry

## 0.1.4 (2025-05-13)

- Improved Debbuger Appearance
- **tree-sitter-abl** version bump and other small fixes. [See fixed issues](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/10?closed=1)

## 0.1.3 (2025-04-11)

- VS Code (version 1.98+) Extension Host crash fix. [See](https://github.com/BalticAmadeus/OpenedgeAblFormatter/issues/358)

## 0.1.2 (2025-04-02)

- **tree-sitter-abl** version bump and other small fixes. [See fixed issues](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/5?closed=1)

## 0.1.1 (2025-03-14)

- Disabled formatting for VS Code 1.98 and newer, until the correct solution is found. [See](https://github.com/BalticAmadeus/OpenedgeAblFormatter/issues/358)
- **tree-sitter-abl** version bump and other small fixes. [See fixed issues](https://github.com/BalticAmadeus/OpenedgeAblFormatter/milestone/8?closed=1)

## 0.1.0 (2025-02-28)

- Initial release (see readme)
