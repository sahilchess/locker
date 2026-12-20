# Locker build notes

Running log of what was checked while building, so nothing has to be rediscovered.

## Base
- Started from `eclipse-theia/theia-ide` at commit `e85b3df` (2026-12-11), Theia **1.78.0**, MIT licensed.
- Needs Node >= 24 and yarn 1.x. This machine uses Node 26 (nvm) and `npx yarn@1.22.22`.
- This machine has no `libx11-dev`, `libxkbfile-dev` or `libsecret-1-dev` and no sudo in the build session,
  so the headers were extracted into `~/.cache/locker-sysroot` and `scripts/dev-env.sh` points the compiler at them.
  On a normal machine: `sudo apt install libx11-dev libxkbfile-dev libsecret-1-dev`.
- Build cost on the dev machine (8 cores, 7.6 GB RAM): extensions `tsc -b` about 3 s, app bundle (esbuild, dev mode)
  18-35 s, peak memory about 1.25 GB. `yarn install` after the first one takes about 5 s.

## Day 1 (foundation): what was checked
- **Layout.** A Theia *perspective* (`PerspectiveContribution`, id `locker`) puts the chat in the main area, the
  chats list on the left and Files/Changes (explorer, source control) on the right. A window with no saved layout
  starts in it; afterwards Theia's normal layout restore keeps whatever the user left. Checked: same tabs, order
  and panel widths after a full restart.
- **Providers Theia AI supports out of the box** (no custom client code): Anthropic, OpenAI, Google Gemini
  (all three list their models themselves) and Ollama (set up under AI settings). **OpenRouter** runs through
  Theia AI's OpenAI-compatible client pointed at `https://openrouter.ai/api/v1`; Locker only adds the key
  handling, the model catalog and the choice of which models to register.
