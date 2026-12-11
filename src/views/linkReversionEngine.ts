import { TFile, TFolder } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { BrokenLinkEntry } from "../types";
import { generateScaffold } from "../sections/scaffolder";
import { dismissBrokenLink } from "./brokenLinksStore";

export interface ReversionResult {
  success: boolean;
  message: string;
}

/**
 * Checks whether a BrokenLinkEntry has enough mutation data to be surgically reverted.
 */
export function canRevertBrokenLink(entry: BrokenLinkEntry): boolean {
  const m = entry.mutation;
  if (!m) return false;

  switch (m.type) {
    case "source_link_edit":
      return Boolean(m.priorSourceLinkText && m.currentBrokenLinkText);
    case "source_link_removal":
      return Boolean(m.priorSourceLinkText);
    case "source_deletion":
    case "target_deletion":
      return Boolean(m.priorTargetFilename);
    case "target_rename":
      return Boolean(m.priorTargetFilename && m.newTargetPath);
    case "target_anchor_drop":
      return Boolean(m.priorTargetFilename && m.priorHeadingOrAnchor);
    default:
      return false;
  }
}

/**
 * Returns a human-readable tooltip describing the exact surgical reversion action.
 */
export function getRevertTooltip(entry: BrokenLinkEntry): string {
  const m = entry.mutation;
  if (!m) return "No mutation snapshot available.";

  switch (m.type) {
    case "source_link_edit":
      return `Reverts "${m.currentBrokenLinkText}" back to "${m.priorSourceLinkText}" in ${entry.sourceFile} without affecting other edits.`;
    case "source_link_removal":
      return `Re-inserts "${m.priorSourceLinkText}" into ${entry.sourceFile} without affecting other edits.`;
    case "source_deletion":
      return `Recreates deleted source entry "${m.priorTargetFilename}" from its saved snapshot.`;
    case "target_deletion":
      return `Recreates deleted target entry "${m.priorTargetFilename}" from its saved snapshot.`;
    case "target_rename":
      return `Renames "${m.newTargetPath}" back to "${m.priorTargetFilename}" without altering file contents.`;
    case "target_anchor_drop":
      return `Re-inserts "${m.priorHeadingOrAnchor}" into "${m.priorTargetFilename}" without altering other edits.`;
    default:
      return "Revert the change that broke this link.";
  }
}

/**
 * Surgically reverts ONLY the specific mutation that broke the given link,
 * without rewinding vault history or affecting unrelated edits.
 */
