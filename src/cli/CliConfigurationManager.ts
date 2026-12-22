import { IConfigurationManager } from "../utils/IConfigurationManager";
import * as fs from "fs";
import * as path from "path";

export const CONFIG_FILE_NAME = ".ablformatter.json";

/**
 * CLI Configuration Manager - reads settings from .ablformatter.json or command-line overrides
 */
export class CliConfigurationManager implements IConfigurationManager {
    private settings: Record<string, any> = {};
    private tabSize: number = 4;

    constructor(configFilePath?: string, overrides?: Record<string, any>) {
        // Set defaults for all formatters
        this.initializeDefaults();

        if (configFilePath) {
            this.merge(CliConfigurationManager.readConfigFile(configFilePath));
        }

        if (overrides) {
            this.merge(overrides);
        }

        const tabSize = this.settings["AblFormatter.tabSize"];
        if (tabSize !== undefined) {
            this.tabSize = CliConfigurationManager.parseTabSize(tabSize);
        }
    }

    /**
     * Settings may be written with or without the "AblFormatter." prefix.
     * Store one canonical key so a later source (e.g. a
     * formatterSettingsOverride comment) always overrides an earlier one,
     * whichever spelling each used.
     */
    private static normalizeKey(key: string): string {
        return key.includes(".") ? key : `AblFormatter.${key}`;
    }

    private merge(settings: Record<string, any>): void {
        for (const [key, value] of Object.entries(settings)) {
            this.settings[CliConfigurationManager.normalizeKey(key)] = value;
        }
    }

    /**
     * A missing or invalid config must fail the run: falling back to defaults
     * would make `--check` pass or fail against settings nobody asked for.
     */
    public static readConfigFile(configFilePath: string): Record<string, any> {
        if (!fs.existsSync(configFilePath)) {
            throw new Error(`Config file not found: ${configFilePath}`);
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(fs.readFileSync(configFilePath, "utf-8"));
        } catch (error) {
            throw new Error(
                `Could not parse config file ${configFilePath}: ${error instanceof Error ? error.message : error}`
            );
        }
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error(`Config file must contain a JSON object: ${configFilePath}`);
        }
        return parsed as Record<string, any>;
    }

    public static parseTabSize(value: unknown): number {
        const tabSize = typeof value === "string" ? Number(value) : value;
        if (typeof tabSize !== "number" || !Number.isInteger(tabSize) || tabSize < 1 || tabSize > 16) {
            throw new Error(`Invalid tabSize: ${String(value)} (expected an integer from 1 to 16)`);
        }
        return tabSize;
    }

    /** Nearest .ablformatter.json in startDir or any parent directory. */
    public static findConfigFile(startDir: string): string | undefined {
        let dir = path.resolve(startDir);
        while (true) {
            const candidate = path.join(dir, CONFIG_FILE_NAME);
            if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
                return candidate;
            }
            const parent = path.dirname(dir);
            if (parent === dir) {
                return undefined;
            }
            dir = parent;
        }
    }

    private initializeDefaults(): void {
        this.settings = {
            "AblFormatter.assignFormatting": true,
            "AblFormatter.assignFormattingAssignLocation": "New",
            "AblFormatter.assignFormattingAlignRightExpression": "Yes",
            "AblFormatter.assignFormattingEndDotLocation": "New aligned",
            "AblFormatter.findFormatting": true,
            "AblFormatter.findFormattingWhereLocation": "Same",
            "AblFormatter.forFormatting": true,
            "AblFormatter.forFormattingWhereLocation": "Same",
            "AblFormatter.caseFormatting": true,
            "AblFormatter.caseFormattingThenLocation": "Same",
            "AblFormatter.caseFormattingDoLocation": "Same",
            "AblFormatter.caseFormattingStatementLocation": "New",
            "AblFormatter.blockFormatting": true,
            "AblFormatter.ifFormatting": true,
            "AblFormatter.ifFormattingThenLocation": "Same",
            "AblFormatter.ifFormattingDoLocation": "Same",
            "AblFormatter.ifFormattingStatementLocation": "Same",
            "AblFormatter.temptableFormatting": true,
            "AblFormatter.temptableFormattingEndDotLocation": "Same",
            "AblFormatter.usingFormatting": true,
            "AblFormatter.usingFormattingFromPropath": "DoNothing",
            "AblFormatter.bodyFormatting": true,
            "AblFormatter.propertyFormatting": true,
            "AblFormatter.ifFunctionFormatting": true,
            "AblFormatter.ifFunctionFormattingAddParentheses": "No",
            "AblFormatter.ifFunctionFormattingElseLocation": "Same",
            "AblFormatter.enumFormatting": true,
            "AblFormatter.enumFormattingEndDotLocation": "Same",
            "AblFormatter.variableDefinitionFormatting": true,
            "AblFormatter.procedureParameterFormatting": true,
            "AblFormatter.functionParameterFormatting": true,
            "AblFormatter.functionParameterFormattingAlignParameterTypes": "Yes",
            "AblFormatter.arrayAccessFormatting": true,
            "AblFormatter.arrayAccessFormattingAddSpaceAfterComma": "Yes",
            "AblFormatter.expressionFormatting": true,
            "AblFormatter.expressionFormattingLogicalLocation": "New",
            "AblFormatter.statementFormatting": true,
            "AblFormatter.variableAssignmentFormatting": true,
            "AblFormatter.showTreeInfoOnHover": false,
            "AblFormatter.showPromotionalNotifications": false,
            "Telemetry.ablFormatterTelemetry": false,
        };
    }

    public get(name: string): any {
        return this.settings[CliConfigurationManager.normalizeKey(name)];
    }

    public setTabSize(tabSize: number): void {
        this.tabSize = tabSize;
    }

    public getTabSize(): number {
        return this.tabSize;
    }

    public setOverridingSettings(settings: any): void {
        // FormattingEngine passes undefined for a file without a
        // formatterSettingsOverride comment. Each file gets its own manager,
        // so there is nothing to clear.
        if (settings) {
            this.merge(settings);
        }
    }

    public getAll(): Record<string, any> {
        return { ...this.settings, tabSize: this.tabSize };
    }
}
