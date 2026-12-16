import { SyntaxNode } from "web-tree-sitter";
import { IFormatter } from "../../formatterFramework/IFormatter";
import { SyntaxNodeType } from "../../model/SyntaxNodeType";
import { CodeEdit } from "../../model/CodeEdit";
import { FullText } from "../../model/FullText";
import { FormatterHelper } from "../../formatterFramework/FormatterHelper";
import { AFormatter } from "../AFormatter";
import { RegisterFormatter } from "../../formatterFramework/formatterDecorator";
import { IConfigurationManager } from "../../utils/IConfigurationManager";
import { ArgumentsSettings } from "./ArgumentsSettings";

/**
 * Normalises the spacing around the commas that separate call arguments:
 * `f(a ,b)` → `f(a, b)`. Only same-line gaps change; argument lists split
 * across lines (including leading-comma style) keep their layout. Nested calls
 * are formatted when the walker visits their own `arguments` node.
 */
@RegisterFormatter
export class ArgumentsFormatter extends AFormatter implements IFormatter {
    public static readonly formatterLabel = "argumentsFormatting";
    private readonly settings: ArgumentsSettings;

    public constructor(configurationManager: IConfigurationManager) {
        super(configurationManager);
        this.settings = new ArgumentsSettings(configurationManager);
    }

    match(node: Readonly<SyntaxNode>): boolean {
        return node.type === SyntaxNodeType.Arguments;
    }

    compare(node1: Readonly<SyntaxNode>, node2: Readonly<SyntaxNode>): boolean {
        return super.compare(node1, node2);
    }

    parse(
        node: Readonly<SyntaxNode>,
        fullText: Readonly<FullText>
    ): CodeEdit | CodeEdit[] | undefined {
        const oldText = FormatterHelper.getCurrentText(node, fullText);
        const separator = this.settings.addSpaceAfterComma() ? " " : "";
        const commas = node.children.filter(
            (child) => child.type === SyntaxNodeType.CommaKeyword
        );

        let text = oldText;
        // Right to left, so earlier offsets stay valid while editing.
        for (const comma of commas.reverse()) {
            // Comma nodes can carry leading whitespace; the comma is the last char.
            const commaAt = comma.endIndex - 1 - node.startIndex;
            if (text[commaAt] !== ",") {
                return undefined;
            }

            let after = commaAt + 1;
            while (after < text.length && /[ \t]/.test(text[after])) {
                after++;
            }
            if (after < text.length && !/[\r\n)]/.test(text[after])) {
                text = text.slice(0, commaAt + 1) + separator + text.slice(after);
            }

            let before = commaAt;
            while (before > 0 && /[ \t]/.test(text[before - 1])) {
                before--;
            }
            if (before > 0 && before < commaAt && !/[\r\n(]/.test(text[before - 1])) {
                text = text.slice(0, before) + text.slice(commaAt);
            }
        }

        return this.getCodeEdit(node, oldText, text, fullText);
    }
}
