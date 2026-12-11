import { requestUrl } from "obsidian";
import type ConlangDictionaryPlugin from "../main";
import { LexiconEntry, SuggestedLink } from "../types";

export function isEtymologyUnknown(etymologyText: string): boolean {
  if (!etymologyText || etymologyText.trim().length === 0) return true;
  const cleaned = etymologyText.trim().toLowerCase().replace(/[.\-_]/g, "");
  return [
    "unknown",
    "undecided",
    "?",
    "none",
    "tbd",
    "na",
    "n/a",
    "not decided",
    "unclear",
    "unattested"
  ].includes(cleaned);
}

const AGE_CHRONOLOGY: Record<string, number> = {
  proto: 10,
  archaic: 20,
  ancient: 30,
  old: 40,
  early: 45,
  classical: 50,
  middle: 60,
  modern: 70,
  late: 80,
  contemporary: 90
};

export function compareAges(sourceAgeStr: string, targetAgeStr: string): 'source_is_newer' | 'source_is_older' | 'same' | 'unknown' {
  const s = sourceAgeStr.trim().toLowerCase();
  const t = targetAgeStr.trim().toLowerCase();

  if (s === "unknown" || t === "unknown" || !s || !t) {
    return 'unknown';
  }

  const sNum = parseFloat(s.replace(/[^0-9.-]/g, ""));
  const tNum = parseFloat(t.replace(/[^0-9.-]/g, ""));
  if (!isNaN(sNum) && !isNaN(tNum)) {
    if (sNum > tNum) return 'source_is_newer';
    if (sNum < tNum) return 'source_is_older';
    return 'same';
  }

  let sEraScore = -1;
  let tEraScore = -1;

  for (const [era, score] of Object.entries(AGE_CHRONOLOGY)) {
    if (s.includes(era)) sEraScore = score;
    if (t.includes(era)) tEraScore = score;
  }

  if (sEraScore !== -1 && tEraScore !== -1) {
    if (sEraScore > tEraScore) return 'source_is_newer';
    if (sEraScore < tEraScore) return 'source_is_older';
    return 'same';
  }

  return 'unknown';
}

export function buildSystemPrompt(): string {
  return `You are an expert linguistic assistant analyzing notes in a constructed language (conlang) dictionary.
Your task is to identify and construct wikilinks ([[TargetEntry|alias]] or [[TargetEntry]]) in the active entry pointing to other dictionary entries that likely should be linked, following strict linguistic rules.

CRITICAL CONLANG LINKING RULES:
1. CHRONOLOGY / AGE RULE:
   - Entries with more recent (younger) ages link to older entries (e.g. derived or inflected words link to ancestral/base roots), but NOT generally the other way around.
   - If an entry is older than a target candidate, do not generate a link to that candidate.

2. COMPOSITE / ASSEMBLED ENTRIES:
   - Entries may be assembled from several other entries (e.g., compounds, root + affix(es), such as "kelan" + "i" -> "kelani", or "*kel-" + "*-an" -> "kelan").
   - A composite entry must be related to ALL of its constituent entries. Suggest links to every plausible constituent entry, and do NOT treat different constituent morphemes of the same word as mutually exclusive.

3. FORM & DEFINITION COMMONALITY (APPROXIMATE MATCHING):
   - For a link to be plausible, there should be some commonality in BOTH:
     a) The FORMS of the words (shared root, prefix/suffix, constituent morpheme, inflections like singular/plural, consonant skeleton, or sound correspondences).
     b) The DEFINITIONS of the words (shared semantic domain, related or derived meanings, grammatical inflection like "plural of X", or glosses in the Etymology).
   - Meaning correspondences, like sound correspondences, do NOT have to be exact — partial semantic overlap, grammatical inflections, or metaphorical extensions are valid.
   - Because the user performs final verification, it is better to slightly oversuggest plausible candidates than to severely undersuggest.

4. EXACT FORM-MATCHES:
   - Obsidian automatically suggests exact form matches. Take these into account immediately, but DO NOT assume them to be correct without verifying semantic and etymological plausibility.

5. ETYMOLOGY VERIFICATION:
   - Always check the entry's Etymology section to verify that a supposed link is genuine.
   - IF THE ETYMOLOGY IS SPECIFIED AS "unknown", "undecided", "?", "none", or similar:
     The user has NOT decided on an etymology, and NO etymological link should be generated.

6. MUTUALLY EXCLUSIVE CANDIDATES:
   - Only if there are multiple plausible but mutually exclusive links for the SAME morpheme/span (e.g. word could derive from Root A OR Root B, but not both), give them the SAME non-empty "groupId" (e.g. "group_1") so the user can choose among them.
   - For independent or additive constituent links, leave "groupId" empty or undefined.

OUTPUT FORMAT:
Respond with ONLY valid JSON (no markdown prose). Return either a JSON object {"suggestions": [...]} or a JSON array [...] where each item has:
{
  "originalText": "exact substring in the active note to turn into a link (or empty string if adding a Related link)",
  "suggestedTarget": "TargetEntryName (or relative path without .md if duplicate filenames exist)",
  "displayAlias": "alias to display (default to TargetEntryName)",
  "reason": "Detailed linguistic justification explaining age relationship, form commonality, and definition commonality",
  "line": -1,
  "chStart": 0,
  "chEnd": 0,
  "groupId": "optional_group_id_if_mutually_exclusive"
}
Set "line" to the 0-based line number where "originalText" appears (or -1 to add an entry-level Related link).
If no plausible links exist, return {"suggestions": []}.`;
}

