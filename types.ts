export type FieldType = 'heading' | 'frontmatter';

export interface ConlangFieldDefinition {
  id: string;
  name: string;
  type: FieldType;
  mandatory: boolean;
  defaultValue?: string;
}

export interface SuggestedLink {
  id: string;
  originalText: string;
  suggestedTarget: string;
  displayAlias: string;
  reason: string;
  line: number;
  chStart: number;
  chEnd: number;
  groupId?: string; // If part of a set of mutually exclusive alternatives
  selected?: boolean;
}

export interface ConlangPluginSettings {
  dictionaryFolder: string;
  customFields: ConlangFieldDefinition[];
  autoScaffoldNewEntries: boolean;
  aiApiKey: string;
  aiEndpoint: string;
  aiModel: string;
  notifyOnBrokenBacklinks: boolean;
}

export const DEFAULT_SETTINGS: ConlangPluginSettings = {
  dictionaryFolder: "Dictionary",
  customFields: [
    { id: "age", name: "age", type: "frontmatter", mandatory: true, defaultValue: "unknown" },
    { id: "forms", name: "Forms", type: "heading", mandatory: false, defaultValue: "" },
    { id: "definition", name: "Definition", type: "heading", mandatory: true, defaultValue: "" },
    { id: "etymology", name: "Etymology", type: "heading", mandatory: true, defaultValue: "" }
  ],
  autoScaffoldNewEntries: true,
  aiApiKey: "",
  aiEndpoint: "https://api.openai.com/v1/chat/completions",
  aiModel: "gpt-4o-mini",
  notifyOnBrokenBacklinks: true
};

export interface LexiconEntry {
  title: string;
  path: string;
  age: string;
  forms: string;
  definition: string;
  etymology: string;
  existingLinks: string[];
}

export type BreakCauseType =
  | 'source_link_edit'
  | 'source_link_removal'
  | 'source_deletion'
  | 'target_rename'
  | 'target_deletion'
  | 'target_anchor_drop';

export interface LinkBreakMutation {
  type: BreakCauseType;
  description: string;
  sourceLinkOffset?: { start: number; end: number };
  sourceLine?: number;
  priorSourceLinkText?: string;
  currentBrokenLinkText?: string;
  priorTargetFilename?: string;
  newTargetPath?: string;
  priorHeadingOrAnchor?: string;
  deletedFileSnapshot?: string;
}

export interface BrokenLinkEntry {
  id: string;
  sourceFile: string;
  brokenTarget: string;
  linkType: 'wikilink' | 'heading' | 'alias';
  detectedAt: number;
  mutation?: LinkBreakMutation;
}
