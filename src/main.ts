import { Plugin, Notice, TFile } from "obsidian";
import { ConlangPluginSettings, DEFAULT_SETTINGS, BrokenLinkEntry, SuggestedLink } from "./types";
import { ConlangSettingTab } from "./settings";
import { registerScaffolder, isFileInDictionary } from "./sections/scaffolder";
import { buildSectionDecoratorExtension } from "./sections/cmSectionPlugin";
import {
  CompletenessStatusBar,
  insertMissingMandatoryFields,
  updateEditorBanner,
  getMissingMandatoryFields
} from "./sections/validator";
import { indexVaultLexicon } from "./ai/lexiconIndexer";
import { AiLinkService } from "./ai/aiLinkService";
import { LinkVerificationModal } from "./ai/LinkVerificationModal";
import { BacklinkWatcher } from "./links/backlinkWatcher";
import { BrokenLinksView, CONLANG_BROKEN_LINKS_VIEW } from "./views/BrokenLinksView";
import { SuggestedLinksView, CONLANG_SUGGESTED_LINKS_VIEW } from "./views/SuggestedLinksView";
import { UserManualModal } from "./views/UserManualModal";

export default class ConlangDictionaryPlugin extends Plugin {
  settings: ConlangPluginSettings = DEFAULT_SETTINGS;
  brokenLinksStore: BrokenLinkEntry[] = [];
  pendingSuggestions: Record<string, SuggestedLink[]> = {};
  completenessStatusBar: CompletenessStatusBar | null = null;
  aiLinkService: AiLinkService = new AiLinkService(this);
  backlinkWatcher: BacklinkWatcher | null = null;