const SEMANTIC_CLUSTERS: string[][] = [
  ["water", "river", "stream", "fluid", "liquid", "flow", "spill", "pour", "sea", "ocean", "lake", "rain", "wet"],
  ["fire", "flame", "burn", "heat", "hot", "ash", "smoke", "ember"],
  ["earth", "ground", "soil", "land", "stone", "rock", "mountain", "hill", "peak"],
  ["wind", "air", "breath", "breeze", "sky", "cloud"],
  ["speak", "speech", "word", "say", "talk", "voice", "language", "tongue"],
  ["go", "walk", "run", "move", "movement", "travel", "come", "path", "road"],
  ["see", "look", "eye", "watch", "vision", "sight", "light", "bright"],
  ["person", "human", "people", "man", "woman", "child", "folk", "one"],
  ["plural", "collective", "many", "group", "several"]
];

export class AiLinkService {
  plugin: ConlangDictionaryPlugin;
  lastDiagnostic: string = "";
  lastApiError: string | null = null;

  constructor(plugin: ConlangDictionaryPlugin) {
    this.plugin = plugin;
  }

  async identifyLinks(
    activeNoteTitle: string,
    activeNotePath: string,
    activeNoteContent: string,
    activeNoteAge: string,
    lexicon: LexiconEntry[]
  ): Promise<SuggestedLink[]> {
    this.lastApiError = null;
    const lines = activeNoteContent.split(/\r?\n/);
    const etymSection = this.extractSectionFromLines(lines, "Etymology");
    const etymIsUnknown = isEtymologyUnknown(etymSection);

    // Filter out only the exact active file by path (NOT by title, so Proto/kel.md is kept when analyzing kel.md)
    const otherEntries = lexicon.filter((e) => e.path !== activeNotePath);
    if (otherEntries.length === 0) {
      this.lastDiagnostic = `Scanned ${lexicon.length} lexicon entry(ies); no other entries to compare against.`;
      return [];
    }

    if (this.plugin.settings.aiApiKey && this.plugin.settings.aiEndpoint) {
      try {
        const llmResults = await this.queryLlm(
          activeNoteTitle,
          activeNotePath,
          activeNoteContent,
          activeNoteAge,
          etymSection,
          etymIsUnknown,
          otherEntries
        );
        this.lastDiagnostic = `AI API (${this.plugin.settings.aiModel || "default"}) analyzed ${otherEntries.length} candidates and returned ${llmResults.length} suggestion(s).`;
        console.log(`[Conlang AI Linker] ${this.lastDiagnostic}`, llmResults);
        return llmResults;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.lastApiError = errMsg;
        console.warn("[Conlang AI Linker] LLM query failed, falling back to rule engine:", err);
        this.lastDiagnostic = `LLM error (${errMsg}); used local rule engine across ${otherEntries.length} candidates.`;
      }
    } else {
      this.lastDiagnostic = `No API key configured; used local rule engine across ${otherEntries.length} dictionary candidates.`;
    }

    const ruleResults = this.ruleBasedIdentification(
      activeNoteTitle,
      activeNotePath,
      activeNoteContent,
      activeNoteAge,
      etymSection,
      etymIsUnknown,
      otherEntries,
      lexicon
    );
    console.log(`[Conlang AI Linker] ${this.lastDiagnostic} Suggestions:`, ruleResults);
    return ruleResults;
  }

