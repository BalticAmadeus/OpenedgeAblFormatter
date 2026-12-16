import Parser, { SyntaxNode } from "web-tree-sitter";
import * as path from "path";

export interface MinifyAblOptions {
    stripComments?: boolean;
}

interface TokenSpan {
    start: number;
    end: number;
    text: string;
    kind: "token" | "comment" | "directive";
    includeBefore?: boolean;
    includeAfter?: boolean;
}

let parser: Parser | undefined;
let initialization: Promise<void> | undefined;

/** Initialize once before calling the synchronous minifyAbl API. */
export function initializeAblMinifier(
    wasmPath = path.resolve(__dirname, "..", "..", "resources", "tree-sitter-abl.wasm")
): Promise<void> {
    initialization ??= (async () => {
        await Parser.init();
        const language = await Parser.Language.load(wasmPath);
        const initializedParser = new Parser();
        initializedParser.setLanguage(language);
        parser = initializedParser;
    })();
    return initialization;
}

function assertValid(node: SyntaxNode): void {
    if (node.isMissing() ||
        (node.type === "ERROR" && node.text.trim() !== "ERROR")) {
        const { row, column } = node.startPosition;
        throw new Error(`ABL parse error: ${node.type} at ${row + 1}:${column + 1}`);
    }
    for (const child of node.children) {
        assertValid(child);
    }
}

/**
 * Include anonymous nodes and punctuation hidden in gaps, not just named nodes.
 * Only exterior token whitespace and parser-recognized comments are trivia.
 */
function signature(node: SyntaxNode): unknown {
    if (node.type === "comment") {
        return undefined;
    }
    if (node.type === "preprocessor_directive") {
        return [node.type, node.isNamed(), node.text.trimStart()];
    }
    if (node.childCount === 0 && node.type !== "source_code") {
        return [node.type, node.isNamed(), node.text.trim()];
    }
    const parts: unknown[] = [];
    const text = node.text;
    let offset = node.startIndex;
    for (const child of node.children) {
        const gap = text.slice(offset - node.startIndex, child.startIndex - node.startIndex)
            .replace(/\s/g, "");
        if (gap) {
            parts.push(["gap", gap]);
        }
        const value = signature(child);
        if (value !== undefined) {
            parts.push(value);
        }
        offset = child.endIndex;
    }
    const tail = text.slice(offset - node.startIndex).replace(/\s/g, "");
    if (tail) {
        parts.push(["gap", tail]);
    }
    return [node.type, node.isNamed(), parts];
}

/** Throws on invalid input/output; compares complete CST structure modulo trivia. */
export function verifyAblEquivalence(source: string, result: string): void {
    const readyParser = requireParser();
    const original = readyParser.parse(source);
    try {
        assertValid(original.rootNode);
        const minified = readyParser.parse(result);
        try {
            assertValid(minified.rootNode);
            assertEquivalent(original.rootNode, minified.rootNode);
        } finally {
            minified.delete();
        }
    } finally {
        original.delete();
    }
}

function assertEquivalent(original: SyntaxNode, minified: SyntaxNode): void {
    if (JSON.stringify(signature(original)) !== JSON.stringify(signature(minified))) {
        throw new Error("ABL AST mismatch after minification");
    }
}

const opaqueNodeTypes = new Set(["comment", "string_literal", "preprocessor_directive", "include"]);

/**
 * ABL ends a statement only at a period followed by whitespace, but the
 * grammar also accepts `x = 1.MESSAGE x.`, so a parse check cannot catch it.
 * Reports every statement period glued to the next token (1-based positions).
 */
export function findGluedStatementPeriods(source: string): { line: number; column: number }[] {
    const tree = requireParser().parse(source);
    const found = new Map<number, { line: number; column: number }>();
    const visit = (node: SyntaxNode) => {
        if (opaqueNodeTypes.has(node.type) || node.childCount === 0) {
            return; // leaves include the `.` inside qualified names like Customer.Name
        }
        const next = source[node.endIndex];
        if (node.text.endsWith(".") && next !== undefined && !/\s/.test(next) && !found.has(node.endIndex)) {
            found.set(node.endIndex, { line: node.endPosition.row + 1, column: node.endPosition.column });
        }
        node.children.forEach(visit);
    };
    try {
        visit(tree.rootNode);
    } finally {
        tree.delete();
    }
    return [...found.values()].sort((a, b) => a.line - b.line || a.column - b.column);
}

