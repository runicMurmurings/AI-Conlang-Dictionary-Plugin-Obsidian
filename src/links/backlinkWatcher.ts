import { TFile } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { BrokenLinkEntry } from "../types";
import { isFileInDictionary } from "../sections/scaffolder";
import { showBrokenBacklinksNotice } from "./brokenLinkNotifier";

export class BacklinkWatcher {
  plugin: ConlangDictionaryPlugin;
  private resolvedSnapshot: Record<string, Record<string, number>> = {};
  private unresolvedSnapshot: Record<string, Record<string, number>> = {};
  private headingsSnapshot: Map<string, string[]> = new Map();
  private contentSnapshot: Map<string, string> = new Map();
  private initialized = false;
  private initializing = false;

  constructor(plugin: ConlangDictionaryPlugin) {
    this.plugin = plugin;
  }

  async initializeSnapshots(): Promise<void> {
    if (this.initializing) return;
    this.initializing = true;

    try {
      this.refreshLinkSnapshots();

      const files = this.plugin.app.vault.getMarkdownFiles();
      for (const file of files) {
        await this.snapshotFile(file);
      }
      this.initialized = true;
    } finally {
      this.initializing = false;
    }
  }

  private async snapshotFile(file: TFile): Promise<void> {
    const cache = this.plugin.app.metadataCache.getFileCache(file);
    this.headingsSnapshot.set(
      file.path,
      cache?.headings?.map((h) => h.heading.trim()) ?? []
    );
    try {
      const content = await this.plugin.app.vault.cachedRead(file);
      this.contentSnapshot.set(file.path, content);
    } catch {
      // ignore read errors on init
    }

    // Also compute direct link snapshot from metadataCache if resolvedLinks isn't populated yet
    if (cache?.links && (!this.resolvedSnapshot[file.path] || Object.keys(this.resolvedSnapshot[file.path]).length === 0)) {
      const { resolved, unresolved } = this.computeLinksFromCache(file);
      if (Object.keys(resolved).length > 0) {
        this.resolvedSnapshot[file.path] = resolved;
      }
      if (Object.keys(unresolved).length > 0) {
        this.unresolvedSnapshot[file.path] = unresolved;
      }
    }
  }

  private refreshLinkSnapshots(): void {
    const resolved = this.plugin.app.metadataCache.resolvedLinks;
    this.resolvedSnapshot = {};
    for (const [src, targets] of Object.entries(resolved)) {
      this.resolvedSnapshot[src] = { ...targets };
    }

    const unresolved = this.plugin.app.metadataCache.unresolvedLinks;
    this.unresolvedSnapshot = {};
    for (const [src, targets] of Object.entries(unresolved)) {
      this.unresolvedSnapshot[src] = { ...targets };
    }
  }

  private computeLinksFromCache(file: TFile): {
    resolved: Record<string, number>;
    unresolved: Record<string, number>;
  } {
    const resolved: Record<string, number> = {};
    const unresolved: Record<string, number> = {};
    const cache = this.plugin.app.metadataCache.getFileCache(file);

    for (const link of cache?.links ?? []) {
      const filePart = link.link.split("#")[0].split("^")[0].trim();
      if (!filePart) {
        // Same-file heading/block link
        resolved[file.path] = (resolved[file.path] ?? 0) + 1;
        continue;
      }
      const dest = this.plugin.app.metadataCache.getFirstLinkpathDest(filePart, file.path);
      if (dest) {
        resolved[dest.path] = (resolved[dest.path] ?? 0) + 1;
      } else {
        unresolved[link.link] = (unresolved[link.link] ?? 0) + 1;
      }
    }

    return { resolved, unresolved };
  }

