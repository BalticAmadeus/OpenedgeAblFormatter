# ABL compact-read MCP server

A small MCP server that lets Claude Code (or any MCP client) read OpenEdge ABL
files in compact form, to spend fewer input tokens on code it only needs for
context.

It has one read-only tool, `abl_read_compact`:

- It returns the file minified by `minifyAbl`: whitespace and indentation are
  removed, and comments are kept unless `stripComments: true` is passed.
- Before returning, it checks that the compact text parses to **the same syntax
  tree** as the original.
- A file that does not parse cleanly, or fails that check, is returned
  **unchanged**. The tool never returns code it could not verify.
- The output has no usable line numbers. To edit a file, the model reads it
  with the normal Read tool first. The server's instructions and the tool
  description both say so.

The server never writes source files.

## Build

In this repository:

```bash
npm install
npm run build-mcp      # creates out/mcp/server.js and out/mcp/tree-sitter.wasm
```

The server reads the grammar from `resources/tree-sitter-abl.wasm` in this
repository, so run it from the built checkout. Don't copy `out/mcp` somewhere
else on its own; if you must, set `ABL_MCP_WASM`.

## Use it in a project

Add a `.mcp.json` file in the root of the ABL project:

```json
{
  "mcpServers": {
    "abl-compact": {
      "command": "node",
      "args": ["C:/path/to/OpenedgeAblFormatter/out/mcp/server.js"]
    }
  }
}
```

Add this to the project's `CLAUDE.md`:

```markdown
## Reading ABL code
Use the `abl_read_compact` tool to read ABL files (.p, .w, .i, .cls) you only
need for context. Before you edit a file, read that file with the normal Read
tool, because the compact text has no line numbers.
```

Add `.abl-mcp/` to the project's `.gitignore`.

Check that it is loaded with `/mcp` in Claude Code.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `ABL_MCP_ROOT` | the folder the client starts the server in | Base for relative paths and for the default log location. Absolute paths anywhere are accepted. |
| `ABL_MCP_LOG` | `.abl-mcp/usage.jsonl` under the root | Path of the per-call log. `off` disables logging. |
| `ABL_MCP_WASM` | `resources/tree-sitter-abl.wasm` in this repo | Path of the ABL grammar. |

Set them in `.mcp.json` under `"env": { ... }`.

## The log

Each call appends one JSON line:

```json
{"ts":"…","session":"…","file":"C:\\proj\\src\\order.p","ext":".p","stripComments":false,
 "status":"compact","originalChars":5120,"returnedChars":4380,
 "estOriginalTokens":1280,"estReturnedTokens":1095,"ms":12}
```

- `status` is `compact`, `fallback` (returned unchanged; `reason` says why) or
  `error` (file could not be read).
- The token figures are **estimates** (characters ÷ 4). They show how much the
  tool shrinks files and how often it falls back. They do **not** measure the
  benefit: that comes from the billed cost per completed task. Claude Code
  reports it in `claude -p --output-format json` (`total_cost_usd`, `usage`) and
  in its session transcripts.
