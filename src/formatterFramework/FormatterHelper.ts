import { SyntaxNode } from "web-tree-sitter";
import { Position } from "vscode";
import { FullText } from "../model/FullText";
import { SyntaxNodeType } from "../model/SyntaxNodeType";
import { ExcludeAnnotationType } from "../model/ExcludeAnnotationType";

type ParentState = {
    currentlyInsideParentheses: boolean;
};

export class FormatterHelper {
    public static readonly anyEolRegex = /\r\n|\n|\r/;

    /**
     * Node whose indentation a DO block should follow: the IF, CASE branch or
     * ELSE / ELSE IF owner for a DO block attached to one, otherwise the node.
     */
    public static getParentIndentationSourceNode(node: SyntaxNode): SyntaxNode {
        if (
            node.type === SyntaxNodeType.DoBlock &&
            node.parent?.type === SyntaxNodeType.IfStatement
        ) {
            return node.parent;
        } else if (
            node.type === SyntaxNodeType.DoBlock &&
            (node.parent?.type === SyntaxNodeType.CaseWhenBranch ||
                node.parent?.type === SyntaxNodeType.CaseOtherwiseBranch)
        ) {
            return node.parent;
        } else if (
            node.type === SyntaxNodeType.DoBlock &&
            (node.parent?.type === SyntaxNodeType.ElseIfStatement ||
                node.parent?.type === SyntaxNodeType.ElseStatement)
        ) {
            if (node.parent.parent === null) {
                return node.parent;
            }

            return node.parent.parent;
        }
        return node;
    }

    /**
     * Formats a comment inside an IF or CASE statement: an inline comment stays
     * on its line after one space; a standalone comment keeps its own line and
     * its lines are re-indented to the comment's indentation.
     */
    public static formatComment(node: SyntaxNode, fullText: FullText): string {
        const commentText = FormatterHelper.getCurrentText(node, fullText);

        let isInline = false;
        const prevSibling = node.previousSibling;
        if (prevSibling) {
            const between = fullText.text.substring(
                prevSibling.endIndex,
                node.startIndex
            );
            if (!FormatterHelper.anyEolRegex.test(between)) {
                isInline = true;
            }
        }

        if (isInline) {
            return " " + commentText.trim();
        } else {
            const commentStart = node.startIndex;
            const lineStart = FormatterHelper.findLineStart(
                fullText.text,
                commentStart
            );
            const indentMatch = fullText.text
                .substring(lineStart, commentStart)
                .match(/^\s*/);
            const baseIndent = indentMatch ? indentMatch[0] : "";

            const lines = commentText.split(FormatterHelper.anyEolRegex);
            let result = "";
            lines.forEach((line) => {
                let outLine = line;
                if (line.trim().length > 0 && !line.startsWith(baseIndent)) {
                    outLine = baseIndent + line.trimStart();
                }
                result += fullText.eolDelimiter + outLine.trimEnd();
            });
            return result;
        }
    }

    /** True when the node directly follows a comment that ends its own line. */
    public static isAfterStandaloneComment(
        node: SyntaxNode,
        fullText: FullText
    ): boolean {
        const prevSibling = node.previousSibling;
        if (prevSibling && prevSibling.type === SyntaxNodeType.Comment) {
            const between = fullText.text.substring(
                prevSibling.endIndex,
                node.startIndex
            );
            return FormatterHelper.anyEolRegex.test(between);
        }
        return false;
    }

    /**
     * Joins the children of a type-tuning node with single spaces; ERROR
     * children are passed through unchanged.
     */
    public static collectTypeTuningString(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        let resultString = "";
        node.children.forEach((child) => {
            resultString = resultString.concat(
                FormatterHelper.getTypeTuningString(child, fullText)
            );
        });
        return resultString;
    }

    private static getTypeTuningString(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        let newString = "";
        const text = FormatterHelper.getCurrentText(node, fullText).trim();
        switch (node.type) {
            // Parse failure: passthrough only — never rebuild from it. See AGENTS.md.
            case SyntaxNodeType.Error:
                newString = FormatterHelper.getCurrentText(node, fullText);
                break;
            default:
                newString = text.length === 0 ? "" : " " + text;
                break;
        }
        return newString;
    }

    public static getActualTextIndentation(
        input: string,
        fullText: FullText
    ): number {
        // Use a regular expression to match leading whitespace and new lines
        const regex = new RegExp(`^\\s*${fullText.eolDelimiter}\\s*`);
        const match = input.match(regex);

        if (match) {
            // Get the last part of the match after the last new line
            const lastNewLineIndex = match[0].lastIndexOf(
                fullText.eolDelimiter
            );
            const leadingSpaces = match[0].slice(lastNewLineIndex + 1);
            // Return the number of spaces after the last new line
            return leadingSpaces.length;
        }
        // Return 0 if there are no leading spaces and new lines before text starts
        return input.length - input.trimStart().length;
    }

