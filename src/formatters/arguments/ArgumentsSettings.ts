import { ASettings } from "../ASettings";

export class ArgumentsSettings extends ASettings {
    public argumentsFormatting() {
        return !!this.configurationManager.get("argumentsFormatting");
    }

    public addSpaceAfterComma() {
        return (
            this.configurationManager.get(
                "argumentsFormattingAddSpaceAfterComma"
            ) === "Yes"
        );
    }
}
