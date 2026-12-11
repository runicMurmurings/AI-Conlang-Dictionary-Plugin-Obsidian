import { App, PluginSettingTab, Setting } from "obsidian";
import type ConlangDictionaryPlugin from "./main";
import { ConlangFieldDefinition, FieldType } from "./types";
import { UserManualModal } from "./views/UserManualModal";

export class ConlangSettingTab extends PluginSettingTab {
  plugin: ConlangDictionaryPlugin;

  constructor(app: App, plugin: ConlangDictionaryPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Conlang Dictionary Settings" });

    new Setting(containerEl)
      .setName("User Manual")
      .setDesc("Open the built-in documentation for sections, AI linking, broken-link alerts, and selective reversion.")
      .addButton((btn) =>
        btn
          .setButtonText("Open User Manual")
          .setCta()
          .onClick(() => {
            new UserManualModal(this.app).open();
          })
      );

    // 1. General Settings
    new Setting(containerEl)
      .setName("Dictionary folder")
      .setDesc("Relative path to the folder containing your conlang dictionary entries.")
      .addText((text) =>
        text
          .setPlaceholder("Dictionary")
          .setValue(this.plugin.settings.dictionaryFolder)
          .onChange(async (value) => {
            this.plugin.settings.dictionaryFolder = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Auto-scaffold new entries")
      .setDesc("Automatically seed standard sections and mandatory fields when creating new notes in the dictionary folder.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoScaffoldNewEntries)
          .onChange(async (value) => {
            this.plugin.settings.autoScaffoldNewEntries = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Notify on broken backlinks")
      .setDesc("Show a persistent warning notice when incoming edits or renames break existing links from other dictionary entries.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.notifyOnBrokenBacklinks)
          .onChange(async (value) => {
            this.plugin.settings.notifyOnBrokenBacklinks = value;
            await this.plugin.saveSettings();
          })
      );

    // 2. Custom Fields & Mandatory Sections
    containerEl.createEl("h3", { text: "Entry Sections & Fields" });
    containerEl.createEl("p", {
      text: "Define sections (headings) and frontmatter properties for dictionary entries. Fields marked Mandatory will be enforced and auto-scaffolded.",
      cls: "setting-item-description"
    });

    const fieldsContainer = containerEl.createDiv({ cls: "conlang-settings-fields-list" });
    this.renderFieldsList(fieldsContainer);

    // Add New Field section
    let newFieldName = "";
    let newFieldType: FieldType = "heading";
    let newFieldMandatory = true;

    new Setting(containerEl)
      .setName("Add custom section / field")
      .setDesc("Enter field name and select type.")
      .addText((text) => {
        text.setPlaceholder("e.g. Antonyms, Dialect, etc.");
        text.onChange((val) => {
          newFieldName = val;
        });
      })
      .addDropdown((dropdown) => {
        dropdown.addOption("heading", "Markdown Heading (##)");
        dropdown.addOption("frontmatter", "Frontmatter Property");
        dropdown.setValue(newFieldType);
        dropdown.onChange((val) => {
          newFieldType = val as FieldType;
        });
      })
      .addToggle((toggle) => {
        toggle.setTooltip("Mandatory field?");
        toggle.setValue(newFieldMandatory);
        toggle.onChange((val) => {
          newFieldMandatory = val;
        });
      })
      .addButton((btn) => {
        btn.setButtonText("Add Field").setCta().onClick(async () => {
          if (!newFieldName.trim()) return;
          const id = newFieldName.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_");
          // check if already exists
          if (this.plugin.settings.customFields.some((f) => f.id === id || f.name.toLowerCase() === newFieldName.trim().toLowerCase())) {
            return;
          }

          this.plugin.settings.customFields.push({
            id,
            name: newFieldName.trim(),
            type: newFieldType,
            mandatory: newFieldMandatory
          });
          await this.plugin.saveSettings();
          this.display();
        });
      });

    // 3. AI Service Configuration
    containerEl.createEl("h3", { text: "AI Link Identification Settings" });
    containerEl.createEl("p", {
      text: "Configure the AI provider for detecting candidate dictionary links. The AI runs in read-only mode and never edits linked notes.",
      cls: "setting-item-description"
    });

    new Setting(containerEl)
      .setName("API Endpoint")
      .setDesc("REST API endpoint for chat completions (OpenAI compatible).")
      .addText((text) =>
        text
          .setPlaceholder("https://api.openai.com/v1/chat/completions")
          .setValue(this.plugin.settings.aiEndpoint)
          .onChange(async (val) => {
            this.plugin.settings.aiEndpoint = val.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("API Key")
      .setDesc("Secret key for the AI provider.")
      .addText((text) => {
        text.inputEl.type = "password";
        text
          .setPlaceholder("sk-...")
          .setValue(this.plugin.settings.aiApiKey)
          .onChange(async (val) => {
            this.plugin.settings.aiApiKey = val.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Model Name")
      .setDesc("Model identifier to query (e.g. gpt-4o-mini, gemini-1.5-flash).")
      .addText((text) =>
        text
          .setPlaceholder("gpt-4o-mini")
          .setValue(this.plugin.settings.aiModel)
          .onChange(async (val) => {
            this.plugin.settings.aiModel = val.trim();
            await this.plugin.saveSettings();
          })
      );
  }

  private renderFieldsList(container: HTMLElement): void {
    container.empty();

    for (let i = 0; i < this.plugin.settings.customFields.length; i++) {
      const field = this.plugin.settings.customFields[i];
      const setting = new Setting(container)
        .setName(`${field.name} (${field.type === "heading" ? "Heading ##" : "Frontmatter"})`)
        .setDesc(field.mandatory ? "Mandatory: required in every dictionary entry" : "Optional field")
        .addToggle((toggle) => {
          toggle.setValue(field.mandatory);
          toggle.setTooltip("Toggle mandatory");
          toggle.onChange(async (val) => {
            field.mandatory = val;
            await this.plugin.saveSettings();
            this.renderFieldsList(container);
          });
        });

      setting.addExtraButton((btn) => {
        btn
          .setIcon("trash")
          .setTooltip("Delete field")
          .onClick(async () => {
            this.plugin.settings.customFields.splice(i, 1);
            await this.plugin.saveSettings();
            this.renderFieldsList(container);
          });
      });
    }
  }
}
