import { IConfigurationManager } from "../utils/IConfigurationManager";
import * as fs from "fs";
import * as path from "path";

/**
 * CLI Configuration Manager - reads settings from .ablformatter.json or command-line overrides
 */
export class CliConfigurationManager implements IConfigurationManager {
    private settings: Record<string, any> = {};
    private tabSize: number = 4;

    constructor(configFilePath?: string, overrides?: Record<string, any>) {
        // Set defaults for all formatters
        this.initializeDefaults();

        // Load from config file if provided
        if (configFilePath) {
            if (!fs.existsSync(configFilePath)) {
                // A mistyped --config path must not fail silently: without this,
                // the CLI falls back to defaults with no indication the
                // requested settings were never applied.
                console.warn(
                    `Warning: Config file not found: ${configFilePath}. Using default settings.`
                );
            } else {
                try {
                    const configContent = fs.readFileSync(configFilePath, "utf-8");
                    const fileSettings = JSON.parse(configContent);
                    this.merge(fileSettings);
                } catch (error) {
                    console.warn(`Warning: Could not parse config file: ${error}`);
                }
            }
        }

        // Apply command-line overrides
        if (overrides) {
            this.merge(overrides);
        }
    }

    /**
     * Config files may use bare keys ("arrayAccessFormatting") while file-level
     * overrides use prefixed ones ("AblFormatter.arrayAccessFormatting").
     * Store one canonical (prefixed) form so the later source always wins;
     * otherwise a bare key from --config shadowed every in-file override.
     */
    private merge(settings: Record<string, any>): void {
        for (const [key, value] of Object.entries(settings)) {
            const canonical = key.includes(".") ? key : `AblFormatter.${key}`;
            this.settings[canonical] = value;
        }
    }

    private initializeDefaults(): void {
        this.settings = {
            "AblFormatter.expandCompactCode": true,
            "AblFormatter.assignFormatting": true,
            "AblFormatter.assignFormattingAssignLocation": "New",
            "AblFormatter.assignFormattingAlignRightExpression": "Yes",
            "AblFormatter.assignFormattingEndDotLocation": "New aligned",
            "AblFormatter.findFormatting": true,
            "AblFormatter.forFormatting": true,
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
            "AblFormatter.argumentsFormatting": true,
            "AblFormatter.argumentsFormattingAddSpaceAfterComma": "Yes",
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
        const prefixedName = name.startsWith("AblFormatter.")
            ? name
            : `AblFormatter.${name}`;

        if (this.settings[name] !== undefined) {
            return this.settings[name];
        }

        return this.settings[prefixedName];
    }

    public setTabSize(tabSize: number): void {
        this.tabSize = tabSize;
    }

    public getTabSize(): number {
        return this.tabSize;
    }

    public setOverridingSettings(settings: any): void {
        this.merge(settings);
    }

    public getAll(): Record<string, any> {
        return { ...this.settings, tabSize: this.tabSize };
    }
}
