import { ItemView, Notice, TFile, WorkspaceLeaf } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { SuggestedLink } from "../types";
import { LinkVerificationModal } from "../ai/LinkVerificationModal";
import {
  applySuggestedLinksToFile,
  createSuggestionTargetLinkEl
} from "../ai/applySuggestedLinks";
import { updateEditorBanner } from "../sections/validator";

export const CONLANG_SUGGESTED_LINKS_VIEW = "conlang-suggested-links-view";

export class SuggestedLinksView extends ItemView {
  plugin: ConlangDictionaryPlugin;

  constructor(leaf: WorkspaceLeaf, plugin: ConlangDictionaryPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return CONLANG_SUGGESTED_LINKS_VIEW;
  }

  getDisplayText(): string {
    return "Suggested Conlang Links";
  }

  getIcon(): string {
    return "sparkles";
  }

  async onOpen(): Promise<void> {
    this.render();
  }

  async onClose(): Promise<void> {
    this.contentEl.empty();
  }

  render(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("conlang-broken-links-view");

    const pendingEntries = Object.entries(this.plugin.pendingSuggestions || {}).filter(
      ([, list]) => Array.isArray(list) && list.length > 0
    );
    pendingEntries.sort(([a], [b]) => a.localeCompare(b));

    const totalSuggestions = pendingEntries.reduce((sum, [, list]) => sum + list.length, 0);

    // Header
    const header = container.createDiv({ cls: "conlang-bl-header" });
    const titleWrap = header.createDiv({ cls: "conlang-bl-title-wrap" });
    titleWrap.createEl("h3", { text: "Suggested Conlang Links", cls: "conlang-bl-title" });
    titleWrap.createSpan({
      text: String(totalSuggestions),
      cls: `conlang-bl-count ${totalSuggestions === 0 ? "is-zero" : "is-nonzero"}`
    });

    const headerActions = header.createDiv({ cls: "conlang-sl-header-actions" });

    const scanBtn = headerActions.createEl("button", {
      text: "↻ Scan All Entries",
      cls: "conlang-bl-scan-btn"
    });
    scanBtn.onclick = async () => {
      await this.plugin.runGlobalAiLinker();
    };

    if (totalSuggestions > 0) {
      const applyAllBtn = headerActions.createEl("button", {
        text: "Apply All Selected",
        cls: "mod-cta"
      });
      applyAllBtn.onclick = async () => {
        await this.applyAllSelected(pendingEntries);
      };
    }

    if (pendingEntries.length === 0) {
      const empty = container.createDiv({ cls: "conlang-bl-empty" });
      empty.setText("No pending AI link suggestions. Click '↻ Scan All Entries' or run the global AI link command to scan your dictionary.");
      return;
    }

    const listWrap = container.createDiv({ cls: "conlang-bl-groups" });

    for (const [entryPath, suggestions] of pendingEntries) {
      const file = this.app.vault.getAbstractFileByPath(entryPath);
      if (!(file instanceof TFile)) continue;

      const groupEl = listWrap.createDiv({ cls: "conlang-bl-group" });

      // Entry Header
      const nodeHeader = groupEl.createDiv({ cls: "conlang-bl-node-header" });
      const displayName = entryPath.replace(/\.md$/i, "");

      const nodeLink = nodeHeader.createEl("a", {
        text: `📄 ${displayName}`,
        cls: "conlang-bl-node-link"
      });
      nodeLink.title = `Open ${entryPath}`;
      nodeLink.onclick = async (e) => {
        e.preventDefault();
        await this.app.workspace.openLinkText(entryPath, "", false);
      };

      const nodeMeta = nodeHeader.createDiv({ cls: "conlang-sl-node-actions" });
      nodeMeta.createSpan({
        text: `${suggestions.length}`,
        cls: "conlang-bl-node-count"
      });

      const modalBtn = nodeMeta.createEl("button", {
        text: "Verify",
        cls: "conlang-sl-mini-btn"
      });
      modalBtn.title = `Open verification modal for ${file.basename}`;
      modalBtn.onclick = () => {
        new LinkVerificationModal(this.app, this.plugin, file, suggestions, () => {
          this.render();
        }).open();
      };

      const applyEntryBtn = nodeMeta.createEl("button", {
        text: "Apply",
        cls: "conlang-sl-mini-btn mod-cta"
      });
      applyEntryBtn.title = `Apply selected suggestions to ${file.basename}`;
      applyEntryBtn.onclick = async () => {
        const selected = suggestions.filter((s) => s.selected);
        if (selected.length === 0) {
          new Notice(`No suggestions selected for ${file.basename}.`);
          return;
        }
        const count = await applySuggestedLinksToFile(this.plugin, file, selected);
        new Notice(`Applied ${count} link(s) to ${file.basename}.`);
        this.render();
      };

      const dismissEntryBtn = nodeMeta.createEl("button", {
        text: "×",
        cls: "conlang-sl-mini-btn"
      });
      dismissEntryBtn.title = `Dismiss all suggestions for ${file.basename}`;
      dismissEntryBtn.onclick = async () => {
        delete this.plugin.pendingSuggestions[entryPath];
        await this.plugin.saveSettings();
        updateEditorBanner(this.plugin);
        this.render();
      };

      // Suggestions under this entry
      const itemsEl = groupEl.createDiv({ cls: "conlang-bl-items" });
      const mutexGroups = new Map<string, SuggestedLink[]>();
      const independent: SuggestedLink[] = [];

      for (const sug of suggestions) {
        if (sug.groupId) {
          const list = mutexGroups.get(sug.groupId) ?? [];
          list.push(sug);
          mutexGroups.set(sug.groupId, list);
        } else {
          independent.push(sug);
        }
      }

      // Render mutually exclusive groups
      for (const [groupId, items] of mutexGroups.entries()) {
        const mutexEl = itemsEl.createDiv({ cls: "conlang-mutex-group" });
        mutexEl.createEl("p", {
          text: `Conflicting suggestions for "${items[0].originalText}" (Line ${items[0].line + 1}):`,
          cls: "conlang-mutex-label"
        });

        const radioName = `sl_${entryPath}_${groupId}`;

        const noneRow = mutexEl.createDiv({ cls: "conlang-radio-option" });
        const noneRadio = noneRow.createEl("input", { type: "radio" });
        noneRadio.name = radioName;
        noneRadio.id = `${radioName}_none`;
        noneRadio.checked = !items.some((i) => i.selected);
        noneRadio.onchange = async () => {
          items.forEach((i) => (i.selected = false));
          await this.plugin.saveSettings();
        };
        const noneLabel = noneRow.createEl("label", { text: "Neither (Do not link)" });
        noneLabel.htmlFor = `${radioName}_none`;

        for (const item of items) {
          const itemRow = mutexEl.createDiv({ cls: "conlang-radio-option conlang-suggestion-item" });
          const radio = itemRow.createEl("input", { type: "radio" });
          radio.name = radioName;
          radio.id = `${radioName}_${item.id}`;
          radio.checked = !!item.selected;
          radio.onchange = async () => {
            items.forEach((i) => (i.selected = false));
            item.selected = true;
            await this.plugin.saveSettings();
          };

          const details = itemRow.createDiv({ cls: "conlang-suggestion-details conlang-sl-details-flex" });
          const titleRow = details.createDiv({ cls: "conlang-suggestion-target-title" });
          const label = titleRow.createEl("label", { text: `"${item.originalText}" → ` });
          label.htmlFor = radio.id;
          createSuggestionTargetLinkEl(this.app, entryPath, titleRow, item.suggestedTarget);

          details.createDiv({
            text: item.reason,
            cls: "conlang-suggestion-reason"
          });

          this.createDismissItemButton(itemRow, entryPath, item.id);
        }
      }

      // Render independent suggestions
      for (const item of independent) {
        const itemEl = itemsEl.createDiv({ cls: "conlang-suggestion-item" });
        const topRow = itemEl.createDiv({ cls: "conlang-suggestion-header" });
        const cbLabel = topRow.createEl("label", { cls: "conlang-checkbox-label" });

        const checkbox = cbLabel.createEl("input", { type: "checkbox" });
        checkbox.checked = !!item.selected;
        checkbox.onchange = async () => {
          item.selected = checkbox.checked;
          await this.plugin.saveSettings();
        };

        if (item.line >= 0) {
          cbLabel.createSpan({ text: ` "${item.originalText}" → ` });
          createSuggestionTargetLinkEl(this.app, entryPath, cbLabel, item.suggestedTarget);
          cbLabel.createSpan({ text: ` (Line ${item.line + 1})` });
        } else {
          cbLabel.createSpan({ text: " Add related link → " });
          createSuggestionTargetLinkEl(this.app, entryPath, cbLabel, item.suggestedTarget);
        }

        this.createDismissItemButton(topRow, entryPath, item.id);

        itemEl.createDiv({
          text: item.reason,
          cls: "conlang-suggestion-reason"
        });
      }
    }
  }

