import { IDebugManager } from "../providers/IDebugManager";
import { SyntaxNode, Tree } from "web-tree-sitter";
import { SyntaxNodeType } from "../model/SyntaxNodeType";

/**
 * CLI stub for DebugManager - minimal implementation without VS Code dependencies
 */
export class CliDebugManager implements IDebugManager {
    private verbose: boolean;
    private parseErrorCount = 0;

    constructor(verbose = false) {
        this.verbose = verbose;
    }

    public parserReady(): void {
        if (this.verbose) {
            console.error("Parser ready");
        }
    }

    public handleErrors(tree: Tree): void {
        this.parseErrorCount = countParseErrors(tree.rootNode);
    }

    public handleErrorRanges(ranges: any[]): void {
        // No-op for CLI
    }

    public fileFormattedSuccessfully(numOfCodeEdits: number): void {
        if (this.verbose) {
            console.error(`Formatted successfully with ${numOfCodeEdits} edits`);
        }
    }

    public getParseErrorCount(): number {
        return this.parseErrorCount;
    }

    public hasParseErrors(): boolean {
        return this.parseErrorCount > 0;
    }

    public isInDebugMode(): boolean {
        return false;
    }

    public disableExtension(): void {
        console.error("Extension disabled");
    }
}

/**
 * Counts real parse failures. A node typed ERROR whose text is the ABL
 * `ERROR` keyword (`RETURN ERROR.`) is valid code, as in AblParserHelper.
 */
export function countParseErrors(node: SyntaxNode, isRoot = true): number {
    let errorCount =
        !isRoot &&
        node.type === SyntaxNodeType.Error &&
        node.text.trim() !== "ERROR"
            ? 1
            : 0;

    for (const child of node.children) {
        errorCount += countParseErrors(child, false);
    }

    return errorCount;
}
