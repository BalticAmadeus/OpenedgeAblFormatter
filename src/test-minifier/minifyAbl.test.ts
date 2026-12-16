import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import Parser from "web-tree-sitter";
import { getEncoding } from "js-tiktoken";
import { expandCompactLayout } from "../formatterFramework/expandCompactLayout";
import {
    initializeAblMinifier, minifyAbl, verifyAblEquivalence,
} from "../minifier/minifyAbl";

const root = path.resolve(__dirname, "..", "..");
const fixtures = path.join(root, "resources", "minifierTests");

function runNode(script: string, args: string[]) {
    return spawnSync(process.execPath, [...process.execArgv, script, ...args], {
        encoding: "utf8",
        env: { ...process.env, ABL_FORMATTER_QUIET: "1" },
    });
}

suite("AST-safe ABL minification", () => {
    let parser: Parser;

    suiteSetup(async () => {
        await initializeAblMinifier();
        parser = new Parser();
        parser.setLanguage(await Parser.Language.load(path.join(root, "resources", "tree-sitter-abl.wasm")));
    });

    suiteTeardown(() => parser.delete());

    function assertParses(source: string): void {
        const tree = parser.parse(source);
        try {
            assert.equal(tree.rootNode.hasError(), false, tree.rootNode.toString());
        } finally {
            tree.delete();
        }
    }

    // Independently compare every node and leaf rather than using the production verifier.
    function normalized(source: string): unknown {
        const tree = parser.parse(source);
        const visit = (node: Parser.SyntaxNode): unknown => {
            if (node.type === "comment") {
                return undefined;
            }
            if (!node.childCount) {
                return [node.type, node.text.trim()];
            }
            if (node.type === "preprocessor_directive") {
                return [node.type, node.text];
            }
            return [node.type, node.children.map(visit).filter((value) => value !== undefined)];
        };
        try {
            return visit(tree.rootNode);
        } finally {
            tree.delete();
        }
    }

    for (const file of ["basic.p", "example.cls", "include.i"]) {
        for (const stripComments of [false, true]) {
            test(`${file}: round-trips with stripComments=${stripComments}`, () => {
                const source = fs.readFileSync(path.join(fixtures, file), "utf8");
                const compact = minifyAbl(source, { stripComments });
                assertParses(source);
                assertParses(compact);
                assert.deepEqual(normalized(compact), normalized(source));
                assert.equal(minifyAbl(compact, { stripComments }), compact);
                assert.ok(compact.length < source.length);

                const temp = fs.mkdtempSync(path.join(os.tmpdir(), "abl-minify-format-"));
                try {
                    const input = path.join(temp, file);
                    fs.writeFileSync(input, compact);
                    const pretty = runNode(path.join(root, "out", "cli", "cli.js"), [input]);
                    assert.equal(pretty.status, 0, pretty.stderr);
                    assertParses(pretty.stdout);
                    verifyAblEquivalence(compact, pretty.stdout);
                    assert.match(pretty.stdout, /\n/);
                    if (file === "basic.p") {
                        assert.match(pretty.stdout, /\n {4}MESSAGE Customer\.Name/);
                    } else if (file === "example.cls") {
                        assert.match(pretty.stdout, /\n {4}METHOD PUBLIC VOID Run\(\)/);
                        assert.match(pretty.stdout, /\n {8}MESSAGE/);
                    }
                    // The CLI's console.log adds one output-protocol newline.
                    fs.writeFileSync(input, pretty.stdout.slice(0, -1));
                    const secondPass = runNode(path.join(root, "out", "cli", "cli.js"), [input]);
                    assert.equal(secondPass.status, 0, secondPass.stderr);
                    assert.equal(secondPass.stdout, pretty.stdout, "pretty-printing must be idempotent");
                } finally {
                    fs.rmSync(temp, { recursive: true, force: true });
                }
            });
        }
    }

    test("keeps statement periods separate and qualified names adjacent", () => {
        const source = "DO:\nEND.\nDEFINE VARIABLE x AS INTEGER NO-UNDO.\nMESSAGE Customer.Name.";
        const result = minifyAbl(source);
        assert.match(result, /END\. DEFINE/);
        assert.match(result, /Customer\.Name/);
        assert.doesNotMatch(result, /END\.DEFINE/);
    });

    test("expands CST statement boundaries before indentation, without touching strings", () => {
        const source = 'DO: MESSAGE "A:B.END.". MESSAGE "two". END. MESSAGE "tail".';
        const expected = 'DO:\r\n  MESSAGE "A:B.END.".\r\n  MESSAGE "two".\r\nEND.\r\nMESSAGE "tail".';
        const expand = (text: string) => {
            const tree = parser.parse(text);
            try {
                return expandCompactLayout(tree.rootNode, { text, eolDelimiter: "\r\n" }, 2);
            } finally {
                tree.delete();
            }
        };
        assert.equal(expand(source), expected);
        assert.equal(expand(expected), expected);
        verifyAblEquivalence(source, expected);
        const opaque = '&IF TRUE &THEN\nMESSAGE "a". MESSAGE "b".\n&ENDIF';
        assertParses(opaque);
        assert.equal(expand(opaque), opaque);
        const excluded = '@AblFormatterExcludeStart.\nDO: MESSAGE "keep". END.\n@AblFormatterExcludeEnd.';
        assertParses(excluded);
        assert.equal(expand(excluded), excluded);
        assert.equal(expand("DEFINE VARIABLE."), "DEFINE VARIABLE.");
        assert.equal(expand("MESSAGE 1. /* note */\r\nMESSAGE 2."), "MESSAGE 1. /* note */\r\nMESSAGE 2.");
        assert.equal(
            expand("DO:\r\n  a = 1. b = 2.\r\nEND."),
            "DO:\r\n  a = 1.\r\n  b = 2.\r\nEND."
        );
        // The grammar splits `RELEASE db.Table.` at the inner period; with no
        // whitespace there, inserting a line break would break valid code.
        assert.equal(expand("RELEASE DICTDB.File."), "RELEASE DICTDB.File.");
        assert.equal(expand("DO:\r\n  RELEASE DICTDB._File.\r\nEND."), "DO:\r\n  RELEASE DICTDB._File.\r\nEND.");
        // Multi-line blocks keep the colon/END layout owned by the block formatter.
        assert.equal(expand("DO: a = 1.\r\n  b = 2. END."), "DO: a = 1.\r\n  b = 2. END.");
        const tree = parser.parse(source);
        try {
            assert.equal(
                expandCompactLayout(tree.rootNode, { text: source, eolDelimiter: "\r\n" }, 2, false),
                'DO: MESSAGE "A:B.END.". MESSAGE "two". END.\r\nMESSAGE "tail".'
            );
        } finally {
            tree.delete();
        }
    });

    test("allows legacy inline layouts through the formatter setting", () => {
        const temp = fs.mkdtempSync(path.join(os.tmpdir(), "abl-inline-legacy-"));
        try {
            const input = path.join(temp, "example.cls");
            const config = path.join(temp, "settings.json");
            const source = 'CLASS Example: METHOD PUBLIC VOID Run(): MESSAGE "hello". END METHOD. END CLASS.';
            fs.writeFileSync(input, source);
            fs.writeFileSync(config, JSON.stringify({ "AblFormatter.expandCompactCode": false }));
            const result = runNode(path.join(root, "out", "cli", "cli.js"), [input, "--config", config]);
            assert.equal(result.status, 0, result.stderr);
            assert.equal(result.stdout, source + "\n");
        } finally {
            fs.rmSync(temp, { recursive: true, force: true });
        }
    });

    test("preserves strings, Unicode, escaped quotes, and hyphen boundaries", () => {
        const literal = "\"a  ~n ~t ~\"quote~\" \u00e9 \u{1f600}\"";
        const source = `DEFINE VARIABLE x AS INTEGER NO-UNDO.\nx = 3 - 1.\nMESSAGE ${literal} 'a  ~'b'.`;
        const result = minifyAbl(source, { stripComments: true });
        assert.ok(result.includes(literal));
        assert.ok(result.includes("'a  ~'b'"));
        assert.match(result, /3 - 1/);
    });

    test("retains line-comment newlines and strips block/line comments safely", () => {
        const source = "MESSAGE 1. // line\n/* block */ MESSAGE 2.";
        assert.match(minifyAbl(source), /\/\/ line\n/);
        assert.equal(minifyAbl(source, { stripComments: true }), "MESSAGE 1. MESSAGE 2.");
        assert.equal(minifyAbl("// only\n/* comment */", { stripComments: true }), "");
        assert.equal(minifyAbl(" \r\n\t "), "");
        assert.equal(minifyAbl(""), "");
        assert.equal(minifyAbl("// final"), "// final\n");
    });

    test("preserves opaque definitions and conditional regions verbatim, with real newlines", () => {
        const directive = "&SCOPED-DEFINE foo bar  ";
        const conditional = "&IF TRUE &THEN\n// opaque comment\nMESSAGE 1.\n&ENDIF";
        const source = `${directive}\nMESSAGE 2.\n${conditional}`;
        const result = minifyAbl(source, { stripComments: true });
        assert.equal(result, `\n${directive}\nMESSAGE 2.\n${conditional}\n`);
    });

    test("keeps include boundaries and strings in arguments", () => {
        const result = minifyAbl('MESSAGE 1.\n{include.i &arg="a  b"}\nMESSAGE 2.');
        assert.match(result, /1\. \{include\.i/);
        assert.match(result, /"a  b"\} MESSAGE/);
        assert.match(minifyAbl("{one.i}{two.i}"), /\} \{/);
    });

    test("keeps escaped physical newlines inside strings and safely compacts grouping", () => {
        const literal = "\"first~\r\n    second\"";
        const result = minifyAbl(`MESSAGE ${literal}.\r\nMESSAGE STRING( 1 ,  \"99\" ).`);
        assert.ok(result.includes(literal));
        assert.match(result, /STRING\(1,"99"\)/);
    });

    test("fails closed on parse errors, missing tokens, and AST changes", () => {
        assert.throws(() => minifyAbl("DEFINE VARIABLE."), /parse error/);
        assert.throws(() => minifyAbl("DO:"), /parse error/);
        assert.throws(() => minifyAbl("/* outer /* nested */ end */ MESSAGE 1."), /parse error/);
        assert.throws(() => verifyAblEquivalence("MESSAGE 1.", "MESSAGE 2."), /AST mismatch/);
        assert.throws(() => verifyAblEquivalence('MESSAGE "a b".', 'MESSAGE "ab".'), /AST mismatch/);
        assert.throws(() => verifyAblEquivalence("MESSAGE 1.", "MESSAGE"), /parse error/);
        assert.doesNotThrow(() => minifyAbl("RETURN ERROR."));
    });

    test("benchmark reports exact tokenizer totals for a mixed-extension corpus", () => {
        const result = runNode(path.join(root, "out", "cli", "benchmarkMinify.js"), [fixtures]);
        assert.equal(result.status, 0, result.stderr);
        const encoding = getEncoding("cl100k_base");
        const sources = fs.readdirSync(fixtures).map((file) => fs.readFileSync(path.join(fixtures, file), "utf8"));
        const modes: [string, string[]][] = [
            ["Original", sources],
            ["Formatting only", sources.map((source) => minifyAbl(source))],
            ["Formatting + comments", sources.map((source) => minifyAbl(source, { stripComments: true }))],
        ];
        const original = sources.reduce((sum, source) => sum + encoding.encode(source, [], []).length, 0);
        for (const [label, texts] of modes) {
            const total = texts.reduce((sum, source) => sum + encoding.encode(source, [], []).length, 0);
            const row = result.stdout.split("\n").find((line) => line.includes(`'${label}'`));
            assert.ok(row, result.stdout);
            const columns = row.split("\u2502").map((column) => column.trim());
            assert.equal(Number(columns[3]), total, row);
            assert.equal(columns[4], `'${((1 - total / original) * 100).toFixed(2)}%'`, row);
        }
        assert.match(result.stdout, /3\/3 \(100\.00% AST match\)/);
        const lines = sources.reduce((sum, source) =>
            sum + source.split(/\r\n|\r|\n/).length - (/\r$|\n$/.test(source) ? 1 : 0), 0);
        assert.ok(result.stdout.includes(`Verified corpus: 3 files; ${lines} lines`));
    });

    test("benchmark exposes failures rather than counting them as verified savings", () => {
        const temp = fs.mkdtempSync(path.join(os.tmpdir(), "abl-minify-benchmark-"));
        try {
            fs.copyFileSync(path.join(fixtures, "basic.p"), path.join(temp, "ok.P"));
            const nested = path.join(temp, "nested");
            fs.mkdirSync(nested);
            fs.writeFileSync(path.join(nested, "bad.i"), "DEFINE VARIABLE.");
            fs.writeFileSync(path.join(temp, "ignored.txt"), "not ABL");
            const result = runNode(path.join(root, "out", "cli", "benchmarkMinify.js"), [temp]);
            assert.equal(result.status, 1, result.stderr);
            assert.match(result.stderr, /FAIL .*bad\.i: ABL parse error/);
            assert.match(result.stdout, /1\/2 \(50\.00% AST match\)/);
            fs.unlinkSync(path.join(temp, "ok.P"));
            fs.unlinkSync(path.join(nested, "bad.i"));
            const empty = runNode(path.join(root, "out", "cli", "benchmarkMinify.js"), [temp]);
            assert.equal(empty.status, 1);
            assert.match(empty.stderr, /No \.p, \.cls, or \.i files/);
        } finally {
            fs.rmSync(temp, { recursive: true, force: true });
        }
    });
});