  private createDismissItemButton(
    parent: HTMLElement,
    entryPath: string,
    suggestionId: string
  ): HTMLButtonElement {
    const btn = parent.createEl("button", {
      text: "×",
      cls: "conlang-sl-dismiss-item-btn"
    });
    btn.title = "Dismiss this suggestion";
    btn.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await this.dismissSingleSuggestion(entryPath, suggestionId);
    };
    return btn;
  }

  private async dismissSingleSuggestion(entryPath: string, suggestionId: string): Promise<void> {
    const existing = this.plugin.pendingSuggestions?.[entryPath];
    if (!existing) return;

    const remaining = existing.filter((s) => s.id !== suggestionId);
    if (remaining.length === 0) {
      delete this.plugin.pendingSuggestions[entryPath];
    } else {
      this.plugin.pendingSuggestions[entryPath] = remaining;
    }

    await this.plugin.saveSettings();
    updateEditorBanner(this.plugin);
    this.render();
  }

  private async applyAllSelected(pendingEntries: [string, SuggestedLink[]][]): Promise<void> {
    let totalApplied = 0;
    let filesModified = 0;

    for (const [entryPath, suggestions] of pendingEntries) {
      const selected = suggestions.filter((s) => s.selected);
      if (selected.length === 0) continue;

      const file = this.app.vault.getAbstractFileByPath(entryPath);
      if (!(file instanceof TFile)) continue;

      const applied = await applySuggestedLinksToFile(this.plugin, file, selected);
      if (applied > 0) {
        totalApplied += applied;
        filesModified++;
      }
    }

    if (totalApplied === 0) {
      new Notice("No suggestions were selected to apply.");
    } else {
      new Notice(`Applied ${totalApplied} verified link(s) across ${filesModified} entry/entries.`);
    }
    this.render();
  }
}