function requireParser(): Parser {
    if (!parser) {
        throw new Error("Call and await initializeAblMinifier() before minifyAbl().");
    }
    return parser;
}

function collectSpans(node: SyntaxNode, source: string, stripComments: boolean): TokenSpan[] {
    const spans: TokenSpan[] = [];
    const addSpan = (start: number, end: number, kind: TokenSpan["kind"]) => {
        const raw = source.slice(start, end);
        const text = kind === "directive" ? raw.trimStart() : raw.trim();
        if (text) {
            start += raw.length - raw.trimStart().length;
            spans.push({ start, end: start + text.length, text, kind });
        }
    };
    const visit = (current: SyntaxNode) => {
        if (current.type === "comment") {
            if (!stripComments) {
                addSpan(current.startIndex, current.endIndex, "comment");
            }
            return;
        }
        if (current.type === "preprocessor_directive") {
            // Conditional directives can contain whole unparsed branches.
            addSpan(current.startIndex, current.endIndex, "directive");
            return;
        }
        if (current.childCount === 0 || current.type === "string_literal") {
            addSpan(current.startIndex, current.endIndex, "token");
            return;
        }
        const firstSpan = spans.length;
        let offset = current.startIndex;
        for (const child of current.children) {
            addSpan(offset, child.startIndex, "token");
            visit(child);
            offset = child.endIndex;
        }
        addSpan(offset, current.endIndex, "token");
        if (current.type === "include") {
            // Includes can expand to arbitrary token sequences.
            if (spans[firstSpan]) {
                spans[firstSpan].includeBefore = true;
                spans[spans.length - 1].includeAfter = true;
            }
        }
    };
    visit(node);
    return spans;
}

function separator(left: TokenSpan, right: TokenSpan): string {
    if (left.kind === "directive" || right.kind === "directive" ||
        (left.kind === "comment" && left.text.startsWith("//"))) {
        return "\n";
    }
    if (left.includeAfter || right.includeBefore ||
        left.kind === "comment" || right.kind === "comment") {
        return " ";
    }
    if (left.text === ".") {
        return " ";
    }
    // Never join statement periods, identifiers, hyphens, or operator pairs.
    // Restrict spacing removal to unambiguous grouping/comma boundaries.
    if (/[(\[]$/.test(left.text) || /^[),\]]/.test(right.text) ||
        right.text === "(" || left.text === ",") {
        return "";
    }
    return " ";
}

export function minifyAbl(source: string, options: MinifyAblOptions = {}): string {
    const tree = requireParser().parse(source);
    try {
        assertValid(tree.rootNode);
        const spans = collectSpans(tree.rootNode, source, options.stripComments ?? false);
        let result = "";
        let previous: TokenSpan | undefined;
        for (const span of spans) {
            if (previous) {
                // Preserve existing adjacency (Table.Field, operators, escapes).
                const adjacent = previous.end === span.start;
                result += adjacent && previous.kind === "token" && span.kind === "token" &&
                    !previous.includeAfter && !span.includeBefore
                    ? ""
                    : separator(previous, span);
            } else if (span.kind === "directive") {
                result += "\n";
            }
            result += span.text;
            previous = span;
        }
        if (previous?.kind === "directive" ||
            (previous?.kind === "comment" && previous.text.startsWith("//"))) {
            result += "\n";
        }
        const minified = requireParser().parse(result);
        try {
            assertValid(minified.rootNode);
            assertEquivalent(tree.rootNode, minified.rootNode);
        } finally {
            minified.delete();
        }
        return result;
    } finally {
        tree.delete();
    }
}