    public static getActualTextRow(input: string, fullText: FullText): number {
        let newLineCount = 0;
        let encounteredNonWhitespace = false;
        const eolDelimiter = fullText.eolDelimiter;

        for (let i = 0; i < input.length; i++) {
            if (input.substr(i, eolDelimiter.length) === eolDelimiter) {
                newLineCount++;
                i += eolDelimiter.length - 1;
            } else if (!/\s/.test(input[i])) {
                encounteredNonWhitespace = true;
                break;
            }
        }

        return encounteredNonWhitespace ? newLineCount : 0;
    }

    public static getActualStatementIndentation(
        node: SyntaxNode,
        fullText: FullText
    ): number {
        const nodeText = FormatterHelper.getCurrentText(node, fullText);

        if (nodeText.match(/^[^\s]/)) {
            return node.startPosition.column;
        }

        // Use a regular expression to match leading whitespace and new lines
        const regex = new RegExp(`^\\s*${fullText.eolDelimiter}\\s*`);
        const match = nodeText.match(regex);
        if (match) {
            // Get the last part of the match after the last new line
            const lastNewLineIndex = match[0].lastIndexOf(
                fullText.eolDelimiter
            );
            const leadingSpaces = match[0].slice(
                lastNewLineIndex + fullText.eolDelimiter.length
            );
            // Return the number of spaces after the last new line
            return leadingSpaces.length;
        }
        // Return 0 if there are no leading spaces and new lines before text starts
        return nodeText.length - nodeText.trimStart().length;
    }

    public static getCurrentText(
        node: Readonly<SyntaxNode>,
        fullText: Readonly<FullText>
    ): string {
        if (node !== undefined && fullText !== undefined) {
            return fullText.text.substring(node.startIndex, node.endIndex);
        }
        return "";
    }

    public static getBodyText(
        node: Readonly<SyntaxNode>,
        fullText: Readonly<FullText>
    ): string {
        let text = this.getCurrentText(node, fullText);
        let firstColonIndex = text.indexOf(":");
        return text.substring(firstColonIndex + 1);
    }

    public static findLineStart(text: string, index: number): number {
        const slice = text.substring(0, index);
        const lastCr = slice.lastIndexOf("\r");
        const lastLf = slice.lastIndexOf("\n");
        const lastLineBreak = Math.max(lastCr, lastLf);

        return lastLineBreak === -1 ? 0 : lastLineBreak + 1;
    }

    public static getCurrentTextMultilineAdjust(
        node: Readonly<SyntaxNode>,
        fullText: Readonly<FullText>,
        moveDelta: number
    ): string {
        const text = FormatterHelper.getCurrentText(node, fullText);
        return FormatterHelper.addIndentation(
            text,
            moveDelta,
            fullText.eolDelimiter
        );
    }

    public static addIndentation(
        text: string,
        moveDelta: number,
        eolDelimiter: string
    ): string {
        // Split the text into lines
        const lines = text.split(eolDelimiter);

        // Add indentation to each line except the first one
        const indentedLines = lines.map((line, index) => {
            return index === 0
                ? line
                : " ".repeat(
                      Math.max(
                          0,
                          FormatterHelper.countLeadingSpaces(line) + moveDelta
                      )
                  ) + line.trim();
        });

        // Join the lines back into a single string
        return indentedLines.join(eolDelimiter);
    }

    public static alignIndentation(
        text: string,
        leadingSpaces: number,
        eolDelimiter: string
    ): string {
        // Split the text into lines
        const lines = text.split(eolDelimiter);

        // Change indentation to each line except the first one
        const indentedLines = lines.map((line, index) => {
            return index === 0
                ? line
                : " ".repeat(Math.max(0, leadingSpaces)) + line.trim();
        });

        // Join the lines back into a single string
        return indentedLines.join(eolDelimiter);
    }

    private static countLeadingSpaces(text: string): number {
        // Use a regular expression to match leading spaces
        const match = text.match(/^(\s*)/);
        // If there's a match, return the length of the matched string; otherwise, return 0
        return match ? match[1].length : 0;
    }

    public static collectExpression(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        let resultString = "";
        let state: ParentState = { currentlyInsideParentheses: false };
        node.children.forEach((child) => {
            resultString = resultString.concat(
                this.getExpressionString(child, fullText, state)
            );
        });

        // Clean up spacing for parenthesized expressions
        if (node.type === SyntaxNodeType.ParenthesizedExpression) {
            resultString = resultString
                .replace(/\(\s+/g, "(")
                .replace(/\s+\)/g, ")");
        }

        if (node.type === SyntaxNodeType.Assignment) {
            // In this case, we need to trim the spaces at the start of the string as well
            resultString = resultString.trimStart();
        } else if (node.type === SyntaxNodeType.VariableAssignment) {
            resultString = resultString.trimStart() + ".";
        }
        const parent = node.parent;
        if (
            parent !== null &&
            (parent.type === SyntaxNodeType.ArrayAccess ||
                parent.type === SyntaxNodeType.Argument ||
                parent.type === SyntaxNodeType.Arguments ||
                parent.type === SyntaxNodeType.AblStatement)
        ) {
            // // Check if previous sibling is an identifier (like "where")
            // // If so, preserve leading space to avoid joining words
            const prevSibling = node.previousSibling;
            if (prevSibling && prevSibling.type === SyntaxNodeType.Identifier) {
                return resultString.trimEnd();
            }
            return resultString.trim();
        } else {
            return resultString.trimEnd();
        }
    }

