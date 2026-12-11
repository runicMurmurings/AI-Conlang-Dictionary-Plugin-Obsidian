import { EditorView, ViewPlugin, ViewUpdate, Decoration, DecorationSet, WidgetType } from "@codemirror/view";
import { RangeSetBuilder, Extension } from "@codemirror/state";
import type ConlangDictionaryPlugin from "../main";
import { isFileInDictionary } from "./scaffolder";

class SectionBadgeWidget extends WidgetType {
  constructor(public sectionName: string, public isMandatory: boolean) {
    super();
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = `conlang-section-badge ${this.isMandatory ? "conlang-section-badge-mandatory" : "conlang-section-badge-optional"}`;
    span.textContent = this.sectionName.toUpperCase();
    span.title = this.isMandatory ? `Mandatory Conlang Section: ${this.sectionName}` : `Optional Conlang Section: ${this.sectionName}`;
    return span;
  }

  eq(other: SectionBadgeWidget): boolean {
    return this.sectionName === other.sectionName && this.isMandatory === other.isMandatory;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export function buildSectionDecoratorExtension(plugin: ConlangDictionaryPlugin): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = this.computeDecorations(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.computeDecorations(update.view);
        }
      }

      computeDecorations(view: EditorView): DecorationSet {
        const activeFile = plugin.app.workspace.getActiveFile();
        if (!activeFile || !isFileInDictionary(activeFile, plugin.settings.dictionaryFolder, plugin)) {
          return Decoration.none;
        }

        const headingFields = plugin.settings.customFields.filter((f) => f.type === "heading");
        if (headingFields.length === 0) {
          return Decoration.none;
        }

        const builder = new RangeSetBuilder<Decoration>();

        for (const { from, to } of view.visibleRanges) {
          let pos = from;
          while (pos <= to) {
            const line = view.state.doc.lineAt(pos);
            const text = line.text;
            const match = text.match(/^(#{1,6}\s+)(.+)$/);
            if (match) {
              const prefixLen = match[1].length;
              const headingText = match[2].trim();
              const matchedField = headingFields.find(
                (f) => f.name.toLowerCase() === headingText.toLowerCase()
              );
              if (matchedField) {
                const widgetPos = line.from + prefixLen;
                builder.add(
                  widgetPos,
                  widgetPos,
                  Decoration.widget({
                    widget: new SectionBadgeWidget(matchedField.name, matchedField.mandatory),
                    side: 1
                  })
                );
              }
            }
            pos = line.to + 1;
          }
        }

        return builder.finish();
      }
    },
    {
      decorations: (v) => v.decorations
    }
  );
}
