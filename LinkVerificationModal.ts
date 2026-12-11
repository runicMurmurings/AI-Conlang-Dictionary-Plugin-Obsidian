import { App, Modal, Notice, TFile } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { SuggestedLink } from "../types";
import { updateEditorBanner } from "../sections/validator";
import {
  applySuggestedLinksToFile,
  createSuggestionTargetLinkEl
} from "./applySuggestedLinks";

export class LinkVerificationModal extends Modal {
  plugin: ConlangDictionaryPlugin;
  file: TFile;
  suggestions: SuggestedLink[];
  onApplyCallback?: () => void;

  constructor(
    app: App,
    plugin: ConlangDictionaryPlugin,
    file: TFile,
    suggestions: SuggestedLink[],
    onApplyCallback?: () => void
  ) {
    super(app);
    this.plugin = plugin;
    this.file = file;
    this.suggestions = suggestions;
    this.onApplyCallback = onApplyCallback;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("conlang-verification-modal-content");

    contentEl.createEl("h2", {
      text: `Verify Suggested Links: ${this.file.basename}`
    });

    if (this.plugin.aiLinkService?.lastDiagnostic) {
      contentEl.createEl("p", {
        text: this.plugin.aiLinkService.lastDiagnostic,
        cls: "setting-item-description"
      });
    }

    if (this.suggestions.length === 0) {
      contentEl.createEl("p", {
        text: "No suggested links found. Etymologies with 'unknown' status or entries failing form/meaning commonality were safely skipped."
      });
      const btn = contentEl.createEl("button", { text: "Close" });
      btn.onclick = () => this.close();
      return;
    }

    contentEl.createEl("p", {
      text: "Review the AI-identified candidate links below. You may accept, choose between mutually exclusive alternatives, or save these suggestions to decide later.",
      cls: "setting-item-description"
    });

    // Separate into mutually exclusive groups vs independent items
    const groups = new Map<string, SuggestedLink[]>();
    const independent: SuggestedLink[] = [];

    for (const sug of this.suggestions) {
      if (sug.groupId) {
        if (!groups.has(sug.groupId)) {
          groups.set(sug.groupId, []);
        }
        groups.get(sug.groupId)!.push(sug);
      } else {
        independent.push(sug);
      }
    }

    const listContainer = contentEl.createDiv({ cls: "conlang-suggestions-list" });

    // 1. Render Mutually Exclusive Groups
    if (groups.size > 0) {
      listContainer.createEl("h3", { text: "Mutually Exclusive Alternatives (Choose One)" });

      for (const [groupId, items] of groups.entries()) {
        const groupEl = listContainer.createDiv({ cls: "conlang-mutex-group" });
        groupEl.createEl("p", {
          text: `Conflicting suggestions for "${items[0].originalText}" (Line ${items[0].line + 1}):`,
          cls: "conlang-mutex-label"
        });

        // "None" option
        const noneWrapper = groupEl.createDiv({ cls: "conlang-radio-option" });
        const noneRadio = noneWrapper.createEl("input", { type: "radio" });
        noneRadio.name = groupId;
        noneRadio.id = `${groupId}_none`;
        noneRadio.checked = !items.some((i) => i.selected);
        noneRadio.onchange = () => {
          items.forEach((i) => (i.selected = false));
        };
        const noneLabel = noneWrapper.createEl("label", { text: "Neither (Do not link)" });
        noneLabel.htmlFor = `${groupId}_none`;

        // Radio option per item
        for (const item of items) {
          const itemWrapper = groupEl.createDiv({ cls: "conlang-radio-option conlang-suggestion-item" });
          const radio = itemWrapper.createEl("input", { type: "radio" });
          radio.name = groupId;
          radio.id = item.id;
          radio.checked = !!item.selected;
          radio.onchange = () => {
            items.forEach((i) => (i.selected = false));
            item.selected = true;
          };

          const labelContainer = itemWrapper.createDiv({ cls: "conlang-suggestion-details" });
          const titleRow = labelContainer.createDiv({ cls: "conlang-suggestion-target-title" });
          const titleLabel = titleRow.createEl("label", {
            text: `Link "${item.originalText}" → `
          });
          titleLabel.htmlFor = item.id;
          createSuggestionTargetLinkEl(this.app, this.file.path, titleRow, item.suggestedTarget);

          labelContainer.createDiv({
            text: item.reason,
            cls: "conlang-suggestion-reason"
          });
        }
      }
    }

    // 2. Render Independent Suggestions
    if (independent.length > 0) {
      if (groups.size > 0) {
        listContainer.createEl("h3", { text: "Independent Suggested Links" });
      }

      for (const item of independent) {
        const itemEl = listContainer.createDiv({ cls: "conlang-suggestion-item" });

        const topRow = itemEl.createDiv({ cls: "conlang-suggestion-header" });
        const cbLabel = topRow.createEl("label", { cls: "conlang-checkbox-label" });

        const checkbox = cbLabel.createEl("input", { type: "checkbox" });
        checkbox.checked = !!item.selected;
        checkbox.onchange = () => {
          item.selected = checkbox.checked;
        };

        if (item.line >= 0) {
          cbLabel.createSpan({ text: ` "${item.originalText}" → ` });
          createSuggestionTargetLinkEl(this.app, this.file.path, cbLabel, item.suggestedTarget);
          cbLabel.createSpan({ text: ` (Line ${item.line + 1})` });
        } else {
          cbLabel.createSpan({ text: " Add related entry link → " });
          createSuggestionTargetLinkEl(this.app, this.file.path, cbLabel, item.suggestedTarget);
        }

        itemEl.createDiv({
          text: item.reason,
          cls: "conlang-suggestion-reason"
        });
      }
    }

    // 3. Action Buttons Footer
    const footer = contentEl.createDiv({ cls: "conlang-modal-footer" });

    const saveLaterBtn = footer.createEl("button", { text: "Save for Later" });
    saveLaterBtn.title = "Save suggestions to review or decide at another time.";
    saveLaterBtn.onclick = async () => {
      await this.savePendingSuggestions();
      new Notice(`Saved ${this.suggestions.length} link suggestion(s) for ${this.file.basename}. You can verify them later.`);
      this.close();
    };

    const cancelBtn = footer.createEl("button", { text: "Dismiss" });
    cancelBtn.onclick = () => this.close();

    const applyBtn = footer.createEl("button", {
      text: "Apply Selected Links to Note",
      cls: "mod-cta"
    });
    applyBtn.onclick = async () => {
      await this.applySelectedLinks();
    };
  }

  async savePendingSuggestions(): Promise<void> {
    if (!this.plugin.pendingSuggestions) {
      this.plugin.pendingSuggestions = {};
    }
    this.plugin.pendingSuggestions[this.file.path] = this.suggestions;
    await this.plugin.saveSettings();
    updateEditorBanner(this.plugin);
  }

  async applySelectedLinks(): Promise<void> {
    const selected = this.suggestions.filter((s) => s.selected);

    if (selected.length === 0) {
      new Notice("No links were selected to apply.");
      return;
    }

    await applySuggestedLinksToFile(this.plugin, this.file, selected);

    new Notice(`Successfully constructed ${selected.length} verified link(s) in ${this.file.basename}. Target entries were untouched.`);
    this.close();
    this.onApplyCallback?.();
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();
  }
}
