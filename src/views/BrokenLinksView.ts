import { ItemView, Notice, TFile, WorkspaceLeaf } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { BrokenLinkEntry } from "../types";
import {
  dismissBrokenLink,
  getCombinedBrokenLinks,
  rescanAndPruneBrokenLinks
} from "./brokenLinksStore";
import {
  canRevertBrokenLink,
  getRevertTooltip,
  revertBrokenLink
} from "./linkReversionEngine";

export const CONLANG_BROKEN_LINKS_VIEW = "conlang-broken-links-view";

export class BrokenLinksView extends ItemView {
  plugin: ConlangDictionaryPlugin;

  constructor(leaf: WorkspaceLeaf, plugin: ConlangDictionaryPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return CONLANG_BROKEN_LINKS_VIEW;
  }

  getDisplayText(): string {
    return "Broken Conlang Links";
  }

  getIcon(): string {
    return "unlink";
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

    const entries = getCombinedBrokenLinks(this.plugin);

    // Header
    const header = container.createDiv({ cls: "conlang-bl-header" });
    const titleWrap = header.createDiv({ cls: "conlang-bl-title-wrap" });
    titleWrap.createEl("h3", { text: "Broken Conlang Links", cls: "conlang-bl-title" });
    titleWrap.createSpan({
      text: String(entries.length),
      cls: `conlang-bl-count ${entries.length === 0 ? "is-zero" : "is-nonzero"}`
    });

    const scanBtn = header.createEl("button", {
      text: "↻ Scan Vault",
      cls: "conlang-bl-scan-btn"
    });
    scanBtn.onclick = async () => {
      await rescanAndPruneBrokenLinks(this.plugin);
      this.render();
      new Notice("Vault scan complete.");
    };

    if (entries.length === 0) {
      const empty = container.createDiv({ cls: "conlang-bl-empty" });
      empty.setText("✅ No broken conlang links detected.");
      return;
    }

    // Group entries by sourceFile node
    const grouped = new Map<string, BrokenLinkEntry[]>();
    for (const entry of entries) {
      const list = grouped.get(entry.sourceFile) ?? [];
      list.push(entry);
      grouped.set(entry.sourceFile, list);
    }

    const listWrap = container.createDiv({ cls: "conlang-bl-groups" });

    for (const [sourceFile, groupEntries] of grouped.entries()) {
      const groupEl = listWrap.createDiv({ cls: "conlang-bl-group" });

      const nodeHeader = groupEl.createDiv({ cls: "conlang-bl-node-header" });
      const fileExists = this.app.vault.getAbstractFileByPath(sourceFile) instanceof TFile;
      const displayName = sourceFile.replace(/\.md$/i, "");

      const nodeLink = nodeHeader.createEl("a", {
        text: fileExists ? `📄 ${displayName}` : `🗑️ ${displayName} (deleted)`,
        cls: "conlang-bl-node-link"
      });
      nodeLink.title = fileExists
        ? `Open ${sourceFile}`
        : `${sourceFile} was deleted`;
      nodeLink.onclick = async (e) => {
        e.preventDefault();
        if (fileExists) {
          await this.app.workspace.openLinkText(sourceFile, "", false);
        } else {
          new Notice(`"${sourceFile}" has been deleted. Use Revert Cause to restore it.`);
        }
      };

      nodeHeader.createSpan({
        text: `${groupEntries.length}`,
        cls: "conlang-bl-node-count"
      });

      const itemsEl = groupEl.createDiv({ cls: "conlang-bl-items" });

      for (const entry of groupEntries) {
        const itemEl = itemsEl.createDiv({ cls: "conlang-bl-item" });

        const topRow = itemEl.createDiv({ cls: "conlang-bl-item-top" });
        topRow.createSpan({
          text: `[[${entry.brokenTarget}]]`,
          cls: "conlang-bl-target-badge"
        });

        topRow.createSpan({
          text: this.formatCauseLabel(entry),
          cls: "conlang-bl-cause-badge"
        });

        const descText =
          entry.mutation?.description ??
          `Unresolved link to "[[${entry.brokenTarget}]]" in ${sourceFile}.`;
        itemEl.createDiv({
          text: descText,
          cls: "conlang-bl-item-desc"
        });

        const actionsEl = itemEl.createDiv({ cls: "conlang-bl-item-actions" });

        if (canRevertBrokenLink(entry)) {
          const revertBtn = actionsEl.createEl("button", {
            text: "↩ Revert Cause",
            cls: "conlang-bl-revert-btn mod-cta"
          });
          revertBtn.title = getRevertTooltip(entry);
          revertBtn.onclick = async () => {
            const res = await revertBrokenLink(this.plugin, entry);
            new Notice(res.message);
            this.render();
          };
        }

        if (!entry.id.startsWith("static_")) {
          const dismissBtn = actionsEl.createEl("button", {
            text: "× Dismiss",
            cls: "conlang-bl-dismiss-btn"
          });
          dismissBtn.title = "Dismiss this broken link record without reverting";
          dismissBtn.onclick = async () => {
            await dismissBrokenLink(this.plugin, entry.id);
            this.render();
          };
        }
      }
    }
  }

  private formatCauseLabel(entry: BrokenLinkEntry): string {
    switch (entry.mutation?.type) {
      case "target_deletion":
        return "Target deleted";
      case "source_deletion":
        return "Source deleted";
      case "target_rename":
        return "Target renamed";
      case "target_anchor_drop":
        return "Heading removed";
      case "source_link_edit":
        return "Link edited";
      case "source_link_removal":
        return "Link removed";
      default:
        return "Unresolved link";
    }
  }
}
