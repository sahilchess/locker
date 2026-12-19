# Locker: build plan

> **An agent-first AI IDE (like Cursor or Devin): pick a folder, chat with an AI that shows its thinking and edits your code, and switch *biomes* (FRC, Godot, General…) that reshape the tools, buttons and AI for what you're building. Works with Claude, ChatGPT/OpenAI, Gemini, OpenRouter and more. Fully themeable, including your own custom themes.**

- **"Locker"** is a working name for the IDE (§16).
- **"Biome"** is the name for its sections. A biome is a preset environment: extensions, settings, project templates, action buttons, and an AI agent that knows that platform.

This plan is written so an AI coding agent (Claude Fable) can build it phase by phase. Each phase has a goal, the work, and **acceptance criteria**. Don't start a phase until the previous one passes. Items marked **VERIFY** are assumptions to check against real docs or files before building on them.

---

## ⚡ START HERE: v0.0.1-beta sprint (5 days)

**Build this first.** The goal is a rough but working beta, released on GitHub, in **5 days**. Everything in §0–§14 still describes the full product, but the sprint only builds the slice below. Anything not listed here waits until after the beta (§11 phases, §15).

**Rules for the sprint:**
- **Working beats pretty.** Ugly-but-working is fine for v0.0.1.
- **End every day with a commit and a working app.** Don't leave the app broken overnight.
- **If something is blocked for more than ~2 hours, cut it** (log it in `docs/notes.md` under "post-beta") and move on.
- **Test at the end of each day** with the day's checklist. The user tests too.

### What's IN v0.0.1-beta
| Area | In the beta |
|---|---|
| App | Theia IDE template, rebranded "Locker", **Linux AppImage** only |
| Start screen | Open folder + recent projects |
| Layout | Left sidebar (new chat, previous sessions, settings links), center chat, right sidebar with **Files + preview** and **Changes** tabs |
| Providers | **Anthropic** API key + **OpenRouter** API key (one key covers GPT, Gemini, Claude, Llama and hundreds more). Add OpenAI, Gemini or Ollama **only if Theia AI already supports them out of the box** (no custom code). |
| Chat | Streaming, **Thinking** block (where the model gives one), activity timeline, approvals for edits and commands, model picker, Stop, cost estimate |
| Sessions | Saved locally, listed in the left sidebar, resumable |
| Biomes | Biome system (manifest + picker + auto-detect) with **General**, **FRC** and **Godot** |
| FRC biome | `frc.project_info`, `frc.wpilib_api` (sources-jar lookup), `frc.gradle_build`, Build button |
| Godot biome | `godot.project_info`, `godot.api` (doctool lookup), `godot.run_game`, Run button |
| Themes | **4 presets** (Midnight Lab, Paper, Pit Lane, Pixel Grove) + **custom theme editor** (colors, code colors, fonts, corner radius) with **import/export JSON** |
| Extra | "Open Claude Code" button if `claude` is installed |