  async onload() {
    console.log("Loading Conlang Dictionary Plugin...");

    await this.loadSettings();

    // 1. Register settings tab
    this.addSettingTab(new ConlangSettingTab(this.app, this));

    // 2. Register auto-scaffolder on note creation
    registerScaffolder(this);

    // 3. Register CodeMirror 6 visual section decorator (Live Preview / Source mode)
    this.registerEditorExtension(buildSectionDecoratorExtension(this));

    // 4. Register Markdown Post Processor (Reading view)
    this.registerMarkdownPostProcessor((el, ctx) => {
      const headingFields = this.settings.customFields.filter((f) => f.type === "heading");
      if (headingFields.length === 0) return;

      const headings = el.querySelectorAll("h1, h2, h3, h4, h5, h6");
      headings.forEach((headingEl) => {
        const text = headingEl.textContent?.trim().toLowerCase();
        const matched = headingFields.find((f) => f.name.toLowerCase() === text);
        if (matched && !headingEl.querySelector(".conlang-section-badge")) {
          const badge = document.createElement("span");
          badge.className = `conlang-section-badge ${matched.mandatory ? "conlang-section-badge-mandatory" : "conlang-section-badge-optional"}`;
          badge.textContent = matched.name.toUpperCase();
          headingEl.prepend(badge);
        }
      });
    });

    // 5. Register Completeness Status Bar & Listeners
    this.completenessStatusBar = new CompletenessStatusBar(this);

    const refreshCompletenessUI = () => {
      this.completenessStatusBar?.update();
      updateEditorBanner(this);
    };

    this.registerEvent(this.app.workspace.on("active-leaf-change", refreshCompletenessUI));
    this.registerEvent(this.app.workspace.on("file-open", refreshCompletenessUI));
    this.registerEvent(this.app.workspace.on("layout-change", refreshCompletenessUI));
    this.registerEvent(this.app.metadataCache.on("changed", refreshCompletenessUI));
    this.registerEvent(this.app.metadataCache.on("resolve", refreshCompletenessUI));

    this.app.workspace.onLayoutReady(() => {
      refreshCompletenessUI();
    });

    // 6. Register BacklinkWatcher for broken backlink detection
    this.backlinkWatcher = new BacklinkWatcher(this);
    this.backlinkWatcher.register();

    // 7. Register Dedicated Views
    this.registerView(
      CONLANG_BROKEN_LINKS_VIEW,
      (leaf) => new BrokenLinksView(leaf, this)
    );
    this.registerView(
      CONLANG_SUGGESTED_LINKS_VIEW,
      (leaf) => new SuggestedLinksView(leaf, this)
    );

    // 8. Ribbon Icons
    this.addRibbonIcon("sparkles", "Conlang: Identify Suggested Links Globally", async () => {
      await this.runGlobalAiLinker();
    });
    this.addRibbonIcon("unlink", "Conlang: Open Broken Conlang Links View", async () => {
      await this.activateBrokenLinksView();
    });
    this.addRibbonIcon("book-open", "Conlang: Open User Manual", () => {
      new UserManualModal(this.app).open();
    });

    // 9. Register Commands
    this.addCommand({
      id: "open-conlang-user-manual",
      name: "Open User Manual",
      callback: () => {
        new UserManualModal(this.app).open();
      }
    });
    this.addCommand({
      id: "open-broken-conlang-links-view",
      name: "Open Broken Conlang Links View",
      callback: async () => {
        await this.activateBrokenLinksView();
      }
    });
    this.addCommand({
      id: "open-suggested-conlang-links-view",
      name: "Open Suggested Conlang Links View",
      callback: async () => {
        await this.activateSuggestedLinksView();
      }
    });
    this.addCommand({
      id: "identify-conlang-links",
      name: "Identify Suggested Links Globally (All Entries)",
      callback: async () => {
        await this.runGlobalAiLinker();
      }
    });

    this.addCommand({
      id: "view-pending-conlang-suggestions",
      name: "View Saved Link Suggestions",
      checkCallback: (checking: boolean) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) {
          const saved = this.pendingSuggestions[file.path];
          if (!saved || saved.length === 0) {
            new Notice(`No saved suggestions found for ${file.basename}.`);
          } else {
            new LinkVerificationModal(this.app, this, file, saved).open();
          }
        }
        return true;
      }
    });

    this.addCommand({
      id: "insert-conlang-scaffold",
      name: "Insert Dictionary Section Scaffold",
      checkCallback: (checking: boolean) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) {
          insertMissingMandatoryFields(file, this).then(() => {
            refreshCompletenessUI();
          });
        }
        return true;
      }
    });

    this.addCommand({
      id: "insert-missing-mandatory-fields",
      name: "Insert Missing Mandatory Fields",
      checkCallback: (checking: boolean) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) {
          insertMissingMandatoryFields(file, this).then(() => {
            refreshCompletenessUI();
          });
        }
        return true;
      }
    });

    this.addCommand({
      id: "check-conlang-completeness",
      name: "Check Entry Completeness",
      checkCallback: (checking: boolean) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) {
          const missing = getMissingMandatoryFields(file, this);
          if (missing.length === 0) {
            new Notice("📖 Conlang Entry: All mandatory sections and properties are present!");
          } else {
            const list = missing.map((m) => m.name).join(", ");
            new Notice(`📖 Conlang Entry: Missing mandatory field(s): ${list}`);
          }
        }
        return true;
      }
    });

    console.log("Conlang Dictionary Plugin loaded successfully.");
  }

  async runAiLinker(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== "md") {
      new Notice("Open a conlang dictionary entry note to run the AI linker.");
      return;
    }

    const dictFolder = this.settings.dictionaryFolder?.trim() || "Dictionary";
    if (!isFileInDictionary(file, dictFolder)) {
      new Notice(`The AI linker can only read files inside the "${dictFolder}" folder.`);
      return;
    }

    new Notice("Scanning dictionary entries and analyzing candidate links...");

    try {
      const content = await this.app.vault.read(file);
      const cache = this.app.metadataCache.getFileCache(file);
      const age = cache?.frontmatter?.age !== undefined ? String(cache.frontmatter.age) : "unknown";

      const lexicon = await indexVaultLexicon(this);
      const suggestions = await this.aiLinkService.identifyLinks(
        file.basename,
        file.path,
        content,
        age,
        lexicon
      );

      if (this.aiLinkService.lastApiError) {
        new Notice(`AI API error (fell back to local rules): ${this.aiLinkService.lastApiError}`, 8000);
      }
      new Notice(
        `AI scan complete for "${file.basename}": ${suggestions.length} suggestion(s) found.`
      );
      new LinkVerificationModal(this.app, this, file, suggestions).open();
    } catch (err) {
      console.error("[Conlang Plugin] AI Linker failed:", err);
      new Notice(`AI Linker error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async runGlobalAiLinker(): Promise<void> {
    const progressNotice = new Notice("Scanning all dictionary entries for candidate links...", 0);

    try {
      const lexicon = await indexVaultLexicon(this);
      if (lexicon.length === 0) {
        progressNotice.hide();
        new Notice("No dictionary entries found to scan.");
        return;
      }

      await this.activateSuggestedLinksView();

      let completed = 0;
      let entriesWithSuggestions = 0;
      let totalSuggestions = 0;
      let firstApiError: string | null = null;
      const concurrency = this.settings.aiApiKey ? 5 : 20;

      const queue = [...lexicon];
      const worker = async () => {
        while (queue.length > 0) {
          const entry = queue.shift();
          if (!entry) break;

          const file = this.app.vault.getAbstractFileByPath(entry.path);
          if (file instanceof TFile) {
            const content = await this.app.vault.cachedRead(file);
            const suggestions = await this.aiLinkService.identifyLinks(
              entry.title,
              entry.path,
              content,
              entry.age,
              lexicon
            );

            if (!firstApiError && this.aiLinkService.lastApiError) {
              firstApiError = this.aiLinkService.lastApiError;
            }

            if (suggestions.length > 0) {
              this.pendingSuggestions[entry.path] = suggestions;
              entriesWithSuggestions++;
              totalSuggestions += suggestions.length;
            } else {
              delete this.pendingSuggestions[entry.path];
            }
          }

          completed++;
          if (completed % 5 === 0 || completed === lexicon.length) {
            progressNotice.setMessage(
              `Scanning dictionary entries (${completed}/${lexicon.length}) — ${totalSuggestions} suggestion(s) found...`
            );
            this.refreshSuggestedLinksView();
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(concurrency, lexicon.length) }, () => worker()));

      await this.saveSettings();
      updateEditorBanner(this);
      this.refreshSuggestedLinksView();
      progressNotice.hide();

      if (firstApiError) {
        new Notice(`AI API error (fell back to local rules): ${firstApiError}`, 10000);
      }

      if (totalSuggestions === 0) {
        const diag = this.aiLinkService.lastDiagnostic
          ? ` (${this.aiLinkService.lastDiagnostic})`
          : "";
        new Notice(`AI scan complete across ${lexicon.length} entries: 0 suggestions found.${diag}`, 8000);
      } else {
        new Notice(
          `AI scan complete: found ${totalSuggestions} suggested link(s) across ${entriesWithSuggestions} entry/entries.`
        );
      }
    } catch (err) {
      progressNotice.hide();
      console.error("[Conlang Plugin] Global AI Linker failed:", err);
      new Notice(`Global AI Linker error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async activateBrokenLinksView(): Promise<void> {
    await this.activateRightSidebarView(CONLANG_BROKEN_LINKS_VIEW, (view) => {
      if (view instanceof BrokenLinksView) view.render();
    });
  }

  refreshBrokenLinksView(): void {
    const leaves = this.app.workspace.getLeavesOfType(CONLANG_BROKEN_LINKS_VIEW);
    for (const leaf of leaves) {
      if (leaf.view instanceof BrokenLinksView) {
        leaf.view.render();
      }
    }
  }

  async activateSuggestedLinksView(): Promise<void> {
    await this.activateRightSidebarView(CONLANG_SUGGESTED_LINKS_VIEW, (view) => {
      if (view instanceof SuggestedLinksView) view.render();
    });
  }

  refreshSuggestedLinksView(): void {
    const leaves = this.app.workspace.getLeavesOfType(CONLANG_SUGGESTED_LINKS_VIEW);
    for (const leaf of leaves) {
      if (leaf.view instanceof SuggestedLinksView) {
        leaf.view.render();
      }
    }
  }

  private async activateRightSidebarView(
    viewType: string,
    onReveal: (view: unknown) => void
  ): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(viewType)[0];
    if (!leaf) {
      const rightLeaf = workspace.getRightLeaf(false);
      if (rightLeaf) {
        await rightLeaf.setViewState({
          type: viewType,
          active: true
        });
        leaf = rightLeaf;
      }
    }
    if (leaf) {
      workspace.revealLeaf(leaf);
      onReveal(leaf.view);
    }
  }

  onunload() {
    console.log("Unloading Conlang Dictionary Plugin...");
    document.querySelectorAll(".conlang-entry-toolbar").forEach((el) => el.remove());
    document.querySelectorAll(".conlang-missing-fields-warning").forEach((el) => el.remove());
  }

  async loadSettings() {
    const loadedData = await this.loadData();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loadedData?.settings);
    if (loadedData?.brokenLinks) {
      this.brokenLinksStore = loadedData.brokenLinks;
    }
    if (loadedData?.pendingSuggestions) {
      this.pendingSuggestions = loadedData.pendingSuggestions;
    }
  }

  async saveSettings() {
    await this.saveData({
      settings: this.settings,
      brokenLinks: this.brokenLinksStore,
      pendingSuggestions: this.pendingSuggestions
    });
    this.completenessStatusBar?.update();
    updateEditorBanner(this);
  }
}
