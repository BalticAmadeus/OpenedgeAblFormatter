import { SyntaxNode } from "web-tree-sitter";
import { RegisterFormatter } from "../../formatterFramework/formatterDecorator";
import { IFormatter } from "../../formatterFramework/IFormatter";
import { CodeEdit } from "../../model/CodeEdit";
import { FullText } from "../../model/FullText";
import { AFormatter } from "../AFormatter";
import {
    dataStructureKeywords,
    definitionKeywords,
    parameterTypes,
    parentheses,
    SyntaxNodeType,
} from "../../model/SyntaxNodeType";
import {
    FunctionParameterSettings,
    ParenthesesLocation,
} from "./FunctionParameterSettings";
import { IConfigurationManager } from "../../utils/IConfigurationManager";
import { FormatterHelper } from "../../formatterFramework/FormatterHelper";

@RegisterFormatter
export class FunctionParameterFormatter
    extends AFormatter
    implements IFormatter
{
    public static readonly formatterLabel = "functionParameterFormatting";
    private static readonly layoutStatements = new Set<string>([
        SyntaxNodeType.FunctionStatement,
        SyntaxNodeType.MethodStatement,
        SyntaxNodeType.ConstructorStatement,
    ]);
    private readonly settings: FunctionParameterSettings;
    private alignType = 0;
    private alignParameterType = 0;
    private alignParameterMode = 0;
    private alignParameters = 0;
    private typeTuningInCurrentParameter = false;
    private parameterModeInCurrentParameter = false;
    private parenthesesLocation: ParenthesesLocation = "Same";
    private statementIndentation = 0;
    private parameterListIndentation = 0;

    public constructor(configurationManager: IConfigurationManager) {
        super(configurationManager);
        this.settings = new FunctionParameterSettings(configurationManager);
    }

    // The parameters node is formatted itself. Its statement is matched too,
    // because the whitespace in front of the opening parenthesis can lie
    // outside the parameters node (see getParenthesisGapEdit).
    match(node: Readonly<SyntaxNode>): boolean {
        return (
            node.type === SyntaxNodeType.Parameters ||
            FunctionParameterFormatter.layoutStatements.has(node.type)
        );
    }

    compare(node1: Readonly<SyntaxNode>, node2: Readonly<SyntaxNode>): boolean {
        return super.compare(node1, node2);
    }

    parse(
        node: Readonly<SyntaxNode>,
        fullText: Readonly<FullText>
    ): CodeEdit | CodeEdit[] | undefined {
        if (node.type !== SyntaxNodeType.Parameters) {
            return this.getParenthesisGapEdit(node, fullText);
        }

        const oldText = FormatterHelper.getCurrentText(node, fullText);
        const numberOfFunctionParameters = node.children.filter(
            (child) => child.type === SyntaxNodeType.FunctionParameter
        ).length;

        if (numberOfFunctionParameters === 0) {
            return undefined;
        }

        if (
            node.parent !== null &&
            node.parent.type === SyntaxNodeType.FunctionStatement &&
            numberOfFunctionParameters === 1
        ) {
            // In this case, if we try to format something, the code gets messed up. I'm not sure why, so for now we just don't format.
            return undefined;
            return this.getCodeEdit(node, oldText, oldText, fullText);
        }

        this.collectStructure(node, fullText);
        this.parenthesesLocation = this.getParenthesesLocation(node.parent);
        if (this.parenthesesLocation !== "Same") {
            this.collectLayoutColumns(node, fullText);
        }
        const newText = this.collectString(node, fullText);
        this.resetAlignmentValues();
        return this.getCodeEdit(node, oldText, newText, fullText);
    }

    // Only functions, methods and constructors get the "New" and "Separate"
    // layouts. Property getters/setters and event signatures keep "Same".
    private getParenthesesLocation(
        statement: SyntaxNode | null
    ): ParenthesesLocation {
        if (
            statement === null ||
            !FunctionParameterFormatter.layoutStatements.has(statement.type)
        ) {
            return "Same";
        }
        return this.settings.parenthesesLocation();
    }

    // For "New" and "Separate" the parameter list is indented one level
    // deeper than the statement it belongs to, instead of following the
    // column of the opening parenthesis.
    private collectLayoutColumns(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): void {
        this.statementIndentation =
            node.parent === null
                ? 0
                : FormatterHelper.getActualStatementIndentation(
                      node.parent,
                      fullText
                  );
        this.parameterListIndentation =
            this.statementIndentation + this.settings.tabSize();
        this.alignParameters =
            this.parenthesesLocation === "New"
                ? this.parameterListIndentation + 1
                : this.parameterListIndentation;
    }

    private getParenthesisString(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        const text = FormatterHelper.getCurrentText(node, fullText).trim();
        const isLeft = node.type === SyntaxNodeType.LeftParenthesis;
        const newLine = (indentation: number) =>
            fullText.eolDelimiter + " ".repeat(Math.max(0, indentation));

        switch (this.parenthesesLocation) {
            case "New":
                return isLeft
                    ? newLine(this.parameterListIndentation) + text
                    : text;
            case "Separate":
                return isLeft
                    ? text + newLine(this.parameterListIndentation)
                    : newLine(this.statementIndentation) + text;
            default:
                return text;
        }
    }

    // The whitespace between the name and the opening parenthesis can lie
    // outside the parameters node. "New" removes it, because the list now
    // starts on its own line, and "Separate" turns a line break there into a
    // single space, so the opening parenthesis follows the name.
    //
    // This runs when the statement is visited, after its parameters node has
    // been formatted. The edit must lie inside the visited node: the engine
    // walks the tree with a cursor created before any edit, and an edit in
    // front of the node the cursor is on leaves every later position
    // shifted. Later formatters then read the wrong text, and tree-sitter's
    // previousSibling can loop forever.
    private getParenthesisGapEdit(
        statement: SyntaxNode,
        fullText: Readonly<FullText>
    ): CodeEdit | undefined {
        const location = this.settings.parenthesesLocation();
        const parameters = statement.children.find(
            (child) => child.type === SyntaxNodeType.Parameters
        );
        const previous = parameters?.previousSibling;
        if (
            location === "Same" ||
            parameters === undefined ||
            previous === null ||
            previous === undefined
        ) {
            return undefined;
        }

        const gap = fullText.text.slice(previous.endIndex, parameters.startIndex);
        if (gap.trim().length !== 0) {
            return undefined;
        }

        const parametersText = FormatterHelper.getCurrentText(
            parameters,
            fullText
        );
        const startsWithLineBreak = /^[ \t]*\r?\n/.test(parametersText);
        const lineBreakAfterParenthesis = /^\s*\([ \t]*\r?\n/.test(
            parametersText
        );

        let replacement = gap;
        if (location === "New" && startsWithLineBreak) {
            replacement = "";
        } else if (
            location === "Separate" &&
            lineBreakAfterParenthesis &&
            /[\r\n]/.test(gap)
        ) {
            replacement = " ";
        }
        if (replacement === gap) {
            return undefined;
        }

        return {
            text: replacement,
            edit: {
                startIndex: previous.endIndex,
                oldEndIndex: parameters.startIndex,
                startPosition: previous.endPosition,
                oldEndPosition: parameters.startPosition,
                newEndIndex: previous.endIndex + replacement.length,
                newEndPosition: {
                    row: previous.endPosition.row,
                    column: previous.endPosition.column + replacement.length,
                },
            },
        };
    }

    private collectString(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        let resultString = "";
        node.children.forEach((child) => {
            resultString = resultString.concat(this.getString(child, fullText));
        });
        return resultString;
    }

    private collectStructure(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): void {
        node.children.forEach((child) => {
            this.getStructure(child, fullText);
        });
    }

    private getStructure(node: SyntaxNode, fullText: Readonly<FullText>): void {
        switch (node.type) {
            case SyntaxNodeType.LeftParenthesis:
                this.alignParameters = node.startPosition.column + 1;
                break;
            case SyntaxNodeType.FunctionParameter:
                node.children.forEach((child) => {
                    this.getParameterStructure(child, fullText);
                });
                break;
        }
    }

    private getParameterStructure(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): void {
        switch (node.type) {
            case SyntaxNodeType.ArgumentMode:
                this.alignParameterMode = Math.max(
                    this.alignParameterMode,
                    FormatterHelper.getCurrentText(node, fullText).trim().length
                );
                break;
            case SyntaxNodeType.Identifier:
                this.alignType = Math.max(
                    this.alignType,
                    FormatterHelper.getCurrentText(node, fullText).trim().length
                );
                break;
            case parameterTypes.hasFancy(node.type, ""):
                this.alignParameterType = Math.max(
                    this.alignParameterType,
                    FormatterHelper.getCurrentText(node, fullText).trim().length
                );
                break;
        }
    }
    private getString(node: SyntaxNode, fullText: Readonly<FullText>): string {
        let newString = "";
        switch (node.type) {
            case parentheses.hasFancy(node.type, ""):
                newString = this.getParenthesisString(node, fullText);
                break;
            case SyntaxNodeType.FunctionParameter:
                newString = this.collectParameterString(node, fullText);
                break;
            case SyntaxNodeType.CommaKeyword:
                newString =
                    FormatterHelper.getCurrentText(node, fullText).trim() +
                    fullText.eolDelimiter +
                    " ".repeat(Math.max(0, this.alignParameters));
                break;
            // Parse failure: passthrough only — never rebuild from it. See AGENTS.md.
            case SyntaxNodeType.Error:
                newString = FormatterHelper.getCurrentText(node, fullText);
                break;
            default: {
                const text = FormatterHelper.getCurrentText(
                    node,
                    fullText
                ).trim();
                newString = text.length === 0 ? "" : " " + text;
                break;
            }
        }
        return newString;
    }

    private collectParameterString(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        this.typeTuningInCurrentParameter = node.children.some(
            (child) => child.type === SyntaxNodeType.TypeTuning
        );
        this.parameterModeInCurrentParameter = node.children.some(
            (child) => child.type === SyntaxNodeType.ArgumentMode
        );

        let resultString = "";
        node.children.forEach((child) => {
            resultString = resultString.concat(
                this.getParameterString(child, fullText)
            );
        });
        return resultString;
    }

    private getParameterString(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        let newString = "";
        switch (node.type) {
            case dataStructureKeywords.hasFancy(node.type, ""):
                newString = FormatterHelper.getCurrentText(
                    node,
                    fullText
                ).trim();
                if (this.parameterModeInCurrentParameter) {
                    newString = " " + newString;
                }
                break;
            case SyntaxNodeType.ArgumentMode:
                const text = FormatterHelper.getCurrentText(
                    node,
                    fullText
                ).trim();
                newString = text;

                // Add a space because the structure is, for example, "INPUT identifier AS TypeTuning", so we need a space before the identifier.
                if (this.typeTuningInCurrentParameter) {
                    newString = newString.concat(
                        " ".repeat(
                            Math.max(
                                0,
                                this.settings.alignTypes()
                                    ? this.alignParameterMode - text.length + 1
                                    : 1
                            )
                        )
                    );
                }
                break;
            case SyntaxNodeType.Identifier: {
                const text = FormatterHelper.getCurrentText(
                    node,
                    fullText
                ).trim();
                // If there's no type-tuning, identifier is not at start; just prefix a space.
                if (!this.typeTuningInCurrentParameter) {
                    newString = ` ${text}`;
                    break;
                }

                newString = this.settings.alignTypes()
                    ? text.padEnd(this.alignType, " ")
                    : text;

                const needsModePadding =
                    this.settings.alignTypes() &&
                    this.alignParameterMode > 0 &&
                    node.previousSibling?.type !== SyntaxNodeType.ArgumentMode;

                if (needsModePadding) {
                    newString =
                        " ".repeat(Math.max(0, this.alignParameterMode + 1)) +
                        newString;
                }

                break;
            }
            case SyntaxNodeType.TypeTuning:
                newString = this.collectTypeTuningString(node, fullText);
                break;
            case parameterTypes.hasFancy(node.type, ""): {
                const text = FormatterHelper.getCurrentText(
                    node,
                    fullText
                ).trim();
                newString =
                    " " +
                    text +
                    " ".repeat(
                        Math.max(0, this.alignParameterType - text.length)
                    );
                break;
            }
            // Parse failure: passthrough only — never rebuild from it. See AGENTS.md.
            case SyntaxNodeType.Error:
                newString = FormatterHelper.getCurrentText(node, fullText);
                break;
            default: {
                const text = FormatterHelper.getCurrentText(
                    node,
                    fullText
                ).trim();
                newString = text.length === 0 ? "" : " " + text;
                break;
            }
        }
        return newString;
    }

    private collectTypeTuningString(
        node: SyntaxNode,
        fullText: Readonly<FullText>
    ): string {
        let resultString = "";
        node.children.forEach((child) => {
            resultString = resultString.concat(
                this.getTypeTuningString(child, fullText)
            );
        });
        return resultString;
    }

    private getTypeTuningString(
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

    private resetAlignmentValues(): void {
        this.alignType = 0;
        this.alignParameterType = 0;
        this.alignParameterMode = 0;
        this.alignParameters = 0;
        this.statementIndentation = 0;
        this.parameterListIndentation = 0;
    }
}
