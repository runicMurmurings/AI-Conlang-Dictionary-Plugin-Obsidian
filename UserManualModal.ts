import { App, Component, MarkdownRenderer, Modal } from "obsidian";
import { USER_MANUAL_MARKDOWN } from "./userManualContent";

export class UserManualModal extends Modal {
  private renderComponent: Component | null = null;

  constructor(app: App) {
    super(app);
  }

  async onOpen(): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("conlang-user-manual-modal");

    this.renderComponent = new Component();
    this.renderComponent.load();

    const bodyEl = contentEl.createDiv({ cls: "conlang-user-manual-body markdown-rendered" });
    await MarkdownRenderer.render(
      this.app,
      USER_MANUAL_MARKDOWN,
      bodyEl,
      "",
      this.renderComponent
    );

    const footer = contentEl.createDiv({ cls: "conlang-modal-footer" });
    const closeBtn = footer.createEl("button", { text: "Close", cls: "mod-cta" });
    closeBtn.onclick = () => this.close();
  }

  onClose(): void {
    this.renderComponent?.unload();
    this.renderComponent = null;
    this.contentEl.empty();
  }
}
