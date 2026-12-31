import { SyntaxNode } from "web-tree-sitter";
import { IFormatter } from "../../formatterFramework/IFormatter";
import { CodeEdit } from "../../model/CodeEdit";
import { FullText } from "../../model/FullText";
import { AFormatter } from "../AFormatter";
import { RegisterFormatter } from "../../formatterFramework/formatterDecorator";
import { SyntaxNodeType } from "../../model/SyntaxNodeType";
import { FormatterHelper } from "../../formatterFramework/FormatterHelper";
import { AssignSettings } from "./AssignSettings";
import { IConfigurationManager } from "../../utils/IConfigurationManager";

@RegisterFormatter
export class AssignFormatter extends AFormatter implements IFormatter {
    private startColumn = 0;
    private assignBodyValue = "";

    public static readonly formatterLabel = "assignFormatting";
    private readonly settings: AssignSettings;

    public constructor(configurationManager: IConfigurationManager) {
        super(configurationManager);
        this.settings = new AssignSettings(configurationManager);
    }

    match(node: Readonly<SyntaxNode>): boolean {
        return node.type === SyntaxNodeType.AssignStatement;
    }

    compare(node1: Readonly<SyntaxNode>, node2: Readonly<SyntaxNode>): boolean {
        return super.compare(node1, node2);
    }

    parse(
        node: Readonly<SyntaxNode>,
        fullText: Readonly<FullText>
    ): CodeEdit | CodeEdit[] | undefined {
        this.collectAssignStructure(node, fullText);
        return this.getCodeEdit(
            node,
            FormatterHelper.getCurrentText(node, fullText),
            this.assignBodyValue,
            fullText
        );
    }

    private collectAssignStructure(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ) {
        this.startColumn = this.getStartColumn(node);
        this.assignBodyValue = this.getAssignBlock(node, fullText);
    }

    private getAssignBlock(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        let resultString = "";
        const longestLeft = this.getLongestLeft(node.children, fullText);

        const children: SyntaxNode[] = [];
        for (let i = 0; i < node.childCount; i++) {
            const child = node.child(i);
            if (child) {
                children.push(child);
            }
        }

        for (const child of children) {
            if (child.type === "comment") {
                const commentText = FormatterHelper.getCurrentText(child, fullText);

                // Check if comment contains newlines (block comment on own line)
                if (commentText.includes("\n") || commentText.includes("\r")) {
                    const lines = commentText.split(fullText.eolDelimiter);
                    let foundFirstCommentLine = false;

                    for (const line of lines) {
                        const trimmedLine = line.trim();

                        // Skip empty lines at the beginning
                        if (trimmedLine.length === 0 && !foundFirstCommentLine) {
                            continue;
                        }

                        // Once we find a non-empty line, add this and all subsequent lines
                        if (trimmedLine.length > 0) {
                            if (!foundFirstCommentLine) {
                                // First line - add with newline prefix
                                foundFirstCommentLine = true;
                                resultString += fullText.eolDelimiter + line;
                            } else {
                                // Continuation lines - add with newline
                                resultString += fullText.eolDelimiter + line;
                            }
                        }
                    }

                } else {
                    resultString += commentText;
                }
            } else {
                const assignString = this.getAssignStatementString(child, fullText, longestLeft);

                resultString += assignString;
            }
        }

        const lastStatementPart = children
            .filter(
                (child) => child.type !== "comment" && child.type !== "."
            )
            .pop();

        resultString += this.getFormattedEndDot(
            fullText,
            lastStatementPart?.type === SyntaxNodeType.PreprocessorDirective
        );

        return resultString;
    }

    private getFormattedEndDot(
        fullText: Readonly<FullText>,
        followsPreprocessorDirective: boolean
    ): string {
        if (this.settings.endDotAlignment()) {
            return (
                fullText.eolDelimiter +
                " ".repeat(
                    this.startColumn +
                        (this.settings.newLineAfterAssign()
                            ? this.settings.tabSize()
                            : SyntaxNodeType.AssignKeyword.length + 1)
                ) +
                "."
            );
        } else if (
            this.settings.endDotLocationNew() ||
            // "&ENDIF." would break the directive
            followsPreprocessorDirective
        ) {
            return fullText.eolDelimiter + ".";
        } else {
            return ".";
        }
    }

    private getAssignStatementString(
        node: SyntaxNode,
        fullText: Readonly<FullText>,
        longestLeft: number
    ): string {
        let assignString = "";

        switch (node.type) {
            case SyntaxNodeType.AssignKeyword:
                assignString = FormatterHelper.getCurrentText(
                    node,
                    fullText
                ).trim();
                break;
            case SyntaxNodeType.Assignment:
                assignString = this.getAssignmentString(
                    node,
                    fullText,
                    longestLeft
                );
                break;
            // NO-ERROR keeps its original whitespace, so it is never pulled onto
            // the line of a preceding `//` comment (which would comment it out).
            case SyntaxNodeType.NoError:
                assignString = FormatterHelper.getCurrentText(node, fullText);
                break;
            case SyntaxNodeType.PreprocessorDirective:
                assignString = this.getPreprocessorDirectiveString(
                    node,
                    fullText
                );
                break;
            // Parse failure: passthrough only — never rebuild from it. See AGENTS.md.
            case SyntaxNodeType.Error:
                assignString = FormatterHelper.getCurrentText(node, fullText);
                break;
            default:
                const text = FormatterHelper.getCurrentText(
                    node,
                    fullText
                ).trim();
                assignString = text.length === 0 ? "" : " " + text;
                break;
        }
        return assignString;
    }

