import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import {
    findGluedStatementPeriods, initializeAblMinifier, minifyAbl, verifyAblEquivalence,
} from "../minifier/minifyAbl";
import { buildSystemPrompt, extractCode } from "../aiMinify/compactPrompt";
import { formatWithCli, lineCount, repoRoot } from "../aiMinify/formatWithCli";

/**
 * Replays recorded AI output (resources/aiMinifyTests/<case>/) offline:
 * compact code from the model → formatter → same AST, readable, stable.
 * Re-record with `npm run record-ai-samples` (billed, manual).
 */
const fixtures = path.join(repoRoot, "resources", "aiMinifyTests");

interface Meta {
    source: string;
    extension: string;
    status: "valid" | "invalid";
    error?: string;
}

const cases = fs.readdirSync(fixtures, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

suite("AI-generated compact ABL round-trip", () => {
    suiteSetup(async () => {
        await initializeAblMinifier();
    });

    test("fixture corpus is present", () => {
        assert.ok(cases.length > 0, `no cases in ${fixtures}`);
    });

    for (const name of cases) {
        const dir = path.join(fixtures, name);
        const meta: Meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
        const read = (file: string) => fs.readFileSync(path.join(dir, `${file}.${meta.extension}`), "utf8");

        if (meta.status === "invalid") {
            // The model broke a compact rule; the pipeline must refuse, not reformat into other code.
            test(`${name}: rule-breaking output is rejected`, () => {
                const compact = read("compact");
                if (findGluedStatementPeriods(compact).length === 0) {
                    assert.throws(() => minifyAbl(compact), /parse error/,
                        "expected a glued statement period or a parse error");
                }
            });
            continue;
        }

        test(`${name}: compact output formats to the expected, equivalent code`, () => {
            const compact = read("compact");
            assert.deepEqual(findGluedStatementPeriods(compact), [], "statement periods must be followed by whitespace");
            const pretty = formatWithCli(compact, meta.extension);

            verifyAblEquivalence(compact, pretty);
            assert.ok(lineCount(pretty) > lineCount(compact),
                `formatting should expand ${lineCount(compact)} line(s), got ${lineCount(pretty)}`);
            assert.equal(formatWithCli(pretty, meta.extension), pretty, "formatting must be idempotent");
            // core.autocrlf may rewrite checked-out fixtures; EOL style is not under test here.
            const lf = (text: string) => text.replace(/\r\n/g, "\n");
            assert.equal(lf(pretty), lf(read("expected")));
        });

        test(`${name}: compact output is already near the minifier's floor`, () => {
            const compact = read("compact");
            const minified = minifyAbl(compact, { stripComments: true });
            verifyAblEquivalence(compact, minified);
            // Whitespace the model left in, as a share of its output. Loose bound: catches a model
            // that ignored the compact instructions, not small stylistic differences.
            const slack = 1 - minified.length / compact.length;
            assert.ok(slack < 0.15, `compact output is ${(slack * 100).toFixed(1)}% larger than minifyAbl's`);
        });

        if (fs.existsSync(path.join(dir, `normal.${meta.extension}`))) {
            test(`${name}: minifying the normal answer keeps its AST`, () => {
                const normal = read("normal");
                verifyAblEquivalence(normal, minifyAbl(normal, { stripComments: true }));
            });
        }
    }

    test("compact prompt carries the minifier's own example and the period rule", () => {
        const source = fs.readFileSync(path.join(repoRoot, "resources", "minifierTests", "basic.p"), "utf8");
        const prompt = buildSystemPrompt("compact", source);
        const example = minifyAbl(source, { stripComments: true });
        assert.ok(prompt.includes(example));
        assert.match(prompt, /period MUST be followed by a space/);
        verifyAblEquivalence(source, example);
        assert.doesNotMatch(buildSystemPrompt("normal"), /compact/i);
    });

    test("detects statement periods glued to the next token", () => {
        assert.deepEqual(findGluedStatementPeriods("x = 1.MESSAGE x."), [{ line: 1, column: 6 }]);
        assert.deepEqual(findGluedStatementPeriods("DO: x = 1. END.MESSAGE 2."), [{ line: 1, column: 15 }]);
        assert.deepEqual(findGluedStatementPeriods("DEFINE VARIABLE x AS INTEGER NO-UNDO.\nx = 1."), []);
        // Qualified names, decimals, strings and comments are not statement periods.
        assert.deepEqual(findGluedStatementPeriods(
            'USING Progress.Lang.*. MESSAGE Customer.Name 1.5 "a.b" /* c.d */ oObj:Method().'), []);
        // Known limit: when a glued period also forms a qualified name, the grammar
        // reads `y.z` and no syntactic check can recover the intended two statements.
        assert.deepEqual(findGluedStatementPeriods("x = y.z = 1."), []);
    });

    test("extractCode strips fences and surrounding prose", () => {
        assert.equal(extractCode("```abl\nMESSAGE 1.\n```"), "MESSAGE 1.");
        assert.equal(extractCode("Here:\n```\nMESSAGE 1.\r\n```\nDone."), "MESSAGE 1.");
        assert.equal(extractCode("  MESSAGE 1.  "), "MESSAGE 1.");
    });
});