  private extractSectionFromLines(lines: string[], headingName: string): string {
    let capturing = false;
    const result: string[] = [];
    const headingRegex = new RegExp(`^#{1,6}\\s+${headingName}\\b`, "i");

    for (const line of lines) {
      if (headingRegex.test(line)) {
        capturing = true;
        continue;
      }
      if (capturing) {
        if (/^#{1,6}\s+/.test(line)) {
          break;
        }
        result.push(line);
      }
    }
    return result.join("\n").trim();
  }

  private async queryLlm(
    title: string,
    path: string,
    content: string,
    age: string,
    etymology: string,
    etymIsUnknown: boolean,
    candidates: LexiconEntry[]
  ): Promise<SuggestedLink[]> {
    const candidateSummary = candidates.map((c) => ({
      title: c.title,
      path: c.path,
      age: c.age,
      forms: c.forms,
      definition: c.definition,
      etymology: c.etymology
    }));

    const userPrompt = `ACTIVE ENTRY TO ANALYZE:
Title: ${title}
Path: ${path}
Age: ${age}
Etymology is unknown: ${etymIsUnknown}
Content:
${content}

AVAILABLE DICTIONARY CANDIDATES IN VAULT (${candidates.length} entries):
${JSON.stringify(candidateSummary, null, 2)}
`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${this.plugin.settings.aiApiKey}`
    };

    const modelName = this.plugin.settings.aiModel || "gpt-4o-mini";
    const supportsCustomTemp = !/^(gpt-5|o1|o3|o4)\b/i.test(modelName);

    const buildPayload = (includeTemp: boolean): Record<string, unknown> => {
      const p: Record<string, unknown> = {
        model: modelName,
        messages: [
          { role: "system", content: buildSystemPrompt() },
          { role: "user", content: userPrompt }
        ]
      };
      if (includeTemp) {
        p.temperature = 0.2;
      }
      return p;
    };

    let response = await requestUrl({
      url: this.plugin.settings.aiEndpoint,
      method: "POST",
      headers,
      body: JSON.stringify(buildPayload(supportsCustomTemp)),
      throw: false
    });

    // Retry once without `temperature` if the provider/model rejects custom temperature
    if (
      response.status === 400 &&
      supportsCustomTemp &&
      /temperature/i.test(response.text || "")
    ) {
      response = await requestUrl({
        url: this.plugin.settings.aiEndpoint,
        method: "POST",
        headers,
        body: JSON.stringify(buildPayload(false)),
        throw: false
      });
    }

    if (response.status < 200 || response.status >= 300) {
      const apiErrMsg = response.json?.error?.message || response.text || `HTTP ${response.status}`;
      throw new Error(`AI API (${response.status}): ${apiErrMsg}`);
    }

    const jsonResp = response.json;

    // Immediately delete any server-side conversation/response record once feedback is received
    await this.deleteRemoteConversation(jsonResp, headers);

    const rawContent = this.extractTextFromLlmResponse(jsonResp);
    const parsed = this.parseSuggestionItems(rawContent);
    const contentLines = content.split(/\r?\n/);

    const results: SuggestedLink[] = [];
    for (let idx = 0; idx < parsed.length; idx++) {
      const item = parsed[idx];
      if (!item || typeof item !== "object") continue;

      const rawTarget = String(item.suggestedTarget || "")
        .replace(/^\[\[/, "")
        .replace(/\]\]$/, "")
        .split("|")[0]
        .replace(/\.md$/i, "")
        .trim();
      if (!rawTarget) continue;

      const targetBasename = rawTarget.split("/").pop() || rawTarget;
      const originalText = String(item.originalText || "").trim();

      // Resolve exact inline span in `content` rather than trusting LLM character offsets
      let line = Number.isInteger(Number(item.line)) ? Number(item.line) : -1;
      let chStart = Number(item.chStart ?? 0);
      let chEnd = Number(item.chEnd ?? 0);

      const resolvedSpan = this.resolveSpanInContent(contentLines, originalText, line, chStart, chEnd);
      line = resolvedSpan.line;
      chStart = resolvedSpan.chStart;
      chEnd = resolvedSpan.chEnd;

      const rawAlias = String(item.displayAlias || "").trim();
      const displayAlias = rawAlias || (line >= 0 && originalText ? originalText : targetBasename);

      results.push({
        id: `ai_${idx}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        originalText: originalText || targetBasename,
        suggestedTarget: rawTarget,
        displayAlias,
        reason: String(item.reason || `AI-identified relation to "${targetBasename}".`),
        line,
        chStart,
        chEnd,
        groupId: item.groupId ? String(item.groupId) : undefined,
        selected: true
      });
    }

    return results;
  }

  private extractTextFromLlmResponse(jsonResp: any): string {
    if (!jsonResp) return "[]";

    // 1. OpenAI Chat Completions (string or content-part array)
    const choiceContent = jsonResp.choices?.[0]?.message?.content;
    if (typeof choiceContent === "string") return choiceContent;
    if (Array.isArray(choiceContent)) {
      const joined = choiceContent
        .map((p: any) => (typeof p === "string" ? p : p?.text ?? ""))
        .join("");
      if (joined.trim()) return joined;
    }

    // 2. OpenAI Responses API
    if (typeof jsonResp.output_text === "string" && jsonResp.output_text.trim()) {
      return jsonResp.output_text;
    }
    if (Array.isArray(jsonResp.output)) {
      const texts: string[] = [];
      for (const outItem of jsonResp.output) {
        if (Array.isArray(outItem?.content)) {
          for (const part of outItem.content) {
            if (typeof part?.text === "string") texts.push(part.text);
          }
        }
      }
      if (texts.length > 0) return texts.join("\n");
    }

    // 3. Anthropic Messages API
    if (Array.isArray(jsonResp.content)) {
      const joined = jsonResp.content
        .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
        .join("");
      if (joined.trim()) return joined;
    }

    // 4. Google Gemini generateContent API
    const geminiParts = jsonResp.candidates?.[0]?.content?.parts;
    if (Array.isArray(geminiParts)) {
      const joined = geminiParts
        .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
        .join("");
      if (joined.trim()) return joined;
    }

    return "[]";
  }

  private parseSuggestionItems(rawContent: string): any[] {
    const cleaned = rawContent.replace(/```json\s*|```\s*/gi, "").trim();
    if (!cleaned) return [];

    const tryParse = (text: string): any | null => {
      try {
        return JSON.parse(text);
      } catch {
        return null;
      }
    };

    let parsed = tryParse(cleaned);
    if (!parsed) {
      // Extract first JSON object or array if surrounded by prose
      const arrMatch = cleaned.match(/\[[\s\S]*\]/);
      const objMatch = cleaned.match(/\{[\s\S]*\}/);
      if (objMatch && (!arrMatch || (objMatch.index ?? 0) < (arrMatch.index ?? 0))) {
        parsed = tryParse(objMatch[0]);
      }
      if (!parsed && arrMatch) {
        parsed = tryParse(arrMatch[0]);
      }
    }

    if (!parsed) {
      throw new Error("Could not parse JSON suggestions from AI API response.");
    }

    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed.suggestions)) return parsed.suggestions;
    if (Array.isArray(parsed.links)) return parsed.links;
    if (Array.isArray(parsed.results)) return parsed.results;
    return [];
  }

  private resolveSpanInContent(
    lines: string[],
    originalText: string,
    suggestedLine: number,
    chStart: number,
    chEnd: number
  ): { line: number; chStart: number; chEnd: number } {
    if (!originalText) {
      return { line: -1, chStart: 0, chEnd: 0 };
    }

    // 1. Verify if LLM's suggested line/offsets already match verbatim
    if (
      suggestedLine >= 0 &&
      suggestedLine < lines.length &&
      chStart >= 0 &&
      chEnd > chStart &&
      chEnd <= lines[suggestedLine].length &&
      lines[suggestedLine].slice(chStart, chEnd).toLowerCase() === originalText.toLowerCase()
    ) {
      return { line: suggestedLine, chStart, chEnd };
    }

    // 2. Search lines (skipping frontmatter and headings) for an unlinked Unicode/IPA match
    const escaped = originalText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?<!\\[\\[)(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])(?![^\\[]*\\]\\])`, "iu");
    let inFrontmatter = false;

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (i === 0 && l.trim() === "---") {
        inFrontmatter = true;
        continue;
      }
      if (inFrontmatter) {
        if (l.trim() === "---") inFrontmatter = false;
        continue;
      }
      if (/^#{1,6}\s+/.test(l)) continue;

      const m = regex.exec(l);
      if (m && m.index !== undefined) {
        return { line: i, chStart: m.index, chEnd: m.index + m[0].length };
      }
    }

    // Not found inline -> apply as entry-level Related link
    return { line: -1, chStart: 0, chEnd: 0 };
  }

  /**
   * Immediately deletes any persisted server-side conversation or response object
   * after feedback is received so no stale context or private data lingers.
   */
  private async deleteRemoteConversation(
    jsonResp: any,
    headers: Record<string, string>
  ): Promise<void> {
    const endpoint = this.plugin.settings.aiEndpoint.replace(/\/+$/, "");
    const deleteTargets: string[] = [];

    if (jsonResp?.conversation_id) {
      const base = endpoint.replace(/\/(chat\/completions|responses).*$/, "");
      deleteTargets.push(`${base}/conversations/${encodeURIComponent(String(jsonResp.conversation_id))}`);
    }
    if (jsonResp?.id && endpoint.includes("/responses")) {
      deleteTargets.push(`${endpoint}/${encodeURIComponent(String(jsonResp.id))}`);
    }

    for (const url of deleteTargets) {
      try {
        await requestUrl({
          url,
          method: "DELETE",
          headers
        });
      } catch {
        // Stateless providers return 404/405 when no server-side record is stored; ignore safely.
      }
    }
  }

  public ruleBasedIdentification(
    title: string,
    activePath: string,
    content: string,
    sourceAge: string,
    etymology: string,
    etymIsUnknown: boolean,
    candidates: LexiconEntry[],
    allLexicon: LexiconEntry[] = candidates
  ): SuggestedLink[] {
    const suggestions: SuggestedLink[] = [];
    const lines = content.split(/\r?\n/);
    const activeDef = this.extractSectionFromLines(lines, "Definition");
    const activeForms = this.extractSectionFromLines(lines, "Forms") || this.extractSectionFromLines(lines, "Form");
    const effectiveEtym = etymIsUnknown ? "" : etymology;

    // Count duplicate titles so we use unambiguous path targets when needed (e.g. Dictionary/Proto/kel)
    const titleCounts = new Map<string, number>();
    for (const entry of allLexicon) {
      const key = entry.title.toLowerCase();
      titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
    }

    for (const candidate of candidates) {
      // 1. Chronology / Age Rule: older entries generally don't link to newer entries
      const ageRel = compareAges(sourceAge, candidate.age);
      if (ageRel === 'source_is_older') {
        continue;
      }

      const isDuplicateTitle = (titleCounts.get(candidate.title.toLowerCase()) ?? 0) > 1;
      const targetLinkPath = candidate.path.replace(/\.md$/i, "");
      const suggestedTarget = isDuplicateTitle ? targetLinkPath : candidate.title;

      // Skip if already linked anywhere in the active note
      if (
        content.includes(`[[${suggestedTarget}]]`) ||
        content.includes(`[[${suggestedTarget}|`) ||
        content.includes(`[[${targetLinkPath}]]`) ||
        content.includes(`[[${targetLinkPath}|`) ||
        (!isDuplicateTitle && (content.includes(`[[${candidate.title}]]`) || content.includes(`[[${candidate.title}|`)))
      ) {
        continue;
      }

      const formCommonality = this.hasFormCommonality(title, activeForms, candidate);
      const defCommonality = this.hasDefinitionCommonality(
        activeDef || content,
        candidate.definition,
        activeForms,
        candidate.forms,
        effectiveEtym,
        candidate.etymology
      );

      if (!formCommonality || !defCommonality) {
        continue;
      }

      // 2. Look for inline occurrences of candidate title (e.g. kel, kelan) in the note text
      const targetWord = candidate.title;
      const targetWordRegex = new RegExp(`\\b${escapeRegex(targetWord)}\\b`, "i");
      let foundInline = false;

      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const lineText = lines[lineIdx];
        if (lineText.trim().startsWith("---")) continue;

        const isInEtymology = this.isLineInEtymologySection(lines, lineIdx);
        if (isInEtymology && etymIsUnknown) {
          continue;
        }

        const match = lineText.match(targetWordRegex);
        if (match && match.index !== undefined) {
          foundInline = true;
          suggestions.push({
            id: `rule_${suggestedTarget}_${lineIdx}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            originalText: match[0],
            suggestedTarget,
            displayAlias: match[0],
            reason: `Age-compatible (${sourceAge} → ${candidate.age}). Shared form (${title} / ${candidate.title}) and meaning commonality.`,
            line: lineIdx,
            chStart: match.index,
            chEnd: match.index + match[0].length,
            selected: true
          });
        }
      }

      // 3. Entry-level link for composite/derived entries where the constituent isn't literally typed as a standalone word
      if (!foundInline && !etymIsUnknown) {
        suggestions.push({
          id: `rule_entry_${suggestedTarget}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          originalText: candidate.title,
          suggestedTarget,
          displayAlias: candidate.title,
          reason: `Form & meaning commonality detected between "${title}" and "${suggestedTarget}" (Age: ${sourceAge} → ${candidate.age}).`,
          line: -1,
          chStart: 0,
          chEnd: 0,
          selected: true
        });
      }
    }

    this.assignMutualExclusionGroups(suggestions);
    return suggestions;
  }

  private isLineInEtymologySection(lines: string[], targetLineIdx: number): boolean {
    let insideEtym = false;
    for (let i = 0; i <= targetLineIdx; i++) {
      if (/^#{1,6}\s+Etymology\b/i.test(lines[i])) {
        insideEtym = true;
      } else if (insideEtym && /^#{1,6}\s+/.test(lines[i])) {
        insideEtym = false;
      }
    }
    return insideEtym;
  }

  public hasFormCommonality(sourceTitle: string, sourceForms: string, candidate: LexiconEntry): boolean {
    const s = sourceTitle.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const t = candidate.title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

    if (!s || !t) return false;
    if (s === t) return true;
    if (s.startsWith(t) || t.startsWith(s)) return true;
    if (Math.min(s.length, t.length) >= 3 && (s.includes(t) || t.includes(s))) return true;

    // Cross-reference listed forms
    if (candidate.forms.toLowerCase().includes(s) || sourceForms.toLowerCase().includes(t)) {
      return true;
    }

    // Shared consonant skeleton
    const sCons = s.replace(/[aeiou]/g, "");
    const tCons = t.replace(/[aeiou]/g, "");
    if (sCons.length >= 2 && tCons.length >= 2) {
      if (sCons === tCons || sCons.includes(tCons) || tCons.includes(sCons)) {
        return true;
      }
    }

    if (bigramSimilarity(s, t) >= 0.35) {
      return true;
    }

    return false;
  }

  public hasDefinitionCommonality(
    sourceDef: string,
    candidateDef: string,
    sourceForms = "",
    candidateForms = "",
    sourceEtym = "",
    candidateEtym = ""
  ): boolean {
    const combinedSource = `${sourceDef} ${sourceForms} ${sourceEtym}`.toLowerCase();
    const combinedTarget = `${candidateDef} ${candidateForms} ${candidateEtym}`.toLowerCase();

    if (!combinedSource.trim() || !combinedTarget.trim()) return false;

    const stopWords = new Set([
      "with", "from", "that", "this", "have", "noun", "verb", "word",
      "forms", "form", "entry", "like", "also", "used", "into", "more", "some",
      "conlang", "proto", "modern", "old", "ancestral", "root"
    ]);

    const sTokens = combinedSource.split(/\W+/).filter((w) => w.length >= 3 && !stopWords.has(w));
    const tTokens = combinedTarget.split(/\W+/).filter((w) => w.length >= 3 && !stopWords.has(w));

    for (const sw of sTokens) {
      for (const tw of tTokens) {
        if (sw === tw) return true;
        const minLen = Math.min(sw.length, tw.length);
        if (minLen >= 4 && (sw.startsWith(tw.slice(0, 4)) || tw.startsWith(sw.slice(0, 4)))) {
          return true;
        }
      }
    }

    for (const cluster of SEMANTIC_CLUSTERS) {
      const sInCluster = sTokens.some((w) => cluster.some((c) => w.startsWith(c)));
      const tInCluster = tTokens.some((w) => cluster.some((c) => w.startsWith(c)));
      if (sInCluster && tInCluster) {
        return true;
      }
    }

    return false;
  }

  private assignMutualExclusionGroups(suggestions: SuggestedLink[]): void {
    const spanMap = new Map<string, SuggestedLink[]>();

    for (const sug of suggestions) {
      if (sug.line < 0) continue;
      const key = `${sug.line}:${sug.chStart}-${sug.chEnd}`;
      if (!spanMap.has(key)) {
        spanMap.set(key, []);
      }
      spanMap.get(key)!.push(sug);
    }

    let groupCounter = 1;
    for (const [, group] of spanMap.entries()) {
      if (group.length > 1) {
        const groupId = `mutex_group_${groupCounter++}`;
        group.forEach((item, idx) => {
          item.groupId = groupId;
          item.selected = idx === 0;
        });
      }
    }
  }
}

function bigramSimilarity(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return 0;
  const bigramsA = new Set<string>();
  for (let i = 0; i < a.length - 1; i++) bigramsA.add(a.slice(i, i + 2));

  let intersection = 0;
  const totalB = b.length - 1;
  for (let i = 0; i < b.length - 1; i++) {
    if (bigramsA.has(b.slice(i, i + 2))) intersection++;
  }
  return (2 * intersection) / (bigramsA.size + totalB);
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
