import { commands, window, workspace, WorkspaceConfiguration } from "vscode";
import { IConfigurationManager } from "./IConfigurationManager";

export class ConfigurationManager implements IConfigurationManager {
    private static instance: ConfigurationManager;
    private reloadConfig = true;
    private configuration: WorkspaceConfiguration | undefined = undefined;
    // Settings from the formatterSettingsOverride comment of the file being
    // formatted. Set by FormattingEngine on every format, so they never leak
    // into the next file.
    private overridingSettings: any | undefined;
    // Settings that apply until cleared, used when no file override is set:
    // the settings preview and the functional tests' default settings.
    private baseOverridingSettings: any | undefined;
    private lastAnnouncedOverride: string | undefined;
    private tabSize: number | undefined;

    private constructor() {
        workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration("AblFormatter")) {
                this.reloadConfig = true;
                window.showInformationMessage(
                    "ABL Formatter settings were changed!"
                );
            }
        });
    }

    public static getInstance(): ConfigurationManager {
        if (!ConfigurationManager.instance) {
            ConfigurationManager.instance = new ConfigurationManager();
        }
        return ConfigurationManager.instance;
    }

    public get(name: string) {
        if (this.reloadConfig) {
            this.reloadConfig = false;
            this.configuration = workspace.getConfiguration("AblFormatter");
        }
        return this.getConfig(name);
    }

    public setTabSize(tabSize: number): void {
        this.tabSize = tabSize;
    }

    public getTabSize(): number {
        return this.tabSize || 4; // Default to 4 if not set
    }

    /**
     * Sets the current file's override settings; undefined clears them.
     * While set, they replace the base override settings entirely.
     */
    public setOverridingSettings(settings: any): void {
        this.overridingSettings = settings;

        // Announce once per distinct override, not on every setting read.
        const announced =
            settings === undefined ? undefined : JSON.stringify(settings);
        if (announced !== undefined && announced !== this.lastAnnouncedOverride) {
            window.showInformationMessage("Found overriding settings!");
        }
        this.lastAnnouncedOverride = announced;
    }

    /** Sets settings that apply while no file override is set; undefined clears them. */
    public setBaseOverridingSettings(settings: any): void {
        this.baseOverridingSettings = settings;
    }

    private activeOverridingSettings(): any | undefined {
        return this.overridingSettings ?? this.baseOverridingSettings;
    }

    /**
     * Collect all relevant settings for formatting, including overrides and editor options.
     * Returns a plain object with all settings needed by the worker.
     */
    public getAll(): Record<string, any> {
        if (this.reloadConfig) {
            this.reloadConfig = false;
            this.configuration = workspace.getConfiguration("AblFormatter");
        }
        const allSettings: Record<string, any> = {};
        // Collect all AblFormatter settings
        if (this.configuration) {
            for (const key of Object.keys(this.configuration)) {
                allSettings[key] = this.configuration.get(key);
            }
        }
        // Add tabSize if set
        if (this.tabSize !== undefined) {
            allSettings["tabSize"] = this.tabSize;
        }
        // Apply overrides if present
        const overrides = this.activeOverridingSettings();
        if (overrides) {
            for (const [key, value] of Object.entries(overrides)) {
                allSettings[key] = value;
            }
        }
        return allSettings;
    }

    private getConfig(name: string): any {
        const config = this.configuration?.get(name);

        const overrides = this.activeOverridingSettings();
        if (overrides !== undefined) {
            const overridingConfig = overrides["AblFormatter." + name];

            if (overridingConfig !== undefined) {
                return overridingConfig;
            }
        }
        return config;
    }
}
