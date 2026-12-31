/**
 * The whole lines covered by a selection. A selection ending at the start of a
 * line (e.g. after selecting lines by their numbers) does not include that line.
 */
export function getSelectedLineRange(
    start: { line: number },
    end: { line: number; character: number }
): { firstLine: number; lastLine: number } {
    const lastLine =
        end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
    return { firstLine: start.line, lastLine };
}

/**
 * Wraps whole lines in the exclusion annotations, indented like the least
 * indented line. VS Code converts "\n" to the document's line ending on edit.
 */
export function wrapInExclusion(lines: string[]): string {
    const indentations = lines
        .filter((line) => line.trim() !== "")
        .map((line) => /^[ \t]*/.exec(line)![0]);
    const indentation = indentations.sort((a, b) => a.length - b.length)[0] ?? "";

    return [
        indentation + "@AblFormatterExcludeStart.",
        ...lines,
        indentation + "@AblFormatterExcludeEnd.",
    ].join("\n");
}
