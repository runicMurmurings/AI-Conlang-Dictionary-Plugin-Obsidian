import { App, TFile } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { SuggestedLink } from "../types";
import { updateEditorBanner } from "../sections/validator";

/**
 * Formats a SuggestedLink as a wikilink whose display text defaults to the
 * target note's basename (even when suggestedTarget includes a folder path).
 */
export function formatWikiLink(item: SuggestedLink, overrideAlias?: string): string {
  const targetBasename =
    item.suggestedTarget.split("/").pop()?.replace(/\.md$/i, "") || item.suggestedTarget;
  const alias = overrideAlias?.trim() || targetBasename;
  return alias.toLowerCase() !== item.suggestedTarget.toLowerCase()
    ? `[[${item.suggestedTarget}|${alias}]]`
    : `[[${item.suggestedTarget}]]`;
}

/**
 * Renders a clickable internal link element for a suggested target note.
 * Opens the target note in a new tab without toggling surrounding labels/checkboxes.
 */
export function createSuggestionTargetLinkEl(
  app: App,
  sourcePath: string,
  parent: HTMLElement,
  target: string
): HTMLAnchorElement {
  const targetBasename = target.split("/").pop()?.replace(/\.md$/i, "") || target;
  const linkEl = parent.createEl("a", {
    text: `[[${targetBasename}]]`,
    cls: "internal-link conlang-suggestion-target-link",
    href: target
  });
  linkEl.title = `Open ${target} in a new tab`;
  linkEl.onclick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    await app.workspace.openLinkText(target, sourcePath, true);
  };
  return linkEl;
}

/**
 * Applies the given verified SuggestedLink items strictly to `file`.
 * NEVER modifies target entries.
 */
export async function applySuggestedLinksToFile(
  plugin: ConlangDictionaryPlugin,
  file: TFile,
  selected: SuggestedLink[]
): Promise<number> {
  if (selected.length === 0) return 0;

  await plugin.app.vault.process(file, (content) => {
    const lines = content.split(/\r?\n/);

    // Locate the ## Etymology section line range
    let etymStart = -1;
    let etymEnd = lines.length;
    for (let i = 0; i < lines.length; i++) {
      if (etymStart === -1) {
        if (/^#{1,6}\s+Etymology\b/i.test(lines[i])) {
          etymStart = i;
        }
      } else if (/^#{1,6}\s+/.test(lines[i])) {
        etymEnd = i;
        break;
      }
    }

    const bottomLinks: string[] = [];

    for (const item of selected) {
      const currentText = lines.join("\n");
      const alreadyLinked =
        currentText.includes(`[[${item.suggestedTarget}]]`) ||
        currentText.includes(`[[${item.suggestedTarget}|`);
      if (alreadyLinked) continue;

      const targetBasename =
        item.suggestedTarget.split("/").pop()?.replace(/\.md$/i, "") || item.suggestedTarget;

      let linkedInEtymology = false;

      if (etymStart !== -1 && targetBasename) {
        const escaped = targetBasename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const matchRegex = new RegExp(
          `(?<!\\[\\[)(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])(?![^\\[]*\\]\\])`,
          "iu"
        );

        for (let i = etymStart + 1; i < etymEnd; i++) {
          const m = matchRegex.exec(lines[i]);
          if (m && m.index !== undefined) {
            const replacement = formatWikiLink(item, m[0]);
            lines[i] =
              lines[i].slice(0, m.index) +
              replacement +
              lines[i].slice(m.index + m[0].length);
            linkedInEtymology = true;
            break;
          }
        }
      }

      if (!linkedInEtymology) {
        bottomLinks.push(`- Related: ${formatWikiLink(item, targetBasename)}`);
      }
    }

    let updated = lines.join("\n");
    if (bottomLinks.length > 0) {
      const prefix = updated.endsWith("\n") || updated.length === 0 ? "" : "\n";
      updated += `${prefix}${bottomLinks.join("\n")}\n`;
    }

    return updated;
  });

  // Remove applied items from pendingSuggestions (or clear entry if none left)
  const existing = plugin.pendingSuggestions?.[file.path];
  if (existing) {
    const appliedIds = new Set(selected.map((s) => s.id));
    const remaining = existing.filter((s) => !appliedIds.has(s.id));
    if (remaining.length === 0) {
      delete plugin.pendingSuggestions[file.path];
    } else {
      plugin.pendingSuggestions[file.path] = remaining;
    }
    await plugin.saveSettings();
  }

  updateEditorBanner(plugin);
  plugin.refreshSuggestedLinksView();
  return selected.length;
}
