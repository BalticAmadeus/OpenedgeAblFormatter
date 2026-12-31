import * as assert from "node:assert";
import {
    getSelectedLineRange,
    wrapInExclusion,
} from "../../utils/excludeFromFormatting";

suite("Exclude from formatting", () => {
    test("a partial selection covers whole lines", () => {
        assert.deepStrictEqual(
            getSelectedLineRange({ line: 1 }, { line: 3, character: 4 }),
            { firstLine: 1, lastLine: 3 }
        );
    });

    test("a selection ending at column 0 leaves that line out", () => {
        assert.deepStrictEqual(
            getSelectedLineRange({ line: 1 }, { line: 3, character: 0 }),
            { firstLine: 1, lastLine: 2 }
        );
    });

    test("annotations follow the smallest indentation", () => {
        assert.strictEqual(
            wrapInExclusion(["        a = 1.", "", "    b = 2."]),
            [
                "    @AblFormatterExcludeStart.",
                "        a = 1.",
                "",
                "    b = 2.",
                "    @AblFormatterExcludeEnd.",
            ].join("\n")
        );
    });
});
