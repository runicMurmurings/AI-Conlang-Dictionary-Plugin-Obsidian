import { TFile } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { BrokenLinkEntry } from "../types";
import { isFileInDictionary } from "../sections/scaffolder";

/**
 * Combines dynamically tracked broken link events (with surgical mutation snapshots)
 * with static unresolved links currently reported by Obsidian's metadataCache.
 */
export function getCombinedBrokenLinks(plugin: ConlangDictionaryPlugin): BrokenLinkEntry[] {
  const results: BrokenLinkEntry[] = [...plugin.brokenLinksStore];
  const seenKeys = new Set<string>(
    results.map((e) => `${e.sourceFile}::${e.brokenTarget}`)
  );

  const unresolved = plugin.app.metadataCache.unresolvedLinks;
  for (const [sourcePath, targets] of Object.entries(unresolved)) {
    const file = plugin.app.vault.getAbstractFileByPath(sourcePath);
    if (!(file instanceof TFile)) continue;
    if (!isFileInDictionary(file, plugin.settings.dictionaryFolder, plugin)) continue;

    for (const [target, count] of Object.entries(targets)) {
      if (count <= 0) continue;
      const key = `${sourcePath}::${target}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      results.push({
        id: `static_${sourcePath}_${target}`,
        sourceFile: sourcePath,
        brokenTarget: target,
        linkType: target.includes("#") ? "heading" : "wikilink",
        detectedAt: 0
      });
    }
  }

  // Sort most recently detected first, then static entries alphabetically
  results.sort((a, b) => {
    if (a.detectedAt !== b.detectedAt) return b.detectedAt - a.detectedAt;
    return a.sourceFile.localeCompare(b.sourceFile);
  });

  return results;
}

/**
 * Removes a broken link entry from the persistent store.
 */
export async function dismissBrokenLink(
  plugin: ConlangDictionaryPlugin,
  entryId: string
): Promise<void> {
  const before = plugin.brokenLinksStore.length;
  plugin.brokenLinksStore = plugin.brokenLinksStore.filter((e) => e.id !== entryId);
  if (plugin.brokenLinksStore.length !== before) {
    await plugin.saveSettings();
    plugin.refreshBrokenLinksView();
  }
}

/**
 * Scans the vault and prunes dynamic entries whose broken links have since been resolved
 * (except source_deletion / source_link_removal where the target note still exists,
 *  until the user reverts or dismisses them).
 */
export async function rescanAndPruneBrokenLinks(
  plugin: ConlangDictionaryPlugin
): Promise<BrokenLinkEntry[]> {
  const unresolved = plugin.app.metadataCache.unresolvedLinks;
  const kept: BrokenLinkEntry[] = [];

  for (const entry of plugin.brokenLinksStore) {
    const type = entry.mutation?.type;
    if (type === "source_deletion" || type === "source_link_removal") {
      // Check if source_deletion was manually restored or source_link_removal link was manually re-added
      if (type === "source_deletion") {
        const exists = plugin.app.vault.getAbstractFileByPath(entry.sourceFile) instanceof TFile;
        if (exists) continue;
      } else if (type === "source_link_removal") {
        const srcFile = plugin.app.vault.getAbstractFileByPath(entry.sourceFile);
        const targetPath = entry.mutation?.priorTargetFilename;
        if (srcFile instanceof TFile && targetPath) {
          const resolved = plugin.app.metadataCache.resolvedLinks[srcFile.path] ?? {};
          if (resolved[targetPath] && resolved[targetPath] > 0) continue;
        }
      }
      kept.push(entry);
      continue;
    }

    if (type === "target_anchor_drop") {
      // Keep until heading is restored or entry dismissed
      const targetPath = entry.mutation?.priorTargetFilename;
      const headingRaw = entry.mutation?.priorHeadingOrAnchor?.replace(/^#+\s*/, "").trim();
      if (targetPath && headingRaw) {
        const tFile = plugin.app.vault.getAbstractFileByPath(targetPath);
        if (tFile instanceof TFile) {
          const cache = plugin.app.metadataCache.getFileCache(tFile);
          const hasHeading = cache?.headings?.some(
            (h) => h.heading.trim().toLowerCase() === headingRaw.toLowerCase()
          );
          if (hasHeading) continue;
        }
      }
      kept.push(entry);
      continue;
    }

    // For target_deletion, target_rename, source_link_edit: check if still unresolved
    const srcUnresolved = unresolved[entry.sourceFile] ?? {};
    if (srcUnresolved[entry.brokenTarget] && srcUnresolved[entry.brokenTarget] > 0) {
      kept.push(entry);
    } else {
      // Also check if sourceFile still exists; if target_deletion target still doesn't exist, keep if link is unresolved
      const srcFile = plugin.app.vault.getAbstractFileByPath(entry.sourceFile);
      if (!(srcFile instanceof TFile)) {
        continue;
      }
    }
  }

  if (kept.length !== plugin.brokenLinksStore.length) {
    plugin.brokenLinksStore = kept;
    await plugin.saveSettings();
  }

  return getCombinedBrokenLinks(plugin);
}
