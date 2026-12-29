import { ASettings } from "../ASettings";

export class StatementSettings extends ASettings {
    // statement settings
    public statementFormatting() {
        return !!this.configurationManager.get("statementFormatting");
    }
}