- **Keys.** Stored with Theia's `KeyStoreService` (keytar, i.e. libsecret / Secret Service on Linux) under the
  service name "Locker AI provider keys". The frontend can send a key but never read one back.
  - Without a keychain Theia silently keeps keys in memory. Locker detects that and says so on the page.
  - A key found as plain text in Theia AI's own settings is moved into the keychain when there is one.
  - A key in an environment variable (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_API_KEY`/`GEMINI_API_KEY`)
    is only used after the user says yes once (Theia AI's consent setting). The page shows that state.
  - A locked keychain only answers after the user unlocks it, so nothing at start-up waits more than 8 s for it.
- **Checked with a real Anthropic key** (cheap model, short prompts): the key tests green ("16 models are
  available"), a plain message gets a streamed answer (26 increments over about 3.4 s), and the coding agent
  reads the folder through tool calls that each ask for confirmation.
- **Checked against the real OpenRouter API without a key:** the model catalog loads (it is public) and a
  made-up key is rejected with "OpenRouter did not accept this key…".
- **Checked against `test/mocks/openrouter-mock.mjs`** (start Locker with
  `LOCKER_OPENROUTER_API_URL=http://127.0.0.1:4010/api/v1`): key test, suggested models, default-model
  fallback for a user who only has OpenRouter, streamed chat, and a tool-call round trip. Requests carry
  `HTTP-Referer` and `X-Title: Locker` and use the `system` role.
- **NOT checked yet: a real OpenRouter key.** Nobody has typed one in. Needs the user's key.
- Keys never showed up in the settings file or the log in any of these runs (grep).

## Day 2 (the agent): what was built and what was checked
- **The agent.** A chat agent of Locker's own (id `Locker`, the default agent) with its own system prompt. It
  reads and searches with Theia AI's workspace tools, edits with two tools of Locker's own
  (`locker_writeFile`, `locker_editFile`), runs commands with Theia AI's shell tool, and keeps a to-do list.
  Checked: the prompt that reaches the model has no unresolved placeholders and carries 9 tools.
- **Approvals.** An edit shows its diff *before* anything is written, with Allow / Deny. The arrow next to Allow
  offers "Allow for this Chat" and "Always Allow"; a lasting answer covers both edit tools. Commands always ask.
  Read-only tools (read, list, search, diagnostics, the to-do list) are allowed from the start, so a chat is not
  a wall of cards. Checked with a real model: ask for an edit, see the diff, Allow, the file changes; Deny
  leaves it alone; Stop while a card waits writes nothing and the step reads "Stopped: …", also after a restart.
  - The arrow menu is a native menu, which the headless test cannot click. The code path behind
    "Allow for this Chat" was run directly (three edits waiting, all three went through); the menu itself
    still needs one click on a real desktop.
- **Activity timeline.** Every tool call is one plain line ("Read src/greet.js", "Edited README.md +1 −5",
  "Ran npm test"), and an edit opens into its diff. Labels come from `common/tool-labels.ts`; biomes add their own.
- **Thinking.** Models that report their reasoning get a collapsed "Thinking" block above the answer. Checked
  with Claude Haiku 5.5: the reasoning selector next to the model picker starts on "Auto" and the block holds
  the model's summary. Nothing Locker-specific here; this is Theia AI's reasoning setting left at its default.
- **Changes tab** (right side). Every file the agent changed in the open chat, with +/− counts, the diff inline
  or as a full diff editor, and Keep / Undo per file plus Keep all / Undo all. Checked:
  - Undo puts back the text from before the chat first touched the file, also after several edits to it, and
    also when that text was empty. A file the agent created goes to the trash, and folders the agent had to
    make for it are removed when they are empty (a folder with anything else in it is left alone).
  - A file changed by hand after the agent's edit says so and asks before Undo throws those changes away.
  - Kept and undone entries stay gone after a restart; the rest of the list comes back with the chat.
  - Theia AI's own change box above the chat input is hidden, so there is one place for this, not two.
- **Chats are saved** by Theia AI under `~/.locker/workspace-metadata/<workspace>/chatSessions`. Checked: after
  a full restart the old chat is in the list under "Restored", opens with its timeline, and continues
  (read, approve an edit, approve `npm test`, summary).
- **Cost estimate** in the status bar ("≈ $0.04 this chat"; hover for tokens and where the prices come from).
  Token counts come from the provider's own usage numbers for every model call of a message; prices are a
  table in `common/cost/prices.ts` (checked 2026-12-19) or, for OpenRouter models, the prices OpenRouter lists.
  Checked: one message with four model calls came to $0.00213788, the same as working it out by hand from the
  usage numbers. Per-message totals are stored locally so an old chat keeps its number.
  - **Message budget** (`locker.agent.messageBudget`, default $1, 0 = off): when one message's estimate passes
    it, the agent pauses and says so in the chat. Checked with a tiny budget: paused after two steps, one notice.
  - Limits: the short call that names a chat is not counted. OpenAI-compatible providers and Gemini report no
    cache breakdown, so their estimates run high; Gemini's thinking tokens are probably not counted, which runs
    low. The number is an estimate and the UI always says so.
- **Provider keys and commands.** Commands the agent runs get an environment without `ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`, `GOOGLE_API_KEY`, `GEMINI_API_KEY` and `OPENROUTER_API_KEY`
  (`locker.agent.commandsSeeProviderKeys`, off by default, turns that off for people whose scripts need them).
- **Mock OpenRouter** now also answers `write file <path> with <text>` with an edit tool call, so the approval
  and Changes flows can be tested without spending anything. Checked on a fresh profile: key saved, models
  registered and still there after a restart, tool call and answer, cost from the mock's listed prices.
  OpenRouter sends usage numbers without being asked (their `usage.include` flag is deprecated), so no
  request setting is needed.
- Unit tests: `yarn --cwd theia-extensions/locker-core test` (plain `node --test`, no browser).

## Packages removed from the template's app, and why
- `@theia/ai-chatgpt`, `@theia/ai-copilot`, `@theia/ai-claude-code`, `@theia/ai-codex`: subscription sign-ins.
  Out of the beta until each provider's terms are checked (plan §1). Anthropic does not allow third-party
  products to offer claude.ai login.
- `@theia/ai-huggingface`, `@theia/ai-llamafile`: not on the provider list, and they put "no key" warnings in the chat.
- `@theia/ai-scanoss`, `@theia/scanoss`, `@theia/collaboration`: they send code to outside services, which does
  not fit "your code only goes to the provider you picked".
- `@theia/external-api`, `@theia/ai-external-api`, `@theia/ai-mcp-server`: optional local servers nobody asked for.
- `@theia/remote`, `@theia/remote-wsl`, `@theia/dev-container`, `@theia/plugin-dev`, `@theia/memory-inspector`:
  untested paths (keys and biome tools assume a local backend) or clutter.
- The template's updater and launcher extensions, browser and "next" apps, release and signing scripts,
  Windows/macOS packaging: the beta is a Linux AppImage without auto-update.
- Kept: `@theia/ai-ollama`, `@theia/ai-mcp` (+ UI and registry), `@theia/ai-history`, `@theia/ai-terminal`,
  `@theia/ai-code-completion` (inline completion stays off by default).

## Defaults Locker sets (`applications/electron/package.json`)
- `ai-features.AiEnable.enableAI: true` (Theia ships with AI off).
- `ai-features.chat.defaultChatAgent: "Locker"` (Theia has no default agent, so a plain message had no one to answer it).
- `ai-features.chat.toolConfirmation`: the read-only tools start as "always allow". Everything else asks.
- `redhat.telemetry.enabled: false` for the bundled Java extension.

## Testing without touching the real desktop
- Headless: `electron --ozone-platform=headless --ozone-override-screen-size=1600,1000 --remote-debugging-port=9333`,
  driven over the DevTools protocol with `puppeteer-core`. Without the screen-size flag the window is 200 px wide.
- Keychain: run the app inside `dbus-run-session` with a config that has **no service directories**, and start a
  throwaway `gnome-keyring-daemon --unlock` on that bus. With the default session config, D-Bus auto-starts a
  locked keyring and its password prompt, which blocks every keychain call.
- `THEIA_CONFIG_DIR` and `--user-data-dir` point at throwaway folders, so the real `~/.locker` is never used.

## Assumptions to confirm with the user
- The repository URL `https://github.com/sahilchess/locker` appears in the package files, the About box, the
  help links and the `HTTP-Referer` header sent to OpenRouter. The repository does not exist yet.

## Post-beta (cut or postponed)
- Sign-in with ChatGPT / GitHub Copilot subscriptions (terms not checked).
- An `OPENROUTER_API_KEY` environment variable (the other three providers have theirs through Theia AI).
- The workspace-trust dialog still says "Theia's Workspace Trust" and links to Theia's documentation.
- The Providers & keys tab is not restored after a restart (the chat is).
- OpenRouter models are registered even when the key was rejected; the error then only shows in the chat.
- The bundled Java extensions add about 470 MB and show their own "Create Java Project" hints in every project.
- "Allow for this Chat" is forgotten when the app restarts (Theia keeps it in memory only).
- The chat input still says "Ask a question", and "Manage models…" in the model picker opens Theia's AI
  configuration instead of Locker's Providers page.
- The notice about using a key from the environment can come back after "Stop using it".
- The Outline view sits in the right panel next to Files and Changes.
- Cost: count the chat-naming call, use OpenRouter's own `cost` field, and read cached-token details from
  OpenAI-compatible providers. Price table dates to look at again: 2027-01-12 (Gemini cache writes),
  2027-01-22 (Claude Opus 4.5 retires), 2027-05-07 (gemini-3.1-flash-lite).