### What's OUT (after the beta)
Windows and macOS builds, auto-update, ChatGPT/Copilot subscription sign-in, native OpenAI/Gemini code (if Theia AI doesn't already have it), share codes, background images and glass effects, Terminal/Preview/Plan tabs, Ask/Plan modes, `frc.wpilib_docs`, `frc.vendordeps`, `godot.scene_tree`, the 2027 migration helper, community biomes, Claude Agent mode, Locker accounts.

### Day by day
**Day 1: foundation**
- Clone and build the Theia IDE template on this machine (7 GB RAM; watch memory). Rebrand to Locker.
- Rough 3-pane layout (left sidebar, center chat area, right sidebar with Files tab).
- Providers page: paste **Anthropic** and **OpenRouter** keys, store them in the OS keychain, Test button.
- Check which providers Theia AI already supports.
- ✅ **End of day:** the app opens a folder, both keys test green, and a plain chat message gets a streamed reply from Claude and from an OpenRouter model.

**Day 2: the agent**
- Agent can read, search and edit files and run commands, with **approval cards** and diffs.
- Thinking block, activity timeline, model picker, Stop, cost estimate.
- **Changes** tab with per-file accept/reject.
- Sessions saved and listed in the left sidebar; resume works.
- ✅ **End of day:** ask for an edit → see the diff → approve → the file changes. Restart the app → the old chat is there and continues.

**Day 3: biomes + FRC**
- Biome manifests, picker (start screen + biome bar), auto-detect, entering a biome (agent prompt + tools + buttons).
- General and FRC biomes. FRC tools: `project_info`, `wpilib_api`, `gradle_build`. Build button.
- Create `test/fixtures/robot-2027` from the WPILib template.
- ✅ **End of day:** in the FRC fixture, "add an arm subsystem with a PID controller" → code that **builds**, uses `org.wpilib` imports, and the timeline shows `wpilib_api` lookups first.

**Day 4: Godot + themes**
- Godot biome: `project_info`, `api` (doctool XML), `run_game`, Run button. Fixture = **copy** of the platformer (local only, never in demos).
- Theme engine (live apply to UI, chat and editor syntax), the 4 presets, a biome → theme link, and the custom theme editor with import/export.
- ✅ **End of day:** in the Godot fixture, "make the player double-jump" → edit uses Godot 4 APIs and `run_game` shows no new errors. A custom theme made from scratch applies everywhere, and survives export → import.

**Day 5: polish, package, release**
- Fix the worst bugs found on days 1–4.
- Friendly error messages (bad key, rate limit, no tool support, budget hit).
- Linux **AppImage** via electron-builder.
- README: what it is, a screenshot or GIF, install steps, "bring your own key", the provider list, no telemetry, "beta: expect bugs", and not affiliated with Anthropic, OpenAI, Google, OpenRouter, FIRST/WPILib or the Godot Foundation.
- Tag **`v0.0.1-beta`** and attach the AppImage to a GitHub Release (the user pushes or approves the push).
- ✅ **End of day:** download the AppImage on this machine, add a key, and complete the day 2–4 checks from the release build, not the dev build.

### Sprint risks
- **The Theia build may be slow or run out of memory on 7 GB.** Day 1 morning finds out. Use swap and close the browser while building.
- **Fable will spend API money while building and testing.** Use cheap models (e.g. Haiku or a cheap OpenRouter model) for test prompts.
- **The user's time:** the end-of-day checks need ~30 min of the user each day.

---

## 0. Decisions already made

| Decision | Choice | Why |
|---|---|---|
| Product | Standalone **desktop IDE**, agent-first layout (§3) | The user wants a Cursor/Devin-style app people download. |
| Base | **Eclipse Theia platform**, starting from the official **Theia IDE template** (github.com/eclipse-theia/theia-ide) | Theia is a framework for building custom IDEs, used by STM32CubeMX2, Arm Mbed Studio, Renesas QuickConnect Studio and others. It runs VS Code extensions from **Open VSX**, has a **provider-agnostic AI framework ("Theia AI")** and React-based UI, and updates by bumping npm versions instead of rebasing a fork. |
| Rejected: VS Code fork (like Cursor or Void) | ❌ | Huge codebase, patches to rebase every release, heavy builds (the dev machine has **7 GB RAM**), and falling behind VS Code versions is why Cursor can't run the WPILib extension. |
| Rejected: from scratch (Tauri/Electron + Monaco) | ❌ | We'd rebuild the file tree, terminal, search, git and language servers before any AI work. |
| AI providers | **Many** (§5): Anthropic Claude, OpenAI, Google Gemini, OpenRouter, plus any OpenAI-compatible endpoint (Groq, Mistral, DeepSeek, xAI, Together…), plus local models (Ollama, LM Studio) | The user's choice. Theia AI is built to be provider-agnostic. |
| Default suggestion on first run | Claude, model `claude-opus-5-5` | Users can pick any provider and model. Nothing is locked in. |
| Extensions source | **Open VSX only** | The Microsoft Marketplace terms only allow Microsoft's VS Code. Microsoft-only extensions (C/C++ `cpptools`, Pylance, Live Share) aren't allowed, so use open alternatives (clangd, basedpyright). |
| License for our code | MIT (VERIFY Theia's license, EPL-2.0, and follow it for any Theia files we modify) | Open source builds trust when users paste API keys. |
| Platforms | **Linux first**, then Windows, then macOS (unsigned at first) | Apple signing costs $99/yr. |

### Dev machine facts (for testing)
- Zorin OS 18 (Linux), 8 cores, **7 GB RAM** (builds will be tight; close apps, add swap if needed, and do release builds in GitHub Actions). Node v26 via nvm.
- **Godot 4.7.2** via Flatpak: `flatpak run org.godotengine.Godot`.
- **Godot test project:** `~/Documents/projects/gameDev/platformer` (Godot 4.7). **Copy it** into fixtures; never modify the original. ⚠️ It contains Nintendo Mario sprites, so **never** use it in public screenshots or demos. Make a fresh demo project with original art for those.
- **WPILib 2027 alpha 7** at `~/wpilib/2027_alpha7`, a symlink to `~/.local/share/wpilib/2027_alpha7`. It contains:
  - offline docs (`documentation/frc-docs`, `documentation/java`)
  - `maven/.../wpilibj-java-2027.0.0-alpha-7-sources.jar`
  - `vendordeps/*.json` (CommandsV2 and CommandsV3 can't be used together)
  - `jdk/`
  - `vsCodeExtensions/vscode-wpilib-2027.0.0-alpha-7.vsix`, whose Java templates are under `extension/resources/java/src`

### Commit conventions (the user's preference)
- Commit as the user's git identity (`git config user.name/email`). **No** `Co-Authored-By` or other AI attribution lines.
- Natural lowercase messages, one logical change per commit (e.g. `add biome picker to welcome screen`).
- Push over SSH (`git@github.com:...`).

### ⚠️ Naming collision to handle
"Biome" is also the name of a popular JavaScript formatter/linter (biomejs.dev), whose config file is **`biome.json`** and whose VS Code extension is `biomejs.biome`. So:
- **Never** name our manifest `biome.json`. Use `biomes/<id>/manifest.json` for built-in biomes and `.locker/locker-biome.json` for a project-level override.
- In the UI, the word "Biome" only appears in Locker's own chrome (picker, bar, settings), never in file names users might confuse with the JS tool.

---

## 1. Provider rules (must follow)

### 1a. Anthropic (Claude)
- **No native "Sign in with Claude"** inside Locker's own agent. Agent SDK docs: *"Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK."* Use **API keys**.
  - Claude **Max, Team and Ultra** plans include monthly API credits usable with an API key from the user's linked Claude Console organization. Mention this in onboarding.
- ✅ **"Open Claude Code" button:** if Anthropic's official `claude` CLI is installed, open it in Locker's terminal. The user signs in **inside Claude Code** with their own account; Locker never touches those credentials. Label it as Anthropic's tool.
- Later, with real users, ask Anthropic about approval for native sign-in.
- **Branding:**
  - Don't name anything "Claude Code" except the button that opens Anthropic's Claude Code.
  - No Claude Code-style ASCII art, and nothing that looks like an Anthropic product.
  - When Claude is the selected model, "powered by Claude" is fine.
- If the **Claude Agent SDK** is used (§6, optional Claude agent mode): pass the API key explicitly, strip other credential env vars (`ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, …), and **abort any session whose `system/init` reports `apiKeySource !== "ANTHROPIC_API_KEY"`**.

### 1b. OpenAI / ChatGPT, Google Gemini, OpenRouter, GitHub Copilot, others
- **API keys:** all fine. Store them in the OS keychain.
- **Subscription sign-in:** Theia added **GitHub Copilot subscription** support (Theia 1.76) and **ChatGPT subscription** support (Theia 1.77). This could give users the "sign in with your account" option for those providers. **VERIFY** each provider's current terms before enabling it in Locker. If allowed, show "Sign in with ChatGPT" / "Sign in with GitHub Copilot" in the provider settings.
- **Branding:** never imply Locker is affiliated with any provider. Use providers' names only to say which model is in use.

### 1c. General
- Read each provider's usage policy. Many users are **students**: check Anthropic's (and others') rules for products used by minors before launch.
- Cost shown in the UI is an **estimate**. Label it that way.
- **No telemetry.** Keys and code go only to the provider the user picked.

---

## 2. The biome system (core idea)

A **biome** is a folder with a manifest. Built-in biomes ship with Locker; community biomes can be installed from a GitHub URL later.

```
biomes/
└── frc/
    ├── manifest.json        # NOT biome.json (see naming collision)
    ├── icon.svg
    ├── agent.md             # system-prompt additions for this biome's agent
    ├── theme.json           # optional default theme for this biome (§4)
    ├── tools/               # biome-specific agent tools (TS modules)
    └── templates/           # new-project templates (or pointers)
```

### `manifest.json` (draft schema; refine in Phase 3)
```jsonc
{
  "id": "frc",
  "name": "FRC",
  "tagline": "Robot code for FIRST Robotics, WPILib-aware",
  "color": "#1f6feb",
  "defaultTheme": "pit-lane",
  "detect": ["**/.wpilib/wpilib_preferences.json"],
  "extensions": [
    "redhat.java", "vscjava.vscode-java-debug",
    { "vsix": "${wpilibHome}/vsCodeExtensions/vscode-wpilib-*.vsix", "optional": true }
  ],
  "settings": { "java.configuration.updateBuildConfiguration": "automatic" },
  "agent": {
    "prompt": "agent.md",
    "tools": ["frc.project_info", "frc.wpilib_api", "frc.wpilib_docs", "frc.vendordeps", "frc.gradle_build"],
    "starterPrompts": ["Add a PID-controlled arm subsystem", "Why won't my code build?"]
  },
  "actions": [
    { "label": "Build", "command": "./gradlew build" },
    { "label": "Deploy to robot", "command": "./gradlew deploy", "confirm": true }
  ],
  "templates": [{ "label": "New robot project", "source": "wpilib-templates" }]
}
```

### Biome behavior
- **Auto-detect:** opening a folder that matches `detect` globs offers "This looks like a Godot project. Enter the Godot biome?"
- **Entering a biome:**
  - installs or enables its extensions and applies its settings
  - gives the agent the biome's prompt and tools
  - shows its action buttons
  - optionally switches to the biome's theme (setting: "Match theme to biome", default on)
- Built-in biomes: **FRC** (§8), **Godot** (§9), **General** (§10).

---

## 3. Layout: agent-first (like Cursor or Devin)

```
┌───────────────────────────────────────────────────────────────────────────────────────┐
│ [🌲 Godot biome ▾]  platformer/      ▶ Run game   ⧉ Open in Godot   ⚙      [Agent|Code] │  ← biome bar
├──────────────┬──────────────────────────────────────────────┬─────────────────────────┤
│ LEFT SIDEBAR │                 CENTER: CHAT                  │      RIGHT SIDEBAR      │
│              │                                               │ [Files|Changes|Terminal │
│ ＋ New chat  │  You: make the player double-jump             │  |Preview|Plan]         │
│              │                                               │                         │
│ 🔍 Search    │  ▸ Thinking (summarized)              12s     │ 📁 platformer/          │
│              │  ▸ Read  scenes/player.gd                     │   ├ scenes/             │
│ TODAY        │  ▸ Looked up  CharacterBody2D.velocity        │   │  └ player.gd  ●     │
│  Double jump │  ▸ Edited  scenes/player.gd  +14 −2  [diff]   │   └ project.godot       │
│  Fix camera  │  ▸ Ran game  ✓ no errors                      │                         │
│ THIS WEEK    │                                               │ ─── preview ─────────── │
│  Enemy AI    │  AI: Added a jump counter that resets on      │ player.gd (syntax-      │
│  …           │  floor contact. Press jump again mid-air…     │ highlighted, click to   │
│              │  ┌───────────────────────────────┐            │ open in editor)         │
│              │  │ ⚠ Allow running the game?     │            │                         │
│ ──────────── │  │  [Allow] [Deny] [Always]      │            │                         │
│ 🔑 Providers │  └───────────────────────────────┘            │                         │
│ 🎨 Themes    │ ┌───────────────────────────────────────────┐ │                         │
│ 🌍 Biomes    │ │ Ask anything… @file  📎   [Claude Opus 5.5▾]│ │                         │
│ ⚙ Settings   │ │ Mode: Agent ▾      ≈ $0.04 this chat  ■Stop│ │                         │
└──────────────┴─┴───────────────────────────────────────────┴─┴─────────────────────────┘
```

### Start screen (folder picking)
- **Open folder…**, a **recent projects** list (with each project's biome icon), **New project** (pick a biome → template → location), and **Clone from GitHub** (URL).
- Every chat session belongs to a folder.

### Left sidebar
- **＋ New chat**, **search** across sessions.
- **Previous sessions**, grouped Today / This week / Older, showing title (auto-generated from the first message), biome icon, and model. Actions: rename, pin, delete, resume.
- Bottom: **Providers & keys**, **Themes**, **Biomes**, **Settings** (each opens a settings page in the center).

### Center: chat
- A thread of: user message → **Thinking** block (collapsible; shows the provider's reasoning summary where available, see §5) → **activity timeline** (each step expandable: files read, lookups, edits with `+/−` and a diff link, commands run with output) → final answer with markdown and code.
- **Approval cards** for edits, shell commands and risky tools: Allow / Deny / Always for this session.
- **Composer:**
  - `@` to mention files or folders, attach images
  - **model picker** (grouped by provider; shows price per 1M tokens if known)
  - **mode**: Ask (no edits) / Agent (edits with approval) / Plan (writes a plan first)
  - **cost meter** (estimate) and **Stop**
- **Agent | Code toggle** (top right): **Agent** layout is chat in the center. **Code** layout puts the full editor in the center with chat docked on the right, like Cursor.

### Right sidebar (tabs)
- **Files:** project tree with a read-only syntax-highlighted **preview**. Click to open in the editor; files changed by the agent show a dot (●).
- **Changes:** every agent edit in this session as diffs, with **accept / reject per file or hunk**, and "revert all".
- **Terminal:** commands the agent ran, with live output, plus a normal terminal.
- **Preview:** a web preview (localhost URL) for web projects, or the latest game run output and screenshot for Godot.
- **Plan:** the agent's to-do list for the current task, checked off as it goes.

**VERIFY in Phase 0** that Theia lets us put a custom chat view in the main area and our tabs in the right panel. Theia's shell has left/right/bottom panels plus a main area and its UI is React. If Theia AI's built-in chat view can't be reshaped enough, build our own chat view (React) on top of Theia AI's agent APIs.

---

## 4. Themes: presets + fully custom

### Built-in presets
| Theme | Look | Default for |
|---|---|---|
| **Pit Lane** | Dark navy, electric blue and safety orange | FRC |
| **Pixel Grove** | Deep forest green, warm parchment and leaf-green accents | Godot |
| **Midnight Lab** | Near-black, violet accent | General |
| **Paper** | Light, cream background, ink-blue accent | — |
| **Aurora** | Dark with teal-to-purple gradient accents | — |
| **Ember** | Charcoal with orange and red accents | — |
| **Glacier** | Cool light blue-gray | — |
| **High Contrast** | Black and white, accessibility-first | — |

Users can also install **any VS Code color theme from Open VSX** (Theia supports VS Code themes; VERIFY).

### Custom theme editor (Themes page)
A live editor where every change previews instantly, with the user typing values or using pickers:
- **Colors:**
  - accent, background, surface (panels), border, text, muted text
  - success, warning, error, selection
  - chat bubbles (user / AI), thinking-block tint
- **Code colors:** keywords, strings, comments, functions, types, numbers, variables (generates the editor's syntax `tokenColors`).
- **Fonts:** UI font, code font (with ligatures toggle), font sizes, line height.
- **Shape:** corner radius, spacing density (compact / cozy / roomy), border width.
- **Background:**
  - optional **image** (file or URL) with opacity and blur ("glass" panels)
  - or a **gradient** (2–3 stops + angle)
  - or a solid color
- **Effects:** panel transparency, glow on the accent color, reduced-motion toggle.
- **Start from:** any preset or the current theme.
- **Contrast checker:** warns when text and background fail WCAG AA.
- **Save / Duplicate / Delete.**
- **Export / Import** as a `.lockertheme.json` file or a short **share code** (base64 of the JSON) so people can trade themes.

### Theme file format (`.lockertheme.json`, draft)
```jsonc
{
  "name": "My Theme", "base": "dark", "version": 1,
  "ui":     { "accent": "#7c5cff", "background": "#0e0f14", "surface": "#161823", "text": "#e6e6f0",
              "muted": "#8a8fa3", "border": "#262a3a", "radius": 10, "density": "cozy" },
  "chat":   { "userBubble": "#1f2240", "aiBubble": "#161823", "thinking": "#1a1d2e" },
  "code":   { "keyword": "#c792ea", "string": "#c3e88d", "comment": "#676e95", "function": "#82aaff",
              "type": "#ffcb6b", "number": "#f78c6c", "variable": "#e6e6f0" },
  "fonts":  { "ui": "Inter", "code": "JetBrains Mono", "codeSize": 14, "lineHeight": 1.5, "ligatures": true },
  "background": { "type": "image", "src": "file:///…/bg.jpg", "opacity": 0.25, "blur": 8 }
}
```
- **Implementation:**
  - map `ui`/`chat` to CSS variables on our components and to Theia's `--theia-*` color variables
  - map `code` to a generated VS Code color theme (`tokenColors`) so the Monaco editor matches
  - apply live without restarting
  - VERIFY Theia's theming APIs in Phase 0
- **Security:** background image URLs are fetched once and cached locally. Theme files are **data only** (no CSS injection or scripts); validate with zod.

---

## 5. AI providers (bring your own key)

| Provider | How | Notes |
|---|---|---|
| **Anthropic (Claude)** | API key | Default model `claude-opus-5-5`; also `claude-sonnet-5-5`, `claude-haiku-5-5`. "Open Claude Code" button (§1a). |
| **OpenAI** | API key (+ ChatGPT subscription sign-in if allowed, §1b) | Models from the provider's model list API |
| **Google Gemini** | API key | Models from the provider's model list API |
| **OpenRouter** | API key | One key, hundreds of models. Its model list API includes **prices**, which is useful for the cost meter (VERIFY fields). |
| **GitHub Copilot** | Subscription sign-in if allowed (§1b) | Theia 1.76 support |
| **Any OpenAI-compatible endpoint** | Base URL + key | Groq, Mistral, DeepSeek, xAI, Together, Fireworks… Presets with the right base URLs make setup one click. |
| **Local models** | Ollama, LM Studio (localhost) | Free and private. Tools and quality vary by model. |

- **Providers & keys page:**
  - one card per provider: paste key → **Test** → ✓ connected (lists available models)
  - keys stored in the **OS keychain**; never written to settings files or logs
  - delete button
- **Model list:** fetched from each provider (don't hardcode model names except the Claude defaults above), cached, refresh button. Each model is tagged with **capabilities**: tool use (required for Agent mode), vision, reasoning/thinking, context size. Agent mode hides models without tool support.
- **Thinking display:**
  - Claude: request summarized thinking (`thinking: {type: "adaptive", display: "summarized"}` on current models; the default `omitted` shows nothing)
  - OpenAI and Gemini: show their reasoning or thought summaries where the API provides them (VERIFY each)
  - other models: show the activity timeline only
- **Cost:** per-model prices (from OpenRouter's list, provider docs, or user-entered). Per-message and per-chat **estimates**. Per-message budget cap setting (default $1).
- **Per-biome model memory:** remember the last model used in each biome.

---

## 6. AI engine

- **Core: Theia AI** (provider-agnostic). VERIFY in Phase 0 which providers it supports out of the box (Anthropic, OpenAI, Google, Ollama, OpenAI-compatible custom endpoints, and the subscription integrations above) and that tool calling, streaming and thinking work with each.
- Each **biome = a Theia AI custom agent** (biome prompt + biome tools + general coding tools: read/search/edit files, run commands with approval).
- **Optional "Claude Agent mode"** (Phase 7+): for Claude users who want Claude Code's agent loop, run the **Claude Agent SDK** in the Theia backend behind the same chat UI. Follow §1a exactly. Facts verified 2026-12-19 (code.claude.com/docs/en/agent-sdk/*):
  - `npm install @anthropic-ai/claude-agent-sdk`. It bundles a native binary per platform; `pathToClaudeCodeExecutable` is the fallback.
  - `query({prompt, options})` returns an async generator, with `interrupt()`, `setModel()`, `close()`.
  - Options:
    - `env` **replaces** the subprocess env, so spread a filtered `process.env`
    - `settingSources: []`
    - `systemPrompt: {type:'preset', preset:'claude_code', append}`
    - `permissionMode`, `canUseTool`, `allowedTools`/`disallowedTools`
    - `includePartialMessages`, `maxBudgetUsd`, `resume`, `mcpServers`
  - Custom tools: `tool()` + `createSdkMcpServer()`, named `mcp__<server>__<tool>`.
  - `system/init.apiKeySource`. `result.total_cost_usd` is a running estimate (read the last nonzero value). A single-shot `query()` throws after an error result.
- **When writing direct Claude API code**, follow the claude-api skill: official SDK, `claude-opus-5-5` default, adaptive thinking, streaming for long outputs, refusal `fallbacks` as the skill describes.
- **Sessions:** stored locally (SQLite in the app data folder; VERIFY Theia's storage APIs), including messages, tool steps, diffs, model, biome, folder and cost. Searchable from the left sidebar.

---

## 7. Architecture and repo layout

```
Locker (Electron desktop app, from the Theia IDE template)
├── frontend (React in Theia)
│   ├── start screen (folder picking, recents, new project, clone)
│   ├── left sidebar (sessions, providers, themes, biomes, settings)
│   ├── chat view (thread, thinking, timeline, approvals, composer)
│   ├── right sidebar (files+preview, changes, terminal, preview, plan)
│   ├── biome bar + action buttons
│   └── theme engine + custom theme editor
├── backend (Node)
│   ├── provider registry + keychain storage
│   ├── agent runtime (Theia AI; optional Claude Agent SDK)
│   ├── biome manager (manifests, extensions, settings, tools)
│   ├── session store (SQLite)
│   └── biome tools (frc.*, godot.*)
└── VS Code extensions from Open VSX (per biome)
```
```
locker/
├── applications/electron/
├── theia-extensions/
│   ├── locker-core/        # layout, start screen, sessions, settings pages, branding
│   ├── locker-ai/          # providers, keys, models, agent runtime, approvals, cost
│   ├── locker-themes/      # presets, theme engine, custom theme editor
│   ├── biome-frc/          # FRC tools
│   └── biome-godot/        # Godot tools
├── biomes/{frc,godot,general}/   # manifests, agent.md, themes, templates (data)
├── themes/                       # built-in .lockertheme.json presets
├── test/fixtures/{robot-2027,godot-4.7}/
├── docs/{notes.md,testing.md}
├── .github/workflows/
├── README.md  LICENSE  CHANGELOG.md
└── plan.md
```

---

## 8. FRC biome
**Selling point:** most AI models know older WPILib, and **2027 (Systemcore) breaks a lot**. The FRC biome makes the agent look up APIs in the **installed** WPILib.

2027 changes to know (VERIFY with docs.wpilib.org "New for 2027" and the allwpilib release notes):
- `edu.wpi.first` → `org.wpilib` (Java). C++ `frc::` → `wpi::`.
- `robotInit()` removed (use the constructor).
- `MotorController.set()` → `setThrottle()`.
- "Test" mode → "Utility".
- Some classes moved (geometry → `shape`, Preferences → `preferences`).
- No Relay, Analog Output or SPI on Systemcore.
- Commands v3 vs v2 (not both).
- 2026 projects must be imported.
- Vendordeps may break at Beta 1.

| Tool | Read-only | Does |
|---|---|---|
| `frc.project_info` | ✅ | `.wpilib/wpilib_preferences.json` (`projectYear`, language, team #), GradleRIO version, vendordeps, Commands v2/v3, robot base class |
| `frc.wpilib_api` | ✅ | Searches the installed `*-sources.jar` → package, signature, javadoc (`org/wpilib` vs `edu/wpi/first` by year) |
| `frc.wpilib_docs` | ✅ | Full-text search over offline `frc-docs` (MiniSearch index cached per WPILib year) |
| `frc.vendordeps` | ✅ | Versions, conflicts, year mismatches |
| `frc.gradle_build` | ❌ approval | `./gradlew build` with `JAVA_HOME` set to the WPILib JDK → condensed errors |

- **WPILib paths:** Linux and macOS `~/wpilib/<year>`, Windows `C:\Users\Public\wpilib\<year>` (`<year>` like `2026`, `2027_alpha7`).
- **Extensions:** `redhat.java` + the Java debugger (Open VSX). The official **WPILib extension** from the local `.vsix` is optional: **VERIFY it runs in Theia**. If not, the biome's buttons cover Build, Deploy (`./gradlew deploy`), New project and Vendordeps.
- **C++:** clangd (cpptools isn't allowed outside Microsoft VS Code). Java first.
- **Later:** a 2026 → 2027 migration helper.
- **Default theme:** Pit Lane.

## 9. Godot biome (VERIFY each item)
- **Detect:** `project.godot`. Read the version from `config/features` (e.g. `"4.7"`), the main scene, autoloads and input map.
- **Godot executable:** a setting. Auto-detect on PATH or Flatpak (`flatpak run org.godotengine.Godot`).
- **Extension:** `geequlim.godot-tools` (Open VSX), which uses the language server the **Godot editor** serves while it's open (port VERIFY). Show a hint: "Open your project in Godot for autocomplete."
- **Grounding:** export the installed version's class reference with `--doctool` (VERIFY flags for 4.7, headless) and index the XML. Godot 3 vs 4 confusion is the #1 AI mistake with GDScript.

| Tool | Read-only | Does |
|---|---|---|
| `godot.project_info` | ✅ | Version, main scene, autoloads, input actions |
| `godot.api` | ✅ | Class/method/signal lookup for the installed version |
| `godot.scene_tree` | ✅ | `.tscn` → node tree (names, types, scripts) |
| `godot.run_game` | ❌ approval | Runs the project with a timeout → errors and warnings. Feeds the right sidebar's **Preview** tab. |

- **Actions:** Run game, Open in Godot editor, New scene from template.
- **Default theme:** Pixel Grove.

## 10. General biome
- No platform tools; general coding tools only. Web projects get the **Preview** tab (localhost). **Default theme:** Midnight Lab.

---

## 11. Phases

### Phase 0: spikes (de-risk first)
1. Clone the **Theia IDE template**, build the Electron app **on this machine**, and run it. Record build time and RAM in `docs/notes.md`.
2. **Layout:** prove a custom React chat view can live in the main area with our own tabs in the right panel and a custom left sidebar.
3. **Theia AI providers:** connect Anthropic (`claude-opus-5-5`), OpenAI, Gemini, and OpenRouter (as an OpenAI-compatible endpoint). Test streaming, tool calling, and thinking/reasoning summaries for each. Record a capability table.
4. **Theming:** prove we can change Theia colors, Monaco syntax colors and fonts live from a JSON object.
5. **Extensions:** install `redhat.java` and `geequlim.godot-tools` from Open VSX, and the WPILib `.vsix`. Record what works.
6. **Keychain:** confirm how to store secrets in the OS keychain from the Theia backend.
7. **Fixtures:**
   - `test/fixtures/robot-2027` from the WPILib Java template
   - `test/fixtures/godot-4.7` as a copy of the platformer (local only)

**Acceptance:** the app builds and runs; the layout, theming and provider spikes work; compatibility tables are in `docs/notes.md`; the risks list is updated.

### Phase 1: shell, providers, chat
1. **Rebrand:** "Locker" name, icon, about box, title.
2. **Start screen:** open folder, recents, clone.
3. **Providers & keys page** (§5): keychain storage, Test buttons, model lists.
4. **Chat:**
   - streaming, Thinking block, activity timeline, approvals (diff and command cards)
   - Ask / Agent / Plan modes, model picker, `@`-mentions
   - stop, cost meter, budget cap
5. **"Open Claude Code" button** (§1a).
6. Friendly errors for bad keys, rate limits, network problems, refusals, budget limits and models without tool support.

**Acceptance:**
- Fresh install → add a key for **two different providers** → open a folder → ask "what does this project do?" → correct answer from both.
- Agent edit → diff → approve → file changes.
- Keys never appear in logs or settings (check with grep).

### Phase 2: agent workspace UI
- **Left sidebar:** sessions list (grouped, searchable, rename/pin/delete/resume) and settings entries.
- **Right sidebar:** Files + preview, Changes (accept/reject per hunk, revert all), Terminal, Preview, Plan.
- Agent | Code layout toggle. Sessions persisted (SQLite).

**Acceptance:** close and reopen the app → previous sessions are listed and resumable; rejecting a hunk restores the original text; Plan updates live.

### Phase 3: biome system
- Manifest loader and validator (zod), biome picker (start screen + biome bar), auto-detect, enter/leave biome (extensions, settings, agent prompt and tools, action buttons, optional theme), per-workspace memory.

**Acceptance:** switching FRC ↔ Godot ↔ General changes the bar, buttons, extensions, agent tools and (if enabled) theme. Unit tests for manifests and detection.

### Phase 4: themes
- 8 presets (§4), the theme engine (live apply), and the custom theme editor with every field in §4, plus contrast checker, import/export file, share codes, background image/gradient and glass effect.

**Acceptance:** create a custom theme from scratch → it applies live everywhere (UI, chat, editor syntax) → export → delete → import → identical. Invalid theme files are rejected with a clear message.

### Phase 5: FRC biome (§8)
**Acceptance:** on `robot-2027`, "add an arm subsystem with a PID controller" builds via `frc.gradle_build` with `org.wpilib` imports, and the timeline shows `frc.wpilib_api` lookups before WPILib code is written.

### Phase 6: Godot biome (§9)
**Acceptance:** on `godot-4.7`, "make the player double-jump" edits the right script using Godot 4 APIs (verified via `godot.api`), and `godot.run_game` reports no new errors.

### Phase 7: packaging and release
- electron-builder: **Linux AppImage + .deb first**, then Windows and macOS (unsigned at first, with instructions).
- GitHub Actions builds release binaries on tag. Auto-update via GitHub Releases (VERIFY template support).
- README:
  - GIF in the first screen, plus screenshots of biomes and themes
  - "bring your own key" explanation and supported providers list
  - no telemetry
  - "not affiliated with Anthropic, OpenAI, Google, OpenRouter, FIRST/WPILib, or the Godot Foundation"

### Phase 8: launch
- [ ] Usage policies (minors) reviewed for each provider; README and UI adjusted
- [ ] Name check (GitHub, websites, trademarks)
- [ ] Demo video per biome (Godot demo with **original** art only), plus a themes showcase
- [ ] Post: Chief Delphi + r/FRC (time it with **kickoff, early January**), r/godot, Hack Club `#ship`, Show HN once polished
- [ ] Respond to issues fast in the first two weeks

### Phase 9: later
- Community biomes and themes (install from a GitHub URL; a registry repo). Biome ideas: Arduino, KiCad, Minecraft Fabric mods, web, Python ML.
- Optional Claude Agent mode (§6).
- Optional Locker account (GitHub sign-in) to sync sessions, themes and biomes.
- Ask Anthropic about native Claude sign-in approval.
- Browser version (Theia supports it).

---

## 12. Testing strategy
- **Unit (vitest):** manifest and theme validation, biome detection, provider registry and key handling (never logged), model capability filtering, cost math, FRC parsers, sources-jar index, Godot doctool index, `.tscn` parser, session store.
- **Integration:** app launches, provider test with mock servers (real APIs only when keys are set; skip otherwise), biome switch, theme apply.
- **Manual scripts** in `docs/testing.md` per phase.
- **Dev spend:** real API calls cost money. Use cheap models and short prompts for tests, and show the estimated cost per run.

## 13. Security checklist
- Keys only in the OS keychain; redacted in logs and errors.
- Theme and biome files are data, validated with zod. Community biomes that include **tools (code)** need an explicit "this runs code on your computer" warning and are off by default.
- Shell commands and file writes require approval unless the user opts in per session.
- Never send code or keys anywhere except the provider the user chose.

## 14. Risks and mitigations
| Risk | Mitigation |
|---|---|
| Theia build too heavy for 7 GB RAM | Phase 0 measures it; swap, close apps, CI for releases |
| Theia layout can't do the 3-pane agent UI | Build our own React views; Phase 0 proves it first |
| A provider's tools, thinking or streaming are flaky | Capability tags per model; hide unsupported modes |
| Subscription sign-ins (ChatGPT, Copilot) not permitted | Keep API keys as the main path; enable only after VERIFY |
| WPILib extension won't run in Theia | Biome buttons cover build, deploy and templates |
| AI writes old APIs (WPILib 2026, Godot 3) | Version-aware prompts + lookup tools + build/run checks |
| "Biome" confusion with the JS tool | Never use `biome.json`; Locker-specific file names |
| Scope creep (themes + providers + 2 biomes is a lot) | Strict phase order; anything extra goes to Phase 9 |

## 15. Timeline
- **v0.0.1-beta: 5 days** (see "START HERE" at the top).
- **v0.1:** about 1–2 weeks after the beta, adding Windows/macOS builds, Terminal/Preview/Plan tabs, Ask/Plan modes, share codes, background images, and the remaining FRC and Godot tools. Driven by beta feedback.
- **v1.0:** the full list in §0–§14, including community biomes, subscription sign-ins (where allowed) and the 2027 migration helper.

## 16. Open questions for the user
1. **IDE name:** keep "Locker"? Names that fit biomes better: *Terra*, *Habitat*, *Wilds*, *Atlas*, *Ecosys*.
2. GitHub repo name, and public from day one?
3. Who are the first beta testers (FRC team, Hack Club, friends)?
4. Which extra providers to support at launch beyond Claude, OpenAI, Gemini, OpenRouter and Ollama?
5. Is the user's FRC team willing to beta test?
