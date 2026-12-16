import { minifyAbl } from "../minifier/minifyAbl";

export type GenerationMode = "normal" | "compact";

/**
 * Rules mirror minifyAbl's separator() so model output stays inside the
 * dialect the minifier, parser and formatter already agree on.
 */
export const COMPACT_RULES = [
    "Write the code in compact form to save output tokens. A formatter will re-indent it afterwards, so layout does not matter, only correctness.",
    "- Put the whole program on as few lines as possible, with a single space between tokens. No indentation and no blank lines.",
    "- A statement-ending period MUST be followed by a space or a newline. Never write `END.MESSAGE` or `x = 1.y = 2.`: ABL reads a period followed by a letter as part of a name.",
    "- Write no space after `(` and none before `)` or `,`, and none after `,`.",
    "- Keep qualified names and member access together: `Customer.Name`, `oObj:Method()`.",
    "- Keep spaces around operators, especially `-`, because `a-b` is one identifier in ABL.",
    "- Put each preprocessor directive (`&IF`, `&THEN`, `&ENDIF`, `&SCOPED-DEFINE`, `&GLOBAL-DEFINE`) on its own line.",
    "- Write no comments.",
    "- Never shorten or drop keywords, options or statements to save space (keep NO-UNDO, NO-LOCK, full keyword spelling). Only whitespace may change.",
].join("\n");

const COMMON_RULES = [
    "You write Progress OpenEdge ABL code.",
    "Reply with only the ABL source code: no markdown fences, no explanation before or after it.",
].join("\n");

/** Example built from a real fixture by the AST-safe minifier, so it is valid compact ABL. */
export function buildCompactExample(source: string): string {
    return minifyAbl(source, { stripComments: true });
}

export function buildSystemPrompt(mode: GenerationMode, exampleSource?: string): string {
    if (mode === "normal") {
        return `${COMMON_RULES}\nUse conventional, readable formatting with indentation.`;
    }
    const example = exampleSource === undefined ? "" :
        `\n\nExample of the compact form:\n${buildCompactExample(exampleSource)}`;
    return `${COMMON_RULES}\n${COMPACT_RULES}${example}`;
}

/** Models sometimes wrap code in fences despite instructions; keep only the code. */
export function extractCode(reply: string): string {
    const fenced = /```[A-Za-z0-9_-]*\r?\n([\s\S]*?)\r?\n?```/.exec(reply);
    return (fenced ? fenced[1] : reply).trim();
}