  register(): void {
    this.plugin.app.workspace.onLayoutReady(() => {
      this.initializeSnapshots();
    });

    // Keep link snapshots fresh whenever Obsidian finishes resolving metadata
    this.plugin.registerEvent(
      this.plugin.app.metadataCache.on("resolved", () => {
        if (!this.initialized) {
          this.initializeSnapshots();
        } else {
          this.refreshLinkSnapshots();
        }
      })
    );

    this.plugin.registerEvent(
      this.plugin.app.metadataCache.on("resolve", (file) => {
        if (!this.initialized || !(file instanceof TFile) || file.extension !== "md") return;
        const resolved = this.plugin.app.metadataCache.resolvedLinks[file.path];
        if (resolved) {
          this.resolvedSnapshot[file.path] = { ...resolved };
        }
        const unresolved = this.plugin.app.metadataCache.unresolvedLinks[file.path];
        if (unresolved) {
          this.unresolvedSnapshot[file.path] = { ...unresolved };
        }
      })
    );

    // Snapshot newly created markdown files
    this.plugin.registerEvent(
      this.plugin.app.vault.on("create", async (file) => {
        if (!this.initialized || !(file instanceof TFile) || file.extension !== "md") return;
        await this.snapshotFile(file);
      })
    );

    // 1. Detect broken links on file deletion (both target deletion AND source deletion)
    this.plugin.registerEvent(
      this.plugin.app.vault.on("delete", async (file) => {
        if (!this.initialized || !(file instanceof TFile) || file.extension !== "md") return;

        const deletedSnapshot = this.contentSnapshot.get(file.path);
        const createdEntries: BrokenLinkEntry[] = [];
        const deletedNoExt = file.path.replace(/\.md$/i, "");

        // A) Target deletion: other files that had resolved links TO this deleted file
        const affectedSources = new Set<string>();
        for (const [sourcePath, targets] of Object.entries(this.resolvedSnapshot)) {
          if (sourcePath !== file.path && targets[file.path] && targets[file.path] > 0) {
            affectedSources.add(sourcePath);
          }
        }
        for (const [sourcePath, targets] of Object.entries(this.plugin.app.metadataCache.resolvedLinks)) {
          if (sourcePath !== file.path && targets[file.path] && targets[file.path] > 0) {
            affectedSources.add(sourcePath);
          }
        }
        // Fallback: scan contentSnapshot in case MetadataCache already cleared resolvedLinks before this handler ran
        for (const [sourcePath, content] of this.contentSnapshot.entries()) {
          if (sourcePath === file.path) continue;
          if (this.contentContainsLinkTo(content, file.basename, deletedNoExt, file.path)) {
            affectedSources.add(sourcePath);
          }
        }

        for (const src of affectedSources) {
          createdEntries.push({
            id: `brk_del_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            sourceFile: src,
            brokenTarget: file.basename,
            linkType: "wikilink",
            detectedAt: Date.now(),
            mutation: {
              type: "target_deletion",
              description: `Target entry "${file.basename}" (${file.path}) was deleted.`,
              priorTargetFilename: file.path,
              deletedFileSnapshot: deletedSnapshot
            }
          });
        }

        // B) Source deletion: this deleted file itself had resolved outbound links to other files
        const outboundTargets = new Set<string>();
        const snapOutbound = this.resolvedSnapshot[file.path] ?? {};
        for (const [targetPath, count] of Object.entries(snapOutbound)) {
          if (targetPath !== file.path && count > 0) outboundTargets.add(targetPath);
        }
        const liveOutbound = this.plugin.app.metadataCache.resolvedLinks[file.path] ?? {};
        for (const [targetPath, count] of Object.entries(liveOutbound)) {
          if (targetPath !== file.path && count > 0) outboundTargets.add(targetPath);
        }
        if (outboundTargets.size === 0 && deletedSnapshot) {
          const wikiRegex = /\[\[([^\]]+)\]\]/g;
          let m: RegExpExecArray | null;
          while ((m = wikiRegex.exec(deletedSnapshot)) !== null) {
            const inner = m[1].split("|")[0].split("#")[0].split("^")[0].trim();
            if (!inner) continue;
            const dest = this.plugin.app.metadataCache.getFirstLinkpathDest(inner, file.path);
            if (dest && dest.path !== file.path) {
              outboundTargets.add(dest.path);
            }
          }
        }

        for (const targetPath of outboundTargets) {
          const targetBasename = targetPath.replace(/^.*\//, "").replace(/\.md$/i, "");
          createdEntries.push({
            id: `brk_sdel_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            sourceFile: file.path,
            brokenTarget: targetBasename,
            linkType: "wikilink",
            detectedAt: Date.now(),
            mutation: {
              type: "source_deletion",
              description: `Source entry "${file.basename}" (${file.path}) was deleted, removing its link to "${targetBasename}".`,
              priorTargetFilename: file.path,
              deletedFileSnapshot: deletedSnapshot
            }
          });
        }

        if (createdEntries.length > 0) {
          await this.recordBrokenEntries(createdEntries);
          showBrokenBacklinksNotice(this.plugin, createdEntries, "Deleted Entry Broke Links");
        }

        this.headingsSnapshot.delete(file.path);
        this.contentSnapshot.delete(file.path);
        delete this.resolvedSnapshot[file.path];
        delete this.unresolvedSnapshot[file.path];
        this.refreshLinkSnapshots();
      })
    );

    // 2. Detect broken backlinks on file rename
    this.plugin.registerEvent(
      this.plugin.app.vault.on("rename", (file, oldPath) => {
        if (!this.initialized || !(file instanceof TFile) || file.extension !== "md") return;

        const previouslyReferring: string[] = [];
        for (const [sourcePath, targets] of Object.entries(this.resolvedSnapshot)) {
          if (targets[oldPath] && targets[oldPath] > 0) {
            previouslyReferring.push(sourcePath);
          }
        }

        // Move snapshots to new path
        const oldHeadings = this.headingsSnapshot.get(oldPath);
        if (oldHeadings) {
          this.headingsSnapshot.set(file.path, oldHeadings);
          this.headingsSnapshot.delete(oldPath);
        }
        const oldContent = this.contentSnapshot.get(oldPath);
        if (oldContent !== undefined) {
          this.contentSnapshot.set(file.path, oldContent);
          this.contentSnapshot.delete(oldPath);
        }

        if (previouslyReferring.length === 0) {
          this.refreshLinkSnapshots();
          return;
        }

        // Wait briefly for metadataCache to process whether Obsidian auto-updated links
        setTimeout(async () => {
          const unresolved = this.plugin.app.metadataCache.unresolvedLinks;
          const oldBasename = oldPath.replace(/^.*\//, "").replace(/\.md$/i, "");
          const oldWithoutExt = oldPath.replace(/\.md$/i, "");
          const createdEntries: BrokenLinkEntry[] = [];

          for (const src of previouslyReferring) {
            const srcUnresolved = unresolved[src] ?? {};
            const brokenTargetKey = Object.keys(srcUnresolved).find(
              (k) => k === oldBasename || k === oldWithoutExt || k === oldPath
            );
            if (brokenTargetKey) {
              createdEntries.push({
                id: `brk_ren_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                sourceFile: src,
                brokenTarget: brokenTargetKey,
                linkType: "wikilink",
                detectedAt: Date.now(),
                mutation: {
                  type: "target_rename",
                  description: `Target renamed from "${oldPath}" to "${file.path}" without updating links.`,
                  priorTargetFilename: oldPath,
                  newTargetPath: file.path
                }
              });
            }
          }

          if (createdEntries.length > 0) {
            await this.recordBrokenEntries(createdEntries);
            showBrokenBacklinksNotice(this.plugin, createdEntries, "Renamed Entry Broke Backlinks");
          }

          this.refreshLinkSnapshots();
        }, 250);
      })
    );

    // 3. Detect heading drops, source link edits, and source link removals on edit
    this.plugin.registerEvent(
      this.plugin.app.metadataCache.on("changed", async (file) => {
        if (!this.initialized || !(file instanceof TFile) || file.extension !== "md") return;
        if (!isFileInDictionary(file, this.plugin.settings.dictionaryFolder, this.plugin)) return;

        const cache = this.plugin.app.metadataCache.getFileCache(file);
        const newHeadings = cache?.headings?.map((h) => h.heading.trim()) ?? [];
        const oldHeadings = this.headingsSnapshot.get(file.path) ?? [];
        const newContent = await this.plugin.app.vault.cachedRead(file);
        const oldContent = this.contentSnapshot.get(file.path) ?? "";
        const contentChanged = oldContent !== newContent;

        const createdEntries: BrokenLinkEntry[] = [];

        // A) Target-side: Check for removed headings that other entries linked to via #Heading
        const removedHeadings = oldHeadings.filter((h) => !newHeadings.includes(h));
        if (removedHeadings.length > 0) {
          for (const [sourcePath, targets] of Object.entries(this.resolvedSnapshot)) {
            if (!targets[file.path]) continue;
            const sourceFile = this.plugin.app.vault.getAbstractFileByPath(sourcePath);
            if (!(sourceFile instanceof TFile)) continue;

            const srcCache = this.plugin.app.metadataCache.getFileCache(sourceFile);
            const srcLinks = srcCache?.links ?? [];

            for (const removedH of removedHeadings) {
              const matchingLink = srcLinks.find((l) => {
                const parts = l.link.split("#");
                return (
                  parts.length > 1 &&
                  parts[1].toLowerCase() === removedH.toLowerCase() &&
                  (parts[0].toLowerCase() === file.basename.toLowerCase() ||
                    parts[0].toLowerCase() === file.path.replace(/\.md$/i, "").toLowerCase())
                );
              });

              if (matchingLink) {
                createdEntries.push({
                  id: `brk_hd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                  sourceFile: sourcePath,
                  brokenTarget: matchingLink.link,
                  linkType: "heading",
                  detectedAt: Date.now(),
                  mutation: {
                    type: "target_anchor_drop",
                    description: `Heading "#${removedH}" was removed from "${file.basename}".`,
                    priorTargetFilename: file.path,
                    priorHeadingOrAnchor: `## ${removedH}`
                  }
                });
              }
            }
          }
        }

        // B) Source-side: Check if editing `file` introduced unresolved links or removed existing resolved links
        const { resolved: currResolved, unresolved: currUnresolved } = this.computeLinksFromCache(file);
        const prevUnresolved = this.unresolvedSnapshot[file.path] ?? {};
        const prevResolved = this.resolvedSnapshot[file.path] ?? {};

        if (contentChanged) {
          const editedPriorTargets = new Set<string>();

          // B1) Newly unresolved links introduced by editing `file`
          for (const target of Object.keys(currUnresolved)) {
            if (!prevUnresolved[target]) {
              const mutation = this.inferSourceLinkEditMutation(oldContent, newContent, target);
              if (mutation?.priorSourceLinkText) {
                const inner = mutation.priorSourceLinkText
                  .replace(/^\[\[/, "")
                  .replace(/\]\]$/, "")
                  .split("|")[0]
                  .split("#")[0]
                  .trim();
                const dest = this.plugin.app.metadataCache.getFirstLinkpathDest(inner, file.path);
                if (dest) editedPriorTargets.add(dest.path);
              }
              createdEntries.push({
                id: `brk_src_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                sourceFile: file.path,
                brokenTarget: target,
                linkType: target.includes("#") ? "heading" : "wikilink",
                detectedAt: Date.now(),
                mutation
              });
            }
          }

          // B2) Previously resolved links that were removed by editing `file`
          for (const [oldTargetPath, count] of Object.entries(prevResolved)) {
            if (count <= 0 || oldTargetPath === file.path) continue;
            if (currResolved[oldTargetPath] && currResolved[oldTargetPath] > 0) continue;
            if (editedPriorTargets.has(oldTargetPath)) continue;

            // Only flag as source_link_removal if the target file still exists in the vault
            const targetStillExists = this.plugin.app.vault.getAbstractFileByPath(oldTargetPath) instanceof TFile;
            if (!targetStillExists) continue;

            const removalInfo = this.findRemovedLinkInOldContent(oldContent, oldTargetPath);
            const targetBasename = oldTargetPath.replace(/^.*\//, "").replace(/\.md$/i, "");
            const removedText = removalInfo?.linkText ?? `[[${targetBasename}]]`;

            createdEntries.push({
              id: `brk_rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              sourceFile: file.path,
              brokenTarget: targetBasename,
              linkType: removedText.includes("#") ? "heading" : "wikilink",
              detectedAt: Date.now(),
              mutation: {
                type: "source_link_removal",
                description: `Link "${removedText}" to "${targetBasename}" was removed from "${file.basename}".`,
                sourceLinkOffset: removalInfo?.offset,
                sourceLine: removalInfo?.line,
                priorSourceLinkText: removedText,
                priorTargetFilename: oldTargetPath
              }
            });
          }
        }

        if (createdEntries.length > 0) {
          await this.recordBrokenEntries(createdEntries);
          showBrokenBacklinksNotice(this.plugin, createdEntries);
        }

        this.headingsSnapshot.set(file.path, newHeadings);
        this.contentSnapshot.set(file.path, newContent);
        this.resolvedSnapshot[file.path] = currResolved;
        this.unresolvedSnapshot[file.path] = currUnresolved;
      })
    );
  }

  private findRemovedLinkInOldContent(
    oldContent: string,
    targetPath: string
  ): { linkText: string; offset: { start: number; end: number }; line: number } | null {
    const targetBasename = targetPath.replace(/^.*\//, "").replace(/\.md$/i, "");
    const targetWithoutExt = targetPath.replace(/\.md$/i, "");
    const lines = oldContent.split(/\r?\n/);

    const wikiRegex = /\[\[([^\]]+)\]\]/g;
    for (let i = 0; i < lines.length; i++) {
      wikiRegex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = wikiRegex.exec(lines[i])) !== null) {
        const inner = match[1].split("|")[0].split("#")[0].split("^")[0].trim();
        if (
          inner.toLowerCase() === targetBasename.toLowerCase() ||
          inner.toLowerCase() === targetWithoutExt.toLowerCase() ||
          inner.toLowerCase() === targetPath.toLowerCase()
        ) {
          const prefixLen = lines.slice(0, i).join("\n").length + (i > 0 ? 1 : 0);
          return {
            linkText: match[0],
            offset: {
              start: prefixLen + match.index,
              end: prefixLen + match.index + match[0].length
            },
            line: i
          };
        }
      }
    }
    return null;
  }

