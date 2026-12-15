import * as assert from "node:assert";
import {
    compareOutputNames, getCompilationRegressions, getRCodeName, parseCompilationResults,
} from "../compilation";

suite("Compilation harness", () => {
    test("sorts output names case-insensitively with a deterministic tie-breaker", () => {
        const names = ["OpenEdge_B.r", "z.r", "openedge_a.r", "A.r", "a.r", "OpenEdge_A.r"];
        assert.deepStrictEqual(names.sort(compareOutputNames),
            ["A.r", "a.r", "OpenEdge_A.r", "openedge_a.r", "OpenEdge_B.r", "z.r"]);
    });

    test("retains compiler failures and all messages even when r-code exists", () => {
        const results = parseCompilationResults(
            "VERSION\t12.8\nRESULT\tadm2/containr.p\tyes\t2\n" +
            "MESSAGE\tadm2/containr.p\t195\tTHEN is missing\n" +
            "MESSAGE\tadm2/containr.p\t196\tCould not understand line 1\nCOMPLETE\t1\n",
            "adm2/containr.r\n", ["adm2/containr.p"]
        );
        assert.strictEqual(results.units.get("adm2/containr.p")?.failed, true);
        assert.deepStrictEqual(results.units.get("adm2/containr.p")?.messages,
            ["195: THEN is missing", "196: Could not understand line 1"]);
        assert.ok(results.outputs.has("adm2_containr.r"));
    });

    test("rejects incomplete runs, missing messages and unexpected sources", () => {
        assert.throws(() => parseCompilationResults(
            "RESULT\ta.p\tno\t0\n", "a.r\n", ["a.p"]), /Incomplete compilation/);
        assert.throws(() => parseCompilationResults(
            "RESULT\ta.p\tyes\t1\nCOMPLETE\t1\n", "a.r\n", ["a.p"]), /Missing compiler messages/);
        assert.throws(() => parseCompilationResults(
            "RESULT\tother.p\tno\t0\nCOMPLETE\t1\n", "other.r\n", ["a.p"]), /Invalid compiler result/);
    });

    test("uses class namespaces while preserving procedure directories", () => {
        assert.strictEqual(getRCodeName("corelib/OpenEdge/Core/DataTypeEnum.cls"), "OpenEdge_Core_DataTypeEnum.r");
        assert.strictEqual(getRCodeName("netlib/OpenEdge/Net/HTTP/ClientBuilder.cls"), "OpenEdge_Net_HTTP_ClientBuilder.r");
        assert.strictEqual(getRCodeName("corelib/OpenEdge/Core/Util/leakobject.p"), "corelib_OpenEdge_Core_Util_leakobject.r");
        assert.strictEqual(getRCodeName("prodict/pro/_domain-model.cls"), "prodict_pro__domain-model.r");
    });

    test("detects source regressions hidden by colliding include r-code", () => {
        const sources = ["adm2/containr.i", "adm2/containr.p", "broken.p", "known.p"];
        const before = parseCompilationResults(
            "RESULT\tadm2/containr.i\tno\t0\nRESULT\tadm2/containr.p\tno\t0\n" +
            "RESULT\tbroken.p\tyes\t0\nRESULT\tknown.p\tno\t0\nCOMPLETE\t4\n",
            "adm2/containr.r\nknown.r\n", sources
        );
        const after = parseCompilationResults(
            "RESULT\tadm2/containr.i\tno\t0\nRESULT\tadm2/containr.p\tyes\t0\n" +
            "RESULT\tbroken.p\tyes\t0\nRESULT\tknown.p\tyes\t0\nCOMPLETE\t4\n",
            "adm2/containr.r\n", sources
        );
        assert.deepStrictEqual(getCompilationRegressions(before, after, ["known.r"]), ["adm2/containr.p"]);
    });
});
