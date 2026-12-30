# ABL Formatter CLI

A command-line interface for the OpenEdge ABL Formatter. Format your Progress OpenEdge ABL code directly from your terminal or CI/CD pipeline.

## Installation

You can use the CLI in several ways:

### Option 1: Local Development (from this repository)

```bash
npm install
npm run build-cli
node out/cli/cli.js --help
```

To try the real `abl-format` command name before the package is published,
link it locally — this points a global `abl-format` command at your local
build (rebuild with `npm run build-cli` after any change; the link does not
auto-rebuild):

```bash
npm link
abl-format --help
```

Remove it later with `npm uninstall -g openedge-abl-formatter`.

### Option 2: From an installed VS Code extension

The CLI ships inside the extension package (from the first release that
includes it), so if you already have the OpenEdge ABL Formatter installed you
can run it without cloning anything. VS Code does not put extension binaries on
your `PATH`, so invoke it via `node`. Extension folders are lower-case and
versioned (`balticamadeus.openedge-abl-formatter-<version>`):

```bash
# Linux / macOS (the shell expands the * glob)
node ~/.vscode/extensions/balticamadeus.openedge-abl-formatter-*/out/cli/cli.js myfile.p
```

```powershell
# Windows (PowerShell does not expand * for native commands, so resolve it first;
# Select-Object -Last 1 picks the newest version if several are installed)
$cli = (Resolve-Path "$env:USERPROFILE\.vscode\extensions\balticamadeus.openedge-abl-formatter-*\out\cli\cli.js" | Select-Object -Last 1).Path
node $cli myfile.p
```

Add a shell alias or function if you use it often.

### Option 3: Global installation via npm (not yet available)

The package is not currently published to npm. Once it is, the `bin` entry in
`package.json` will make the following work:

```bash
npm install -g openedge-abl-formatter
abl-format --help
```

### Option 4: Via npx (not yet available)

Also depends on the package being published. Once it is, this runs the CLI
on demand without a global install:

```bash
npx openedge-abl-formatter myfile.p
```

## Usage

```text
abl-format <file> [OPTIONS]                 Print the formatted file to stdout
abl-format <file|dir>... --check [OPTIONS]  Report files that need formatting
abl-format <file|dir>... --write [OPTIONS]  Format files in place
abl-format - [OPTIONS]                      Read from stdin, print to stdout
```

| Option | Description |
| --- | --- |
| `--write`, `-w` | Write formatted code back to the file(s). Unchanged files are not rewritten. |
| `--check`, `-c` | Exit `1` if any file would be reformatted. Nothing is written. |
| `--quiet`, `-q` | Only print files that change, and errors. |
| `--config <path>` | Use this config file instead of the nearest `.ablformatter.json`. |
| `--no-config` | Ignore `.ablformatter.json` files and use the default settings. |
| `--tab-size <n>` | Indentation width, 1–16. Overrides `tabSize` from the config (default `4`). |
| `--verbose`, `-v` | Diagnostics on stderr, including which config each file used. |
| `--telemetry` | Opt into CLI telemetry (see below). |
| `--version` | Print the formatter version. |
| `--help`, `-h` | Show help. |

Value options also accept `--option=value` (for example `--tab-size=2`).

**Exit codes:** `0` on success (with `--check`: every file is already
formatted). `1` if `--check` found files to reformat, or on any error: a
missing file, an empty directory, an unknown option or an invalid config.

Unknown options are an error, so a typo such as `--chek` fails loudly instead
of silently printing to stdout and exiting `0`.

### Basic Formatting (output to stdout)

```bash
abl-format myfile.p
```

Outputs the formatted code to standard output, leaving the original file
unchanged. The output is byte-for-byte what `--write` would save, so
`abl-format myfile.p > formatted.p` and `--write` produce identical files.
Stdout mode accepts exactly one file; use `--check` or `--write` for several.

### Reading from stdin

```bash
cat myfile.p | abl-format -
```

`-` reads the code from stdin and prints the result to stdout. It works with
`--check` too, but not with `--write`. Config discovery starts from the current
directory. This is the mode to use for editor integrations.

### Format in Place

```bash
abl-format myfile.p --write
abl-format src --write --quiet      # a whole folder, listing only changed files
```

Overwrites changed files with formatted code and prints `Formatted: <file>`.
Files that are already formatted are left untouched (timestamps included).

### Check Mode

```bash
abl-format myfile.p --check
abl-format src tests --check        # files and folders can be mixed
```