  private inferSourceLinkEditMutation(
    oldContent: string,
    newContent: string,
    brokenTarget: string
  ): BrokenLinkEntry["mutation"] {
    const newLines = newContent.split(/\r?\n/);
    const oldLines = oldContent.split(/\r?\n/);
    const escaped = brokenTarget.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const brokenRegex = new RegExp(`\\[\\[${escaped}(?:\\|[^\\]]*)?\\]\\]`);

    let priorLinkText: string | undefined;
    let currentBrokenText = `[[${brokenTarget}]]`;
    let offset: { start: number; end: number } | undefined;
    let lineNum: number | undefined;

    for (let i = 0; i < newLines.length; i++) {
      const m = newLines[i].match(brokenRegex);
      if (m && m.index !== undefined) {
        currentBrokenText = m[0];
        lineNum = i;
        const prefixLen = newLines.slice(0, i).join("\n").length + (i > 0 ? 1 : 0);
        offset = {
          start: prefixLen + m.index,
          end: prefixLen + m.index + m[0].length
        };

        if (i < oldLines.length) {
          const oldLinkMatch = oldLines[i].match(/\[\[[^\]]+\]\]/);
          if (oldLinkMatch && oldLinkMatch[0] !== currentBrokenText) {
            priorLinkText = oldLinkMatch[0];
          }
        }
        break;
      }
    }

