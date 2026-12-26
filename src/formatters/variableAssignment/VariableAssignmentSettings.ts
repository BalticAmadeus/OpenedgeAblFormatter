import { ASettings } from "../ASettings";

export class VariableAssignmentSettings extends ASettings {
    // variable definition settings
    public variableDefinitionFormatting() {
        return !!this.configurationManager.get("statementFormatting");
    }
}
