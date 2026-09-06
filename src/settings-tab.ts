import { App, debounce, PluginSettingTab, Setting } from "obsidian";

import {
  DEFAULT_ENVIRONMENT_SETTINGS,
  ENVIRONMENT_SETTING_DEFINITIONS,
  normalizeEnvironmentSetting
} from "./environment";
import type VeiledChicagoControlPlane from "./main";
import { CONTEXT_PROFILES } from "./operating";
import { DEFAULT_SETTINGS, isContextProfileId } from "./settings";
import { normalizeStartupSurface } from "./ui-contract";
import { isSafeMapUrl } from "./web-viewer";

function setFieldValidation(
  input: HTMLInputElement,
  error: HTMLElement,
  valid: boolean,
  message: string
): void {
  input.setAttr("aria-invalid", String(!valid));
  input.toggleClass("is-invalid", !valid);
  error.hidden = valid;
  error.setText(valid ? "" : message);
}

export class ControlPlaneSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: VeiledChicagoControlPlane) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("vc-control-settings");
    containerEl.createEl("h2", { text: "Veiled Chicago Control Plane" });
    containerEl.createEl("p", {
      text: "The plugin never executes commands supplied by notes. Markdown control blocks can reference only compiled action IDs."
    });

    new Setting(containerEl)
      .setName("Automatic workflow profiles")
      .setDesc("Apply existing vcg-dashboard/session/dossier/data/map/handout classes by path and frontmatter without rewriting notes.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoProfiles).onChange(async (value) => {
          this.plugin.settings.autoProfiles = value;
          await this.plugin.saveSettings();
          this.plugin.applyProfilesToAllLeaves();
        })
      );

    new Setting(containerEl)
      .setName("Startup surface")
      .setDesc("Open or reuse one Control Plane tab when Obsidian's layout is ready, or leave the saved layout unchanged.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("control-plane", "Control Plane")
          .addOption("none", "Saved layout only")
          .setValue(this.plugin.settings.startupSurface)
          .onChange(async (value) => {
            this.plugin.settings.startupSurface = normalizeStartupSurface(value);
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Active AI context profile")
      .setDesc("Retrieval policy contract only. Every profile remains read-only toward canonical owners.")
      .addDropdown((dropdown) => {
        for (const profile of CONTEXT_PROFILES) dropdown.addOption(profile.id, profile.title);
        dropdown.setValue(this.plugin.settings.activeContextProfile).onChange(async (value) => {
          if (!isContextProfileId(value)) return;
          await this.plugin.setActiveContextProfile(value);
        });
      });

    const activeSession = this.plugin.activeSession();
    const hasStoredSession = Boolean(
      this.plugin.settings.activeSessionRoom || this.plugin.settings.activeSessionName
    );
    new Setting(containerEl)
      .setName("Explicit active session room")
      .setDesc(
        activeSession
          ? `${activeSession.displayName}: ${activeSession.roomPath}`
          : hasStoredSession
            ? "Stored selection is unavailable or no longer an existing direct-child session folder. Select another room or clear it."
            : "Not selected. The plugin will not infer a room from filenames or next_session."
      )
      .addButton((button) =>
        button.setButtonText("Select").onClick(() => void this.plugin.executeAction("set-active-session-room", "command"))
      )
      .addButton((button) =>
        button
          .setButtonText("Clear")
          .setDisabled(!hasStoredSession)
          .onClick(async () => {
            this.plugin.settings.activeSessionRoom = null;
            this.plugin.settings.activeSessionName = null;
            await this.plugin.saveSettings();
            this.display();
            await this.plugin.refreshViews();
          })
      );

    new Setting(containerEl)
      .setName("Open notes in new tabs")
      .setDesc("Keep the control plane visible while opening campaign surfaces.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openNotesInNewTab).onChange(async (value) => {
          this.plugin.settings.openNotesInNewTab = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Enable local automation")
      .setDesc("Allow the desktop app to call the audited Python wrapper with exact action IDs. Navigation remains available when disabled.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.automationEnabled).onChange(async (value) => {
          this.plugin.settings.automationEnabled = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("Confirm process actions")
      .setDesc("Require an in-app confirmation before starting or stopping the local map server.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.confirmScriptActions).onChange(async (value) => {
          this.plugin.settings.confirmScriptActions = value;
          await this.plugin.saveSettings();
        })
      );

    const mapSetting = new Setting(containerEl)
      .setName("Local map URL")
      .setDesc("Loopback HTTP URL opened only in Obsidian's core Web Viewer.");
    const mapErrorId = `vc-control-map-url-error-${crypto.randomUUID()}`;
    const mapError = mapSetting.descEl.createDiv({
      cls: "vc-control-setting-error",
      attr: { id: mapErrorId, role: "status", "aria-live": "polite" }
    });
    mapSetting.addText((text) => {
      text.inputEl.setAttr("aria-describedby", mapErrorId);
      const validate = (value: string): boolean => {
        const trimmed = value.trim();
        const valid = Boolean(trimmed && isSafeMapUrl(trimmed));
        setFieldValidation(
          text.inputEl,
          mapError,
          valid,
          "Enter an http://127.0.0.1, http://localhost, or http://[::1] URL without credentials."
        );
        return valid;
      };
      text.setPlaceholder(DEFAULT_SETTINGS.mapUrl).setValue(this.plugin.settings.mapUrl).onChange(async (value) => {
        const trimmed = value.trim();
        if (validate(value)) {
          this.plugin.settings.mapUrl = trimmed;
          await this.plugin.saveSettings();
        }
      });
      validate(this.plugin.settings.mapUrl);
    });

    const timeoutSetting = new Setting(containerEl)
      .setName("Automation timeout")
      .setDesc("Seconds before a foreground audit is terminated. Range: 5–300.");
    const timeoutErrorId = `vc-control-timeout-error-${crypto.randomUUID()}`;
    const timeoutError = timeoutSetting.descEl.createDiv({
      cls: "vc-control-setting-error",
      attr: { id: timeoutErrorId, role: "status", "aria-live": "polite" }
    });
    timeoutSetting.addText((text) => {
      text.inputEl.setAttr("aria-describedby", timeoutErrorId);
      const validate = (value: string): number | null => {
        const parsed = Number.parseInt(value, 10);
        const valid = /^\d+$/.test(value.trim()) && Number.isFinite(parsed) && parsed >= 5 && parsed <= 300;
        setFieldValidation(text.inputEl, timeoutError, valid, "Enter a whole number from 5 through 300.");
        return valid ? parsed : null;
      };
      text.setValue(String(this.plugin.settings.scriptTimeoutSeconds)).onChange(async (value) => {
        const parsed = validate(value);
        if (parsed !== null) {
          this.plugin.settings.scriptTimeoutSeconds = parsed;
          await this.plugin.saveSettings();
        }
      });
      validate(String(this.plugin.settings.scriptTimeoutSeconds));
    });

    containerEl.createEl("h3", { text: "Environment" });
    containerEl.createEl("p", {
      text: "Host-specific tool locations. Leave a field empty to use the compiled default shown as its placeholder. Only the Python interpreter is ever executed, and only with the fixed wrapper arguments."
    });
    const refreshHealth = debounce(() => void this.plugin.refreshViews(), 400, true);
    for (const definition of ENVIRONMENT_SETTING_DEFINITIONS) {
      new Setting(containerEl)
        .setName(definition.name)
        .setDesc(definition.description)
        .addText((text) => {
          text.inputEl.spellcheck = false;
          text
            .setPlaceholder(DEFAULT_ENVIRONMENT_SETTINGS[definition.key])
            .setValue(this.plugin.settings[definition.key])
            .onChange(async (value) => {
              this.plugin.settings[definition.key] = normalizeEnvironmentSetting(definition.key, value);
              await this.plugin.saveSettings();
              refreshHealth();
            });
        });
    }
  }
}