Checks whether files would be reformatted:
- Exit code `0` if every file is already formatted
- Exit code `1` if any file would be reformatted (all files are still checked
  and listed, followed by a summary line)

Great for CI/CD pipelines to enforce formatting standards.

### Files, folders and globs

Pass any number of files and folders. Folders are searched recursively for
`.p`, `.i`, `.cls` and `.w` files, skipping `node_modules` and folders whose
name starts with `.` (such as `.git`). A file passed explicitly is formatted
whatever its extension. A folder with no ABL files is an error, so a typo in
a CI path can't pass silently. Your shell's glob expansion also works:
`abl-format src/*.cls --check`.

### Use Custom Configuration

```bash
abl-format myfile.p --config team-settings.json
```

Without `--config`, each file uses the nearest `.ablformatter.json` found in
its own folder or any parent folder (see
[Configuration File Format](#configuration-file-format)). `--no-config` turns
that off. If a config file is missing, isn't valid JSON or isn't a JSON object,
the run fails with exit code `1`. It never falls back to defaults, because a
`--check` against settings nobody asked for is worse than a clear error.

### Verbose Output

```bash
abl-format myfile.p --verbose
```

Show diagnostic information during formatting.

### CLI Telemetry

```bash
ABL_FORMATTER_TELEMETRY=1 ABL_FORMATTER_TELEMETRY_KEY=... abl-format myfile.p --telemetry
```

CLI telemetry is opt-in and best-effort. If no key is provided — or the key is
not a valid instrumentation key / connection string — the formatter runs
normally and sends nothing. Telemetry failures never affect formatting or the
exit code.

Two events are sent per run:

| Event | Properties | Measures |
| --- | --- | --- |
| `CLI.Format` | `mode` (`write`/`check`/`stdout`), `verbose`, `fileExtension` | `characters`, `lines`, `parseErrors`, `durationMs` |
| `CLI.Settings` | `enabledFormatters` (comma-separated list) | `enabledFormatterCount` |

On failure, `CLI.Error` or `CLI.FatalError` is sent with only the error type and
Node error code (for example `ENOENT`), never the error message. No file contents,
file names, or paths are ever included.

## Configuration File Format

Create a `.ablformatter.json` file in your project root. Every file below that
folder picks it up automatically (the nearest file wins). It holds the same
settings as the VS Code extension; keys may be written with or without the
`AblFormatter.` prefix. Anything you leave out keeps its default value.
`tabSize` sets the indentation width, which in VS Code comes from the
editor:

```json
{
  "tabSize": 4,
  "AblFormatter.assignFormatting": true,
  "AblFormatter.assignFormattingAssignLocation": "New",
  "AblFormatter.assignFormattingAlignRightExpression": "Yes",
  "AblFormatter.assignFormattingEndDotLocation": "New aligned",
  "AblFormatter.ifFormatting": true,
  "AblFormatter.caseFormatting": true,
  "AblFormatter.forFormatting": true,
  "AblFormatter.forFormattingWhereLocation": "Same",
  "AblFormatter.findFormatting": true,
  "AblFormatter.findFormattingWhereLocation": "Same",
  "AblFormatter.blockFormatting": true,
  "AblFormatter.propertyFormatting": true,
  "AblFormatter.temptableFormatting": true,
  "AblFormatter.usingFormatting": true,
  "AblFormatter.enumFormatting": true,
  "AblFormatter.variableDefinitionFormatting": true,
  "AblFormatter.expressionFormatting": true
}
```

Settings are applied in this order, later ones winning:
1. built-in defaults
2. the config file
3. `--tab-size`
4. a `/* formatterSettingsOverride */` comment at the top of the ABL file itself

## CI/CD Integration

### Running CLI regression tests locally

The regression suite runs the built CLI through the VS Code test host:

```bash
npm run test-cli-regression
```

This command compiles and lints the source, builds `out/cli/cli.js`, and runs
only the `CLI Regression` suite. `npm test` also builds the bundle first and
runs this suite together with all the others. In CI it runs as its own
workflow (`.github/workflows/cli-regression.yml`) on every pull request,
whatever the target branch, on Linux, Windows and macOS. The main `test` job
skips it (`TEST_GREP_INVERT`) so it doesn't run twice.

### GitHub Actions Example

Point `--check` at your source folders. Every file is checked and listed, and
the step fails if any file needs formatting:

```yaml
- name: Check ABL formatting
  run: |
    npm install
    npm run build-cli
    node out/cli/cli.js src --check --quiet
```

### Pre-commit Hook Example

Create `.git/hooks/pre-commit`:

```bash
#!/bin/bash
mapfile -t FILES < <(git diff --cached --name-only --diff-filter=ACM | grep -E '\.(p|cls|i|w)$')
[ ${#FILES[@]} -eq 0 ] && exit 0

if ! node out/cli/cli.js "${FILES[@]}" --check --quiet; then
  echo "Some ABL files are not formatted. Run:"
  echo "  node out/cli/cli.js ${FILES[*]} --write"
  exit 1
fi
```

## Examples

### Format all ABL files in a directory

```bash
abl-format src --write
```

### Format and pipe through other tools

```bash
abl-format myfile.p | diff myfile.p -      # preview the changes as a diff
```

### Validate formatting in CI

```bash
if abl-format src --check --quiet; then
  echo "All files are properly formatted"
else
  echo "Some files need formatting"
  exit 1
fi
```

## AST-safe minification and token benchmark

These are repository development utilities, independent of the formatter's
two-pass whitespace edits. Install development dependencies first.

```powershell
npm run benchmark-minify -- .\resources\minifierTests
npm run benchmark-minify -- C:\path\to\abl-sources
npm run test-minify
```

The benchmark compiles TypeScript, recursively reads `.p`, `.cls`, and `.i`
files (case-insensitive, without following symlinks), and never modifies them.
It counts tokens locally using `js-tiktoken`'s `cl100k_base` encoding, treating
special-token spellings in source as ordinary text. No source is uploaded.
Token counts depend on the encoding; these are not estimates for every model.

The summary reports discovered files, original lines read, verified files/lines,
original tokens, formatting-only tokens, comment-stripped tokens, percentage
reductions, and the AST verification pass rate across **all discovered files**.
A line means a physical source line; a terminal newline does not add an empty
line. Token totals for all three columns use the **same corpus**: files that
passed both minification modes. Each rejected file is reported on stderr and
causes exit code `1`; an empty directory or invalid arguments also exit `1`.
An empty verified corpus has `N/A` token reductions, not claimed savings.

### AI compact-code round trip

An AI can write ABL in compact form to save output tokens, and the formatter
restores the layout. `npm run benchmark-ai-roundtrip` measures this on real code
(default corpus: `resources/ade`) and verifies every round trip;
`npm run record-ai-samples` records real model output (billed) as test fixtures.
Results and limits: [AI_COMPACT_TOKEN_SAVINGS.md](AI_COMPACT_TOKEN_SAVINGS.md).

### Synchronous API after initialization

After `npm run compile`, Node callers can use:

```javascript
const {
    initializeAblMinifier,
    minifyAbl,
    verifyAblEquivalence,
} = require("./out/minifier/minifyAbl");

async function example(source) {
    await initializeAblMinifier(); // once; loads the vendored grammar
    const compact = minifyAbl(source); // comments kept by default
    const withoutComments = minifyAbl(source, { stripComments: true });
    verifyAblEquivalence(source, compact); // also checked by minifyAbl itself
    return { compact, withoutComments };
}
```

`initializeAblMinifier(wasmPath?)` accepts an optional grammar path on its first
call. `minifyAbl(source, options?)` is synchronous and throws if initialization
has not completed, the input/output has parse errors or missing nodes, or the
round-trip AST differs. Trees are released after each operation.

The walker keeps all CST node types, nesting, anonymous tokens, and leaf text,
including punctuation that this grammar stores only in source gaps.
Verification ignores only parser-recognized comments and exterior token
whitespace. Strings and tilde escapes remain unchanged. Safe grouping/comma
spacing is removed; other token boundaries conservatively retain a single
space. Statement periods stay separate from following identifiers, qualified
names keep their adjacency, includes retain safe boundaries, and kept `//`
comments always end with a real newline. Preprocessor regions are surrounded
by real newlines.

### Pretty-printing compact input

The shared formatter now puts compact statements, members, and block closing
keywords on separate lines **before** its existing formatting/indentation
walks. This is enabled by default in both VS Code and the CLI via
`AblFormatter.expandCompactCode`. Set it to `false` for legacy inline layout.
The expansion is part of pass 1; pass 2 remains indentation-only. It uses CST
boundaries, never periods or colons found inside strings/comments, and does not
enter includes or preprocessor regions. Files containing parse errors or any
annotations (including formatter exclusions) are not expanded.

What is expanded:

- Top-level statements that share a line.
- Blocks written entirely on one line (for example
  `if a = b then do: return a. end.`), which were previously kept as
  one-liners.
- Body statements that share a line inside a multi-line block. The first
  statement after `:` and the closing `END` of multi-line blocks are still
  laid out by the existing block formatter.
- Block bodies are only expanded when `AblFormatter.blockFormatting` is
  enabled. Trailing comments (`stmt. /* note */`) stay on their line.

`npm run test-minify` tests the new default on compact programs/classes, checks
readable indentation, AST equivalence, repeat-formatting idempotency, and the
legacy opt-out.

**Parser/preprocessor limits:** As with the formatter, AST equivalence is
relative to the vendored tree-sitter grammar, not proof of compiler equivalence
under every include/macro expansion or line-number-sensitive preprocessor
environment. Whole `&IF ... &ENDIF` regions and other
`preprocessor_directive` nodes are opaque to this grammar. They are preserved
verbatim in **both** modes, including internal whitespace, comments, and
unparsed branch contents. `stripComments` removes only comments that the parser
actually exposes; comment-looking text inside strings is never removed.

Nested ABL block comments are another upstream grammar gap. For example:

```powershell
npm run inspect-abl -- "/* outer /* nested */ tail */"
```

The inspector shows the first closing delimiter ending the comment too early:

```text
source_code | 0:0 -> 0:29
  comment | 0:0 -> 0:21
    /* | 0:0 -> 0:2
    / | 0:20 -> 0:21
  ERROR | 0:22 -> 0:29
    identifier | 0:22 -> 0:26
    * | 0:26 -> 0:28
    / | 0:28 -> 0:29
```

The minifier rejects this input rather than interpreting the error node.
Support requires fixing nested comment parsing upstream and rebuilding the
vendored grammar; see [CONTRIBUTING.md](CONTRIBUTING.md).

On Node/V8 installations that crash in the existing WASM parser's optimizing
compiler, the baseline WASM compiler can be used without changing the grammar:

```powershell
npm run test-minify -- --node-option liftoff-only
npm run compile
node --liftoff-only .\out\cli\benchmarkMinify.js .\resources\minifierTests
```

## Troubleshooting

### "tree-sitter-abl.wasm not found"

Make sure you've run `npm run build-cli` first to bundle the WASM files.

### Settings don't seem to apply

Run with `--verbose`: stderr shows which `.ablformatter.json` (or "default
settings") each file used. A `/* formatterSettingsOverride */` comment at the
top of a file beats the config file for the keys it sets.

### Formatting not working as expected

- Check your configuration file syntax
- Use `--verbose` for parser and edit diagnostics on stderr; set
  `ABL_FORMATTER_VERBOSE=1` as well to list which formatters were registered
- Compare with settings in VS Code extension

## Environment Variables

- `ABL_FORMATTER_QUIET` - Suppress diagnostic logs
- `ABL_FORMATTER_VERBOSE` - Show detailed logs
- `ABL_FORMATTER_TELEMETRY` - Set to `1` or `true` to opt into CLI telemetry
- `ABL_FORMATTER_TELEMETRY_KEY` - Telemetry instrumentation key or connection string
- `ABL_FORMATTER_TELEMETRY_CONNECTION` - Alternate telemetry connection string environment variable

## Performance

The parser and formatters are loaded once per run, so formatting a whole folder
in one call (`abl-format src --write`) is much faster than starting the CLI
once per file. Files are processed one after another. For very large
codebases you can still split folders across parallel jobs.

## Limitations

- The CLI supports the same formatting rules as the VS Code extension,
  including `/* formatterSettingsOverride */` comments in the source file
  itself. They're handled by the same shared formatting engine, and an
  override in one file never affects the next file in the same run
- Stdout mode formats exactly one file (or stdin); use `--check` or `--write`
  for several files or folders
- Telemetry is opt-in in CLI mode

## Building from Source

```bash
# Development build (with sourcemaps)
npm run build-cli-dev

# Production build (minified)
npm run build-cli-prod
```

There is no watch mode for the CLI bundle itself — `npm run build-cli-dev`
rebuilds `out/cli/cli.js` once per run. `npm run watch` only type-checks the
TypeScript sources in the background; it does not rebuild the CLI bundle, so
re-run `npm run build-cli-dev` after each change you want reflected.

## License

See [LICENSE](./LICENSE) file in the repository root.
