import { ASettings } from "../ASettings";

export class FunctionParameterSettings extends ASettings {
    // function parameter settings
    public functionParameterFormatting() {
        return !!this.configurationManager.get("functionParameterFormatting");
    }

    public alignTypes() {
        return (
            this.configurationManager.get(
                "functionParameterFormattingAlignParameterTypes"
            ) === "Yes"
        );
    }
}
