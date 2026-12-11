import { TFile } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { ConlangFieldDefinition } from "../types";

export function generateScaffold(fields: ConlangFieldDefinition[]): string {
  const frontmatterFields = fields.filter((f) => f.type === "frontmatter");
  const headingFields = fields.filter((f) => f.type === "heading");

  let content = "";

  if (frontmatterFields.length > 0) {
    content += "---\n";
    for (const field of frontmatterFields) {
      const defVal = field.defaultValue ?? "";
      content += `${field.name}: "${defVal}"\n`;
    }
    content += "---\n\n";
  }

  for (const heading of headingFields) {
    content += `## ${heading.name}\n\n`;
    if (heading.defaultValue) {
      content += `${heading.defaultValue}\n\n`;
    }
  }

  return content;
}

export function insertMissingFieldsIntoContent(
  existingContent: string,
  missingFields: ConlangFieldDefinition[],
  allFields?: ConlangFieldDefinition[]
): string {
  if (!existingContent.trim()) {
    return generateScaffold(allFields ?? missingFields);
  }

  let updatedContent = existingContent;
  const missingFrontmatter = missingFields.filter((f) => f.type === "frontmatter");
  const missingHeadings = missingFields.filter((f) => f.type === "heading");

  // Handle frontmatter
  if (missingFrontmatter.length > 0) {
    const fmRegex = /^---\r?\n([\s\S]*?)\r?\n---/;
    const match = existingContent.match(fmRegex);
    if (match) {
      let fmBody = match[1];
      for (const field of missingFrontmatter) {
        if (!new RegExp(`^${escapeRegex(field.name)}:`, "m").test(fmBody)) {
          fmBody += `\n${field.name}: "${field.defaultValue ?? ""}"`;
        }
      }
      updatedContent = updatedContent.replace(fmRegex, `---\n${fmBody.trim()}\n---`);
    } else {
      let newFm = "---\n";
      for (const field of missingFrontmatter) {
        newFm += `${field.name}: "${field.defaultValue ?? ""}"\n`;
      }
      newFm += "---\n\n";
      updatedContent = newFm + updatedContent;
    }
  }

  // Handle missing headings in proper order
  for (const heading of missingHeadings) {
    const headingRegex = new RegExp(`^#{1,6}\\s+${escapeRegex(heading.name)}\\b`, "im");
    if (!headingRegex.test(updatedContent)) {
      if (!updatedContent.endsWith("\n\n")) {
        updatedContent += updatedContent.endsWith("\n") ? "\n" : "\n\n";
      }
      updatedContent += `## ${heading.name}\n\n`;
      if (heading.defaultValue) {
        updatedContent += `${heading.defaultValue}\n\n`;
      }
    }
  }

  return updatedContent;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isFileInDictionary(file: TFile, dictionaryFolder: string, plugin?: ConlangDictionaryPlugin): boolean {
  if (!dictionaryFolder || dictionaryFolder.trim() === "" || dictionaryFolder.trim() === "/") {
    return true;
  }
  const normalizedDict = dictionaryFolder.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const normalizedPath = file.path.replace(/\\/g, "/");
  if (normalizedPath.startsWith(normalizedDict + "/") || normalizedPath === normalizedDict) {
    return true;
  }

  // Also check if the file has conlang metadata or headings
  if (plugin) {
    const cache = plugin.app.metadataCache.getFileCache(file);
    if (cache?.frontmatter && "age" in cache.frontmatter) {
      return true;
    }
    const headings = cache?.headings?.map((h) => h.heading.toLowerCase()) ?? [];
    if (headings.includes("forms") || headings.includes("definition") || headings.includes("etymology")) {
      return true;
    }
  }

  return false;
}

export function registerScaffolder(plugin: ConlangDictionaryPlugin): void {
  plugin.registerEvent(
    plugin.app.vault.on("create", async (file) => {
      if (!(file instanceof TFile) || file.extension !== "md") return;
      if (!plugin.settings.autoScaffoldNewEntries) return;
      if (!isFileInDictionary(file, plugin.settings.dictionaryFolder, plugin)) return;

      setTimeout(async () => {
        try {
          const content = await plugin.app.vault.read(file);
          if (content.trim().length === 0) {
            const scaffold = generateScaffold(plugin.settings.customFields);
            await plugin.app.vault.modify(file, scaffold);
            console.log(`[Conlang Plugin] Auto-scaffolded new entry: ${file.path}`);
          }
        } catch (err) {
          console.error(`[Conlang Plugin] Error auto-scaffolding ${file.path}:`, err);
        }
      }, 50);
    })
  );
}
