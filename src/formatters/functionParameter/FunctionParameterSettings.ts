import { ASettings } from "../ASettings";

export class FunctionParameterSettings extends ASettings {
    // procedure parameter settings
    public procedureParameterFormatting() {
        return !!this.configurationManager.get("functionParameterFormatting");
    }

    public alignTypes() {
        return (
            this.configurationManager.get(
                "functionParameterFormattingAlignParameterTypes"
            ) === "Yes"
        );
    }

    public parenthesesLocation(): ParenthesesLocation {
        const value = this.configurationManager.get(
            "functionParameterFormattingParenthesesLocation"
        );
        return value === "New" || value === "Separate" ? value : "Same";
    }
}

/**
 * Same:     method public void m(a as integer,
 *                                b as integer):
 * New:      method public void m
 *               (a as integer,
 *                b as integer):
 * Separate: method public void m(
 *               a as integer,
 *               b as integer
 *           ):
 */
export type ParenthesesLocation = "Same" | "New" | "Separate";
