import { TFile, Notice, MarkdownView } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { ConlangFieldDefinition } from "../types";
import { isFileInDictionary, insertMissingFieldsIntoContent } from "./scaffolder";
import { LinkVerificationModal } from "../ai/LinkVerificationModal";

export function getMissingMandatoryFields(
  file: TFile,
  plugin: ConlangDictionaryPlugin
): ConlangFieldDefinition[] {
  const mandatoryFields = plugin.settings.customFields.filter((f) => f.mandatory);
  if (mandatoryFields.length === 0) return [];

  const cache = plugin.app.metadataCache.getFileCache(file);
  const missing: ConlangFieldDefinition[] = [];

  // 1. Check Frontmatter properties
  const fm = cache?.frontmatter;
  const mandatoryFrontmatter = mandatoryFields.filter((f) => f.type === "frontmatter");
  for (const field of mandatoryFrontmatter) {
    if (!fm || !(field.name in fm)) {
      missing.push(field);
    }
  }

  // 2. Check Heading sections
  const headings = cache?.headings?.map((h) => h.heading.trim().toLowerCase()) ?? [];
  const mandatoryHeadings = mandatoryFields.filter((f) => f.type === "heading");
  for (const field of mandatoryHeadings) {
    if (!headings.includes(field.name.toLowerCase())) {
      missing.push(field);
    }
  }

  return missing;
}

export async function insertMissingMandatoryFields(
  file: TFile,
  plugin: ConlangDictionaryPlugin
): Promise<void> {
  const missing = getMissingMandatoryFields(file, plugin);
  if (missing.length === 0) {
    new Notice("All mandatory sections and properties are already present.");
    return;
  }

  await plugin.app.vault.process(file, (content) => {
    return insertMissingFieldsIntoContent(content, missing, plugin.settings.customFields);
  });

  const names = missing.map((m) => m.name).join(", ");
  new Notice(`Inserted missing mandatory fields: ${names}`);
}

export function updateEditorBanner(plugin: ConlangDictionaryPlugin): void {
  const activeView = plugin.app.workspace.getActiveViewOfType(MarkdownView);
  if (!activeView || !activeView.file) {
    document.querySelectorAll(".conlang-entry-toolbar").forEach((el) => el.remove());
    document.querySelectorAll(".conlang-missing-fields-warning").forEach((el) => el.remove());
    return;
  }

  const file = activeView.file;
  const container = activeView.containerEl;

  if (!isFileInDictionary(file, plugin.settings.dictionaryFolder, plugin)) {
    container.querySelector(".conlang-entry-toolbar")?.remove();
    container.querySelector(".conlang-missing-fields-warning")?.remove();
    return;
  }

  // 1. Always-visible Conlang Entry Toolbar pinned below view-header
  let toolbar = container.querySelector<HTMLElement>(".conlang-entry-toolbar");
  if (!toolbar) {
    toolbar = document.createElement("div");
    toolbar.className = "conlang-entry-toolbar";
    container.insertBefore(toolbar, activeView.contentEl);
  }
  toolbar.empty();

  const leftGroup = toolbar.createDiv({ cls: "conlang-toolbar-group" });
  const rightGroup = toolbar.createDiv({ cls: "conlang-toolbar-group" });

  // Suggest Links (AI) button
  const aiBtn = leftGroup.createEl("button", {
    text: "✨ Suggest Links (AI)",
    cls: "conlang-toolbar-btn conlang-toolbar-btn-primary"
  });
  aiBtn.title = "Analyze this entry and suggest links to older conlang entries";
  aiBtn.onclick = async () => {
    await plugin.runAiLinker();
  };

  // Saved Suggestions button (if any)
  const saved = plugin.pendingSuggestions?.[file.path];
  if (saved && saved.length > 0) {
    const savedBtn = leftGroup.createEl("button", {
      text: `📋 Saved Suggestions (${saved.length})`,
      cls: "conlang-toolbar-btn"
    });
    savedBtn.title = "Review previously saved link suggestions for this entry";
    savedBtn.onclick = () => {
      new LinkVerificationModal(plugin.app, plugin, file, saved).open();
    };
  }

  // Completeness / Missing Fields indicator
  const missing = getMissingMandatoryFields(file, plugin);
  if (missing.length === 0) {
    const okBadge = rightGroup.createSpan({
      text: "✓ Entry Complete",
      cls: "conlang-toolbar-status-ok"
    });
    okBadge.title = "All mandatory sections and properties are present.";
  } else {
    const warnBtn = rightGroup.createEl("button", {
      text: `⚠️ Insert Missing (${missing.map((m) => m.name).join(", ")})`,
      cls: "conlang-toolbar-btn conlang-toolbar-btn-warn"
    });
    warnBtn.title = "Click to insert missing mandatory fields into this entry";
    warnBtn.onclick = async () => {
      await insertMissingMandatoryFields(file, plugin);
      updateEditorBanner(plugin);
      plugin.completenessStatusBar?.update();
    };
  }
}

export class CompletenessStatusBar {
  statusBarEl: HTMLElement;
  plugin: ConlangDictionaryPlugin;

  constructor(plugin: ConlangDictionaryPlugin) {
    this.plugin = plugin;
    this.statusBarEl = plugin.addStatusBarItem();
    this.statusBarEl.addClass("conlang-status-bar");
    this.update();
  }

  update(): void {
    const activeFile = this.plugin.app.workspace.getActiveFile();
    if (!activeFile) {
      this.statusBarEl.empty();
      this.statusBarEl.hide();
      return;
    }

    if (!isFileInDictionary(activeFile, this.plugin.settings.dictionaryFolder, this.plugin)) {
      this.statusBarEl.empty();
      this.statusBarEl.hide();
      return;
    }

    this.statusBarEl.show();
    const missing = getMissingMandatoryFields(activeFile, this.plugin);

    this.statusBarEl.empty();
    if (missing.length === 0) {
      this.statusBarEl.setText("📖 Conlang: Complete");
      this.statusBarEl.title = "All mandatory fields and sections are present.";
      this.statusBarEl.onclick = () => {
        new Notice("📖 Conlang: All mandatory fields are present in this entry.");
      };
    } else {
      const count = missing.length;
      this.statusBarEl.setText(`📖 Conlang: ⚠️ Missing ${count} mandatory field${count > 1 ? "s" : ""}`);
      this.statusBarEl.title = `Missing: ${missing.map((m) => m.name).join(", ")}. Click to insert.`;
      this.statusBarEl.onclick = async () => {
        await insertMissingMandatoryFields(activeFile, this.plugin);
        this.update();
        updateEditorBanner(this.plugin);
      };
    }
  }
}
