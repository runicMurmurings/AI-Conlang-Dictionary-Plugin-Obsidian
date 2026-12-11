export const USER_MANUAL_MARKDOWN = `# Conlang Dictionary Plugin — User Manual

The **Conlang Dictionary** plugin turns an Obsidian vault into a structured constructed-language (conlang) lexicon with automatic section scaffolding, mandatory field enforcement, AI-assisted link identification with human verification, persistent broken-link alerts, and surgical per-link reversion.

---

## 1. Quick Start

1. Open **Settings → Community plugins** and enable **Conlang Dictionary**.
2. Open **Settings → Conlang Dictionary** and confirm your **Dictionary folder** (default: \`Dictionary\`).
3. Create a new note inside your Dictionary folder. The plugin automatically seeds the default frontmatter and section headings.
4. Open any dictionary note to use the **Conlang Entry Toolbar** at the top of the note, the **Status Bar** indicator at the bottom-right, or the **Ribbon Icons** on the left sidebar.

---

## 2. Entry Structure, Section Labeling & Mandatory Fields

### Default Entry Template
By default, new entries created in the dictionary folder are scaffolded with:

- **Frontmatter Property**:
  - \`age: unknown\` *(Mandatory)*
- **Markdown Headings** (in order):
  1. \`## Forms\` *(Inserted by default, Optional)*
  2. \`## Definition\` *(Mandatory)*
  3. \`## Etymology\` *(Mandatory)*

### Visual Section Badges & Completeness
- **Section Badges**: Recognized section headings display visual badges in both Live Preview / Source mode and Reading view, distinguishing mandatory sections from optional ones.
- **Conlang Entry Toolbar**: Displayed at the top of active dictionary notes, showing:
  - Entry completeness status (\`✅ Complete\` or \`⚠️ Missing: ...\`)
  - **Insert Missing Fields** button (when mandatory fields are missing)
  - **✨ Suggest Links** button to run the AI link identifier
  - **Saved Suggestions** button (when pending link suggestions are saved for that note)
- **Status Bar**: Shows the active note's completeness (\`📖 Complete\` or \`📖 Missing: ...\`). Clicking it opens the missing-field insertion action when fields are missing.

### Customizing Fields
In **Settings → Conlang Dictionary → Entry Sections & Fields**, you can:
- Add new **Markdown Heading (\`##\`)** or **Frontmatter Property** fields.
- Toggle any field between **Mandatory** and **Optional**.
- Reorder or remove custom fields.

### Related Commands
- **Conlang Dictionary: Insert Dictionary Section Scaffold**
- **Conlang Dictionary: Insert Missing Mandatory Fields**
- **Conlang Dictionary: Check Entry Completeness**

---

## 3. AI-Assisted Link Identification & Verification

<div class="conlang-manual-red-notice" style="color: #ff2e2e; font-weight: 700;">
NOTICE: The AI reads everything inside your configured Dictionary folder, but has NO view of any files outside the Dictionary folder.
</div>

The plugin scans your dictionary folder and identifies candidate wikilinks (\`[[Target]]\`) for the active entry based on linguistic and structural rules. Each AI request is stateless and any conversation/response record is deleted immediately once feedback is received so subsequent edits are never confused by outdated conversation context.

### Linguistic & Structural Rules
- **Chronological Direction**: Entries with newer \`age\` values link to older entries (e.g., \`Modern\` → \`Old\` → \`Proto\`), rather than older entries linking forward to newer ones.
- **Form & Meaning Commonality**: Candidate links require commonality in both form (root/prefix/consonant/bigram similarity or listed forms) and meaning/etymology.
- **Composite Entries**: Entries formed from multiple components can receive links to all constituent entries.
- **Unknown Etymology Guard**: If the \`## Etymology\` section states \`unknown\` (or similar phrasing such as \`undecided\`, \`tbd\`, \`?\`), no etymological links are suggested.
- **Strict Read-Only Guarantee**: The AI linker **never** modifies target entries. Only the currently active note is modified, and only after you explicitly approve suggestions.

### Running the AI Linker
You can trigger link identification either **globally across all entries** or **for a single entry**:
- **Global Scan (All Entries)**:
  - Command Palette: **Conlang Dictionary: Identify Suggested Links Globally (All Entries)**
  - Ribbon Icon: **Sparkles** (\`Conlang: Identify Suggested Links Globally\`)
  - Scans every entry in your dictionary folder, saves all discovered suggestions, and opens the **Suggested Conlang Links** view.
- **Single-Entry Scan**:
  - Click **✨ Suggest Links** in the **Conlang Entry Toolbar** at the top of an open dictionary note.

### Suggested Conlang Links View (Global List)
The **Suggested Conlang Links** panel is globally accessible anytime via **Conlang Dictionary: Open Suggested Conlang Links View** (or automatically after a global scan).
- **Grouped by Entry**: Lists all entries with pending suggestions. Click an entry's title to open it.
- **Clickable Target Links**: Each suggestion displays a clickable \`[[Target]]\` link that opens the target entry in a new tab.
- **Interactive Selection**: Check/uncheck independent suggestions or pick an option in mutually exclusive radio groups.
- **Per-Entry & Global Actions**:
  - **Verify**: Opens the Verification Modal for that specific entry.
  - **Apply**: Inserts the selected links into that entry (strictly read-only for target entries).
  - **Apply All Selected**: Applies all selected suggestions across all entries at once.
  - **↻ Scan All Entries**: Re-runs the global AI scan across the dictionary.
  - **Red \`×\` Button (per suggestion)**: Dismisses an individual suggestion from the list immediately.
  - **× (entry header)**: Dismisses all pending suggestions for an entry.

### Verification Modal (Single Entry)
When verifying a single entry (via the toolbar button, **Verify** in the global view, or **Conlang Dictionary: View Saved Link Suggestions**):
- **Clickable Target Links**: Click any \`[[Target]]\` link to inspect it in a new tab before deciding.
- **Independent Suggestions**: Use checkboxes to select or deselect individual links.
- **Mutually Exclusive Alternatives**: Conflicting links for the same phrase are grouped with radio buttons (plus a **Neither (Do not link)** option).
- **Actions**:
  - **Apply Selected Links to Note**: Inserts only the checked/selected wikilinks into the active note.
  - **Save for Later**: Stores the suggestions for the active note so they remain available in both the note toolbar and the global **Suggested Conlang Links** view.
  - **Dismiss**: Closes the modal without modifying the note.

### AI Provider / API Configuration
To connect an external LLM instead of using the built-in local analyzer:
1. Open **Settings → Conlang Dictionary** (under **Community plugins**).
2. Scroll down past **Entry Sections & Fields** to the **AI Link Identification Settings** section.
3. Configure:
   - **API Endpoint**: OpenAI-compatible chat completions REST URL (default: \`https://api.openai.com/v1/chat/completions\`).
   - **API Key**: Your secret API key (stored locally in plugin settings; masked as a password field).
   - **Model Name**: Model identifier to query (e.g., \`gpt-4o-mini\`, \`gemini-1.5-flash\`).

When **API Key** is left blank, the plugin automatically uses its built-in local rule-based analyzer.

---

## 4. Broken Link Detection & Persistent Notices

The plugin monitors your vault for changes that break links in **either direction** (whether the linking source note \`A\` or the linked target note \`B\` is modified, renamed, or deleted):

- **Target Deleted (\`B\` deleted)**: Detects all notes \`A\` that linked to \`B\` and saves a content snapshot of \`B\`.
- **Source Deleted (\`A\` deleted)**: Detects outbound links \`A\` had to target notes \`B\` and saves a content snapshot of \`A\`.
- **Target Renamed (\`B\` renamed)**: Detects when a rename leaves links in \`A\` unresolved (e.g., when Obsidian's *Automatically update internal links* is disabled).
- **Target Heading Removed (\`B\` edited)**: Detects when a heading \`#Heading\` in \`B\` is removed while \`A\` links to \`[[B#Heading]]\`.
- **Source Link Edited (\`A\` edited)**: Detects when editing \`A\` turns a valid link into an unresolved link.
- **Source Link Removed (\`A\` edited)**: Detects when editing \`A\` removes an existing resolved link to \`B\`.

### Persistent Warning Notices
When broken links are detected (and **Notify on broken backlinks** is enabled in settings):
- A **persistent notice** (\`duration = 0\`) appears on screen and **remains open until you manually dismiss it** with **× Dismiss**.
- Click **View Broken Links** directly inside the notice to open the Broken Links Node View.

---

## 5. Broken Links Node View & Selective Reversion

Open the dedicated panel via:
- The **Unlink** ribbon icon (\`Conlang: Open Broken Conlang Links View\`)
- The **View Broken Links** button inside a persistent notice
- Command Palette: **Conlang Dictionary: Open Broken Conlang Links View**

### Features in the View
- **Total Count & Vault Scan**: Shows the total number of broken links and provides a **↻ Scan Vault** button to re-check the vault and prune any links that have since been fixed manually.
- **Grouped by Node**: Broken links are grouped under their source note. Click the note title to jump directly to the note.
- **Cause Badge & Description**: Displays why the link broke (e.g., *Target deleted*, *Source deleted*, *Target renamed*, *Heading removed*, *Link edited*, *Link removed*).
- **Surgical Per-Link Reversion (\`↩ Revert Cause\`)**:
  Reverts **only** the specific mutation that broke that link without rewinding unrelated edits or vault history:
  - *Link edited*: Restores the previous wikilink text in the source note.
  - *Link removed*: Re-inserts the removed wikilink at its previous line/section in the source note.
  - *Target deleted / Source deleted*: Recreates the deleted note from its saved snapshot.
  - *Target renamed*: Renames the moved/renamed note back to its prior path.
  - *Heading removed*: Re-inserts the removed heading into the target note.
- **× Dismiss**: Removes the record from the Broken Links view without reverting changes.

---

## 6. Settings Reference

| Setting | Default | Description |
| --- | --- | --- |
| **Dictionary folder** | \`Dictionary\` | Folder containing your conlang dictionary notes (leave blank for entire vault). |
| **Auto-scaffold new entries** | \`true\` | Automatically inserts default frontmatter and headings in new dictionary notes. |
| **Notify on broken backlinks** | \`true\` | Shows persistent, manually-dismissible notices when links break. |
| **Entry Sections & Fields** | \`age\`, \`Forms\`, \`Definition\`, \`Etymology\` | Custom headings and frontmatter properties with mandatory/optional toggles. |
| **AI Endpoint / Key / Model** | OpenAI endpoint / empty / \`gpt-4o-mini\` | Optional external LLM settings; falls back to local rule-based matching when API key is empty. |
`;
