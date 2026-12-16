import { SyntaxNode } from "web-tree-sitter";
import { bodyBlockKeywords, SyntaxNodeType } from "../model/SyntaxNodeType";
import { FullText } from "../model/FullText";

// Multi-line blocks are already laid out by the block formatter.
function isSingleLine(node: SyntaxNode | null): boolean {
    return node !== null && node.startPosition.row === node.endPosition.row;
}

/**
 * Seed statement lines in pass 1 so indentation never has to invent them.
 * Only whitespace before top-level statements, inside single-line blocks,
 * and between body statements sharing a row is replaced.
 */
export function expandCompactLayout(
    root: SyntaxNode,
    fullText: FullText,
    tabSize: number,
    expandBlocks = true
): string {
    // Keep recovery trees and annotated source (including exclusions) untouched.
    if (root.hasError() || root.descendantsOfType(SyntaxNodeType.Annotation).length > 0) {
        return fullText.text;
    }
    const source = fullText.text;
    const edits = new Map<number, { end: number; indentation: number }>();
    const startLine = (node: SyntaxNode, depth: number) => {
        const raw = node.text;
        const start = node.startIndex + raw.length - raw.trimStart().length;
        let whitespaceStart = start;
        while (whitespaceStart > 0 && /[ \t]/.test(source[whitespaceStart - 1])) {
            whitespaceStart--;
        }
        if (whitespaceStart === 0 || /[\r\n]/.test(source[whitespaceStart - 1])) {
            return;
        }
        // ABL ends a statement only at a period followed by whitespace. Where the
        // source has none, the CST boundary is a misparse (the grammar splits
        // `RELEASE db.Table.` into two statements), and a line break here would
        // change the program. Leaving it on one line is always safe.
        if (whitespaceStart === start) {
            return;
        }
        edits.set(whitespaceStart, { end: start, indentation: depth * tabSize });
    };
    const visit = (node: SyntaxNode, depth: number) => {
        if (node.type === SyntaxNodeType.Comment ||
            node.type === "preprocessor_directive" ||
            node.type === "include" || node.type === "string_literal") {
            return;
        }
        const isBody = bodyBlockKeywords.has(node.type);
        if (node.type === SyntaxNodeType.SourceCode || isBody) {
            const childDepth = isBody ? depth + 1 : depth;
            const expand = !isBody || (expandBlocks && isSingleLine(node.parent));
            let previous: SyntaxNode | undefined;
            for (const child of node.children) {
                if (child.type !== SyntaxNodeType.ColonKeyword) {
                    // Trailing comments stay attached to the statement they annotate.
                    const sharesRow = expandBlocks && previous !== undefined &&
                        previous.endPosition.row === child.startPosition.row;
                    const trailingComment = child.type === SyntaxNodeType.Comment &&
                        previous !== undefined;
                    if ((expand || sharesRow) && !trailingComment) {
                        startLine(child, childDepth);
                    }
                    visit(child, childDepth);
                    previous = child;
                }
            }
            return;
        }
        const hasBody = node.children.some((child) => bodyBlockKeywords.has(child.type));
        for (const child of node.children) {
            if (expandBlocks && hasBody && isSingleLine(node) &&
                child.type === SyntaxNodeType.EndKeyword) {
                startLine(child, depth);
            }
            visit(child, depth);
        }
    };
    visit(root, 0);
    let result = "";
    let offset = 0;
    for (const [start, edit] of [...edits].sort(([a], [b]) => a - b)) {
        result += source.slice(offset, start) + fullText.eolDelimiter +
            " ".repeat(edit.indentation);
        offset = edit.end;
    }
    return result + source.slice(offset);
}