export async function revertBrokenLink(
  plugin: ConlangDictionaryPlugin,
  entry: BrokenLinkEntry
): Promise<ReversionResult> {
  const m = entry.mutation;
  if (!m) {
    return { success: false, message: "No mutation snapshot recorded for this broken link." };
  }

  try {
    switch (m.type) {
      case "source_link_edit": {
        const srcFile = plugin.app.vault.getAbstractFileByPath(entry.sourceFile);
        if (!(srcFile instanceof TFile)) {
          return { success: false, message: `Source file "${entry.sourceFile}" no longer exists.` };
        }
        if (!m.priorSourceLinkText || !m.currentBrokenLinkText) {
          return { success: false, message: "Missing prior link text snapshot for reversion." };
        }

        const prior = m.priorSourceLinkText;
        const current = m.currentBrokenLinkText;
        let replaced = false;

        await plugin.app.vault.process(srcFile, (content) => {
          // Try exact offset first if it still matches
          if (m.sourceLinkOffset) {
            const { start, end } = m.sourceLinkOffset;
            if (content.slice(start, end) === current) {
              replaced = true;
              return content.slice(0, start) + prior + content.slice(end);
            }
          }
          // Fallback: replace the first occurrence of the broken link text
          const idx = content.indexOf(current);
          if (idx !== -1) {
            replaced = true;
            return content.slice(0, idx) + prior + content.slice(idx + current.length);
          }
          return content;
        });

        if (!replaced) {
          return { success: false, message: `Could not locate "${current}" in "${entry.sourceFile}".` };
        }

        await dismissBrokenLink(plugin, entry.id);
        return { success: true, message: `Reverted "${current}" back to "${prior}" in ${srcFile.basename}.` };
      }

      case "source_link_removal": {
        const srcFile = plugin.app.vault.getAbstractFileByPath(entry.sourceFile);
        if (!(srcFile instanceof TFile)) {
          return { success: false, message: `Source file "${entry.sourceFile}" no longer exists.` };
        }
        if (!m.priorSourceLinkText) {
          return { success: false, message: "Missing prior link text snapshot." };
        }

        const prior = m.priorSourceLinkText;

        await plugin.app.vault.process(srcFile, (content) => {
          // If the exact link already exists, don't duplicate it
          if (content.includes(prior)) return content;

          const lines = content.split(/\r?\n/);
          if (m.sourceLine !== undefined && m.sourceLine >= 0 && m.sourceLine < lines.length) {
            const targetLine = lines[m.sourceLine];
            // If line is empty or whitespace, put the link there; otherwise append to that line
            if (targetLine.trim() === "") {
              lines[m.sourceLine] = prior;
            } else {
              lines[m.sourceLine] = `${targetLine} ${prior}`;
            }
            return lines.join("\n");
          }

          // Fallback: append under ## Etymology or at end of file
          const etymIdx = lines.findIndex((l) => /^#{1,6}\s+etymology\b/i.test(l.trim()));
          if (etymIdx !== -1) {
            lines.splice(etymIdx + 1, 0, `- Related: ${prior}`);
            return lines.join("\n");
          }

          return `${content.trimEnd()}\n\n- Related: ${prior}\n`;
        });

        await dismissBrokenLink(plugin, entry.id);
        return { success: true, message: `Restored "${prior}" in ${srcFile.basename}.` };
      }

      case "source_deletion":
      case "target_deletion": {
        const restorePath = m.priorTargetFilename;
        if (!restorePath) {
          return { success: false, message: "Missing original file path for restoration." };
        }

        const existing = plugin.app.vault.getAbstractFileByPath(restorePath);
        if (existing instanceof TFile) {
          await dismissBrokenLink(plugin, entry.id);
          return { success: true, message: `"${restorePath}" already exists.` };
        }

        await ensureParentFoldersExist(plugin, restorePath);
        const contentToWrite = m.deletedFileSnapshot ?? generateScaffold(plugin.settings.customFields);
        await plugin.app.vault.create(restorePath, contentToWrite);

        // Dismiss all entries that were waiting on this deleted file
        const matchingIds = plugin.brokenLinksStore
          .filter(
            (e) =>
              (e.mutation?.type === "target_deletion" || e.mutation?.type === "source_deletion") &&
              e.mutation?.priorTargetFilename === restorePath
          )
          .map((e) => e.id);

        for (const id of matchingIds) {
          await dismissBrokenLink(plugin, id);
        }

        return { success: true, message: `Recreated deleted entry "${restorePath}".` };
      }

      case "target_rename": {
        if (!m.priorTargetFilename || !m.newTargetPath) {
          return { success: false, message: "Missing rename path information for reversion." };
        }

        const currentFile = plugin.app.vault.getAbstractFileByPath(m.newTargetPath);
        if (!(currentFile instanceof TFile)) {
          return { success: false, message: `Renamed file "${m.newTargetPath}" could not be found.` };
        }

        await ensureParentFoldersExist(plugin, m.priorTargetFilename);
        await plugin.app.fileManager.renameFile(currentFile, m.priorTargetFilename);

        const matchingIds = plugin.brokenLinksStore
          .filter(
            (e) =>
              e.mutation?.type === "target_rename" &&
              e.mutation?.priorTargetFilename === m.priorTargetFilename
          )
          .map((e) => e.id);

        for (const id of matchingIds) {
          await dismissBrokenLink(plugin, id);
        }

        return {
          success: true,
          message: `Renamed "${m.newTargetPath}" back to "${m.priorTargetFilename}".`
        };
      }

      case "target_anchor_drop": {
        if (!m.priorTargetFilename || !m.priorHeadingOrAnchor) {
          return { success: false, message: "Missing heading snapshot for reversion." };
        }

        const targetFile = plugin.app.vault.getAbstractFileByPath(m.priorTargetFilename);
        if (!(targetFile instanceof TFile)) {
          return { success: false, message: `Target file "${m.priorTargetFilename}" no longer exists.` };
        }

        const headingLine = m.priorHeadingOrAnchor;
        await plugin.app.vault.process(targetFile, (content) => {
          const headingName = headingLine.replace(/^#+\s*/, "").trim();
          const alreadyHas = content
            .split(/\r?\n/)
            .some((l) => l.trim().replace(/^#+\s*/, "").toLowerCase() === headingName.toLowerCase() && /^#{1,6}\s+/.test(l.trim()));
          if (alreadyHas) return content;

          return `${content.trimEnd()}\n\n${headingLine}\n`;
        });

        await dismissBrokenLink(plugin, entry.id);
        return {
          success: true,
          message: `Restored heading "${headingLine}" in ${targetFile.basename}.`
        };
      }

      default:
        return { success: false, message: "Unsupported break cause type." };
    }
  } catch (err) {
    console.error("[Conlang Plugin] Reversion failed:", err);
    return {
      success: false,
      message: `Reversion error: ${err instanceof Error ? err.message : String(err)}`
    };
  }
}

async function ensureParentFoldersExist(plugin: ConlangDictionaryPlugin, filePath: string): Promise<void> {
  const parts = filePath.split("/");
  if (parts.length <= 1) return;

  let currentPath = "";
  for (let i = 0; i < parts.length - 1; i++) {
    currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
    const existing = plugin.app.vault.getAbstractFileByPath(currentPath);
    if (!existing) {
      await plugin.app.vault.createFolder(currentPath);
    } else if (!(existing instanceof TFolder)) {
      throw new Error(`Path segment "${currentPath}" is not a folder.`);
    }
  }
}
