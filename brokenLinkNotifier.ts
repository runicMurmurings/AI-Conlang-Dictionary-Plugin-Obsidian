import { Notice } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { BrokenLinkEntry } from "../types";

export function showBrokenBacklinksNotice(
  plugin: ConlangDictionaryPlugin,
  entries: BrokenLinkEntry[],
  summaryTitle = "Broken Conlang Backlinks Detected"
): Notice | null {
  if (!plugin.settings.notifyOnBrokenBacklinks || entries.length === 0) {
    return null;
  }

  const fragment = document.createDocumentFragment();
  const container = fragment.createDiv({ cls: "conlang-persistent-notice" });

  const header = container.createDiv({ cls: "conlang-notice-header" });
  header.setText(`⚠️ ${summaryTitle} (${entries.length})`);

  const body = container.createDiv({ cls: "conlang-notice-body" });
  const maxShow = 5;
  const shown = entries.slice(0, maxShow);

  const listEl = body.createEl("ul", { cls: "conlang-notice-list" });
  for (const entry of shown) {
    const li = listEl.createEl("li");
    const desc = entry.mutation?.description ? ` — ${entry.mutation.description}` : "";
    li.setText(`${entry.sourceFile} → [[${entry.brokenTarget}]]${desc}`);
  }

  if (entries.length > maxShow) {
    body.createEl("div", {
      text: `...and ${entries.length - maxShow} more.`,
      cls: "conlang-notice-more"
    });
  }

  const hint = body.createEl("div", {
    text: "This notice will remain open until you manually dismiss it.",
    cls: "conlang-notice-hint"
  });
  hint.style.fontSize = "0.78rem";
  hint.style.marginTop = "4px";
  hint.style.opacity = "0.8";

  const actions = container.createDiv({ cls: "conlang-notice-actions" });

  // duration = 0 ensures the Notice NEVER closes on a timer and must be manually closed
  const notice = new Notice(fragment, 0);

  const dismissBtn = actions.createEl("button", {
    text: "× Dismiss",
    cls: "conlang-notice-btn mod-cta"
  });
  dismissBtn.onclick = (e) => {
    e.stopPropagation();
    notice.hide();
  };

  const openViewBtn = actions.createEl("button", {
    text: "View Broken Links",
    cls: "conlang-notice-btn"
  });
  openViewBtn.onclick = (e) => {
    e.stopPropagation();
    plugin.activateBrokenLinksView();
  };

  return notice;
}