    private static getExpressionString(
        node: SyntaxNode,
        fullText: Readonly<FullText>,
        state: ParentState
    ): string {
        if (state.currentlyInsideParentheses === true) {
            return this.getParenthesizedExpressionString(node, fullText);
        }
        let newString = "";

        switch (node.type) {
            case SyntaxNodeType.ParenthesizedExpression: {
                // CRITICAL FIX: Check if children have corrupted positions
                // Maximum expected span for a single parenthesis character
                // Values exceeding this indicate corrupted parser data
                const maxParenthesisSpan = 5;

                const hasCorruptedChildren = node.children.some((child) => {
                    const childSpan = child.endIndex - child.startIndex;
                    return (
                        child.startIndex > child.endIndex ||
                        child.startIndex < node.startIndex ||
                        child.endIndex > node.endIndex ||
                        ((child.type === SyntaxNodeType.LeftParenthesis ||
                            child.type === SyntaxNodeType.RightParenthesis) &&
                            childSpan > maxParenthesisSpan)
                    );
                });

                if (hasCorruptedChildren) {
                    newString = this.getCurrentText(node, fullText);
                } else {
                    node.children.forEach((child) => {
                        newString = newString.concat(
                            this.getParenthesizedExpressionString(
                                child,
                                fullText
                            )
                        );
                    });
                }
                break;
            }
            case SyntaxNodeType.LeftParenthesis:
                state.currentlyInsideParentheses = true;
                newString = this.getParenthesizedExpressionString(
                    node,
                    fullText
                );
                break;
            case SyntaxNodeType.RightParenthesis:
                state.currentlyInsideParentheses = false;
                newString = this.getParenthesizedExpressionString(
                    node,
                    fullText
                );
                break;
            default:
                const text = FormatterHelper.getCurrentText(
                    node,
                    fullText
                ).trim();
                newString = text.length === 0 ? "" : " " + text;
                break;
        }
        return newString;
    }

    public static getParenthesizedExpressionString(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ) {
        let newString = "";
        if (node.type === SyntaxNodeType.LeftParenthesis) {
            const skipBefore = FormatterHelper.hasSkipKeyword(node);
            newString =
                (skipBefore ? "" : " ") +
                FormatterHelper.getCurrentText(node, fullText).trim();
        } else if (
            node.type === SyntaxNodeType.RightParenthesis ||
            (node.previousSibling !== null &&
                node.previousSibling.type === SyntaxNodeType.LeftParenthesis)
        ) {
            newString = FormatterHelper.getCurrentText(
                node,
                fullText
            ).trimStart();
        } else {
            newString = FormatterHelper.getCurrentText(node, fullText);
        }
        return newString;
    }

    public static hasSkipKeyword(node: SyntaxNode): boolean | null {
        return (
            !!node.parent &&
            !!node.parent.previousSibling &&
            node.parent.previousSibling.type === SyntaxNodeType.SkipKeyword
        );
    }

    public static getExcludedRanges(
        node: SyntaxNode
    ): { start: number; end: number }[] {
        const ranges: { start: number; end: number }[] = [];
        let excludeStart: number | null = null;

        const visit = (n: SyntaxNode) => {
            if (n.type === SyntaxNodeType.Annotation) {
                const text = n.text.replace(/[\s.@"]/g, "").toUpperCase();

                if (text === ExcludeAnnotationType.excludeStartAnnotation) {
                    excludeStart = n.startPosition.row;
                } else if (
                    text === ExcludeAnnotationType.excludeEndAnnotation
                ) {
                    if (excludeStart !== null) {
                        ranges.push({
                            start: excludeStart,
                            end: n.endPosition.row,
                        });
                        excludeStart = null;
                    } else {
                        ranges.push({
                            start: n.startPosition.row,
                            end: n.endPosition.row,
                        });
                    }
                }
            }

            n.children.forEach(visit);
        };

        visit(node);

        const uniqueRanges = ranges.filter(
            (currentRange, currentIndex, allRanges) =>
                currentIndex ===
                allRanges.findIndex(
                    (otherRange) =>
                        otherRange.start === currentRange.start &&
                        otherRange.end === currentRange.end
                )
        );

        return uniqueRanges;
    }
}