    return {
      type: "source_link_edit",
      description: priorLinkText
        ? `Link "${priorLinkText}" was changed to unresolved "${currentBrokenText}".`
        : `Edit introduced unresolved link "${currentBrokenText}".`,
      sourceLinkOffset: offset,
      sourceLine: lineNum,
      priorSourceLinkText: priorLinkText,
      currentBrokenLinkText: currentBrokenText
    };
  }

  private contentContainsLinkTo(
    content: string,
    basename: string,
    pathNoExt: string,
    fullPath: string
  ): boolean {
    const wikiRegex = /\[\[([^\]]+)\]\]/g;
    let match: RegExpExecArray | null;
    const bLower = basename.toLowerCase();
    const pLower = pathNoExt.toLowerCase();
    const fLower = fullPath.toLowerCase();

    while ((match = wikiRegex.exec(content)) !== null) {
      const inner = match[1].split("|")[0].split("#")[0].split("^")[0].trim().toLowerCase();
      if (inner === bLower || inner === pLower || inner === fLower) {
        return true;
      }
    }
    return false;
  }

  private async recordBrokenEntries(entries: BrokenLinkEntry[]): Promise<void> {
    for (const entry of entries) {
      const existsIdx = this.plugin.brokenLinksStore.findIndex(
        (e) =>
          e.sourceFile === entry.sourceFile &&
          e.brokenTarget === entry.brokenTarget &&
          e.mutation?.type === entry.mutation?.type
      );
      if (existsIdx !== -1) {
        this.plugin.brokenLinksStore[existsIdx] = entry;
      } else {
        this.plugin.brokenLinksStore.push(entry);
      }
    }
    await this.plugin.saveSettings();
    this.plugin.refreshBrokenLinksView();
  }
}