    // Puts the directive on its own line, at the assignment column. Its body is
    // a single opaque token, so it is only shifted as a whole, never reformatted.
    private getPreprocessorDirectiveString(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        const [firstLine, ...otherLines] = FormatterHelper.getCurrentText(
            node,
            fullText
        )
            .trim()
            .split(fullText.eolDelimiter);

        const targetColumn = this.getAssignmentColumn();
        // The "&" token starts at the end of the previous line, so only its
        // end position gives the column the directive is written at
        const ampersand = node.child(0);
        const sourceColumn = ampersand
            ? ampersand.endPosition.column - 1
            : targetColumn;
        const shift = targetColumn - sourceColumn;

        // Indenting inside a multi-line string would change its value
        const hasOpenString = [firstLine, ...otherLines].some(
            (line) =>
                (line.split('"').length - 1) % 2 !== 0 ||
                (line.split("'").length - 1) % 2 !== 0
        );

        const shiftedLines = otherLines.map((line) => {
            if (hasOpenString || line.trim() === "") {
                return line;
            }
            if (shift >= 0) {
                return " ".repeat(shift) + line;
            }
            const indentation = line.length - line.trimStart().length;
            return line.slice(Math.min(-shift, indentation));
        });

        return (
            fullText.eolDelimiter +
            " ".repeat(targetColumn) +
            [firstLine, ...shiftedLines].join(fullText.eolDelimiter)
        );
    }

    private getAssignmentColumn(): number {
        return (
            this.startColumn +
            (this.settings.newLineAfterAssign()
                ? this.settings.tabSize()
                : SyntaxNodeType.AssignKeyword.length + 1)
        );
    }

    private getAssignmentString(
        node: SyntaxNode,
        fullText: Readonly<FullText>,
        longestLeft: number
    ): string {
        let newString = "";

        const [leftNode, middleNode, rightNode, whenExpressionNode] =
            node.children;
        if (leftNode && middleNode && rightNode) {
            const leftText = FormatterHelper.getCurrentText(
                leftNode,
                fullText
            ).trim();
            const middleText = FormatterHelper.getCurrentText(
                middleNode,
                fullText
            ).trim();
            const rightText = FormatterHelper.getCurrentText(
                rightNode,
                fullText
            ).trim();

            let paddedLeftText = this.settings.alignRightExpression()
                ? leftText.padEnd(longestLeft)
                : leftText;

            newString = this.settings.newLineAfterAssign()
                ? fullText.eolDelimiter +
                  " ".repeat(this.startColumn + this.settings.tabSize()) +
                  paddedLeftText +
                  " " +
                  middleText +
                  " " +
                  rightText
                : (node.previousSibling?.type === SyntaxNodeType.AssignKeyword // is it first assignment?
                      ? " "
                      : fullText.eolDelimiter +
                        " ".repeat(
                            this.startColumn +
                                SyntaxNodeType.AssignKeyword.length +
                                1
                        )) +
                  paddedLeftText +
                  " " +
                  middleText +
                  " " +
                  rightText;
        }
        if (whenExpressionNode) {
            newString += this.formatWhenExpression(
                whenExpressionNode,
                fullText
            );
        }
        return newString;
    }

    private formatWhenExpression(
        whenExpressionNode: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        let formattedString = "";

        whenExpressionNode.children.forEach((child) => {
            formattedString +=
                " " + FormatterHelper.getCurrentText(child, fullText).trim();
        });

        return formattedString;
    }

    private getLongestLeft(
        assignments: SyntaxNode[],
        fullText: FullText
    ): number {
        let longestLeft = 0;

        assignments.forEach((assignment) => {
            const leftChild = assignment.child(0);

            const leftLength = leftChild
                ? FormatterHelper.getCurrentText(leftChild, fullText).trim()
                      .length
                : 0;

            if (leftLength > longestLeft) {
                longestLeft = leftLength;
            }
        });
        return longestLeft;
    }

    private getStartColumn(node: SyntaxNode): number {
        if (node.type === SyntaxNodeType.AssignStatement) {
            return node.startPosition.column;
        } else {
            return this.findParentAssignStatementStartColumn(node);
        }
    }

    private findParentAssignStatementStartColumn(node: SyntaxNode): number {
        if (node.parent === null) {
            return 0;
        }

        const result =
            node.type === SyntaxNodeType.CaseStatement
                ? node.startPosition.column
                : this.findParentAssignStatementStartColumn(node.parent);

        return result;
    }
}