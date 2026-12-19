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
- `ai-features.chat.defaultChatAgent: "Coder"` (Theia has no default agent, so a plain message had no one to answer it).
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
