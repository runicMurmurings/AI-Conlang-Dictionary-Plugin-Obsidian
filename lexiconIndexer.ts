import type ConlangDictionaryPlugin from "../main";
import { LexiconEntry } from "../types";
import { isFileInDictionary } from "../sections/scaffolder";

export function extractSectionText(content: string, headingName: string): string {
  const lines = content.split(/\r?\n/);
  const headingRegex = new RegExp(`^#{1,6}\\s+${escapeRegex(headingName)}\\b`, "i");
  let capturing = false;
  const captured: string[] = [];

  for (const line of lines) {
    if (!capturing) {
      if (headingRegex.test(line)) {
        capturing = true;
      }
      continue;
    }

    if (/^#{1,6}\s+/.test(line)) {
      break;
    }
    captured.push(line);
  }

  return captured.join("\n").trim();
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function indexVaultLexicon(plugin: ConlangDictionaryPlugin): Promise<LexiconEntry[]> {
  const files = plugin.app.vault.getMarkdownFiles();
  const entries: LexiconEntry[] = [];

  const dictFolder = plugin.settings.dictionaryFolder?.trim() || "Dictionary";
  for (const file of files) {
    // Strictly restrict AI visibility to files inside the configured Dictionary folder
    if (!isFileInDictionary(file, dictFolder)) {
      continue;
    }

    try {
      const content = await plugin.app.vault.read(file);
      const cache = plugin.app.metadataCache.getFileCache(file);

      const age = cache?.frontmatter?.age !== undefined
        ? String(cache.frontmatter.age).trim()
        : "unknown";

      const forms = extractSectionText(content, "Forms") || extractSectionText(content, "Form");
      const definition = extractSectionText(content, "Definition");
      const etymology = extractSectionText(content, "Etymology");

      const existingLinks = (cache?.links ?? []).map((l) => l.link);

      entries.push({
        title: file.basename,
        path: file.path,
        age,
        forms,
        definition,
        etymology,
        existingLinks
      });
    } catch (err) {
      console.error(`[Conlang Plugin] Error indexing ${file.path}:`, err);
    }
  }

  return entries;
}
