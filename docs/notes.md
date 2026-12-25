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

## Day 2 follow-up: fixes from a second read of the agent code
A review of the Day 2 code (by reading it, not running it) found real holes. Fixed and checked in the app:
- **A project could pre-approve the agent.** Theia merges `ai-features.chat.toolConfirmation` from every settings
  file, including `.vscode/settings.json` inside the project, which a cloned repository can ship and which the
  agent could write. Now the approval modes and the shell allow/deny lists are read from the user's own settings
  only, and "Always allow" is saved there too. `locker.agent.messageBudget` and
  `locker.agent.commandsSeeProviderKeys` are user-level settings for the same reason. Checked: with all of these
  set in the project's settings file, an edit still asks, the budget is still $1, and "Always allow" lands in the
  user's `settings.json`.
- **The edit tools refuse `.vscode/`, `.theia/`, `.locker/` and `.git/`** inside a project, and refuse to write
  through a symbolic link (it can point outside the project). The agent is told to ask the user instead.
  Cost: the agent cannot edit `.vscode/launch.json` or `tasks.json` for now.
- **Undo could throw away a hand edit** made between two agent edits to the same file. The Changes tab now
  remembers that somebody else changed the file and asks before Undo. Checked: agent writes, hand edit, agent
  reads and writes again, Undo asks.
- **"Deny for this Chat" rewrote earlier steps** as denied (and "Allow…" showed denied ones as done). A finished
  step now keeps its own result. Checked both ways.
- **An edit could land on the wrong line** when the text to replace only matched with different whitespace and
  matched more than once. Such an edit is refused with a request for more context.
- **The message budget** is now checked in every chat, not only the open one (not checked in the app yet).
- Smaller: a failed move to the trash no longer deletes for good; a file that cannot be read is no longer taken
  for a new file; binary files are refused; paths like `a/./b` and `a/b` are one file.
- Known and left for later: cost estimates for OpenAI, Gemini and OpenRouter count cached tokens at the full
  price (an upper bound); hiding provider keys from commands is a guard against accidents, not a wall
  (a command can still read the parent process's environment under `/proc`, and on Windows it does nothing);
  `ai-features.workspaceFunctions.allowedExternalPaths` is still read from a trusted project's settings.

## Day 3 (biomes and FRC): what was built and what was checked
- **A biome is a folder of plain files**: `biomes/<id>/manifest.json` (name, icon, colour, how to detect a
  project, tools for the agent, buttons, starter prompts, theme) and `agent.md` (what the agent is told).
  The start script tells the backend where they are (`LOCKER_BIOMES_DIR`); they ship next to the app, outside
  the archive. Three exist: General, FRC, Godot. A broken manifest is reported and skipped, never fatal.
- **Biome bar** across the top (it takes the place of Theia's toolbar): the biome (click to switch), the folder,
  the biome's buttons. Also: "Biomes" in the sidebar, biome cards on the start screen (pick one, then the
  folder you open starts in it), and `Switch Biome…` in the command palette.
- **Auto-detect.** A folder with a WPILib `build.gradle` or a `project.godot` gets a chip in the bar: "This looks
  like an FRC project. Enter the FRC biome" (or ×). The choice is remembered per folder.
  `locker.biomes.offerDetected` turns the chip off.
- **Entering a biome** adds the biome's text to the agent's system prompt, attaches its tools, shows its
  buttons and example requests, and switches to its theme ("Match theme to biome", on by default; a theme you
  pick by hand stays until you enter a biome yourself).
- **A project's own `.locker/locker-biome.json`** can name the biome and add notes for the agent. It only counts
  in a folder you trust, the notes are marked as coming from the repository, and `~{…}` / `{{…}}` in them are
  defused so they cannot attach tools or pull in variables. Checked with a file that tried both.
- **FRC tools**, all reading what is on this computer, nothing from the network:
  - `frc_project_info`: WPILib year, language, team number, vendor libraries, Commands v2 or v3, the JDK.
  - `frc_wpilib_api`: looks classes and methods up in the source jars of the installed WPILib, so imports and
    signatures are this season's (`org.wpilib…` in 2027), not what the model remembers.
  - `frc_gradle_build`: `./gradlew build` with WPILib's JDK; asks before it runs; the step shows
    "BUILD SUCCESSFUL" or the first errors.
  - Build tools and buttons get an environment without the AI provider keys.
- **Buttons** run in an ordinary terminal ("FRC: Build"): Build uses WPILib's JDK; Deploy asks first; neither
  runs in a folder you have not trusted. Checked: Build prints `BUILD SUCCESSFUL`.
- **End-of-day check** (Claude Haiku 5.5, a copy of `test/fixtures/robot-2027`): "add an arm subsystem with a PID
  controller". The agent called `frc_project_info`, then `frc_wpilib_api` seven times (PIDController, the motor
  package, `Subsystem.run`…) before writing anything, asked before each of two edits and before the build, and
  `frc_gradle_build` came back `BUILD SUCCESSFUL`. The new file imports only `org.wpilib.*`; building it again
  by hand passes. About $0.01.
- Not Locker's doing but visible: the Java extension asks about Red Hat telemetry in a toast (fixed on day 5).
- Unit tests: `yarn --cwd theia-extensions/locker-biomes test` (248 tests: manifests and detection, the backend
  service, the FRC tools against the fixture, the Godot tools against the fixture and the installed Godot; one
  slow real Gradle build is opt-in).

## Day 4 (Godot and themes): what was built and what was checked
- **Theme engine.** A theme is one small file (`themes/*.lockertheme.json`): interface colours, chat colours,
  seven code colours, fonts, corner radius and density. Locker turns it into a full editor theme, so one file
  colours the panels, the chat, the terminal and the code. Applying is live, no restart.
- **Five built-in themes**: Graphite (default, neutral greys), Midnight Lab, Paper (light), Pit Lane, Pixel Grove. Checked each one on
  the editor background, the chat, the bars, the accent, the code colours, the corners and the fonts.
- **Themes page** (sidebar → Themes): pick a theme, or make your own with a live preview. Wrong values are
  explained next to the field ("is not a hex color like #7c5cff"), and text that would be hard to read on its
  background is pointed out. Your own themes are
  kept in your user settings. **Export** writes a `.lockertheme.json`; **Import** reads one, and a file is data
  only: unknown or broken parts are listed in a dialog and nothing is applied.
- **Checked**: made a theme, exported it, deleted it, imported it: the same theme came back, it applied to the
  interface, the chat and the code (a keyword in the chosen colour), and it was still there after a restart.
- **Theme follows biome**: Pit Lane in FRC, Pixel Grove in Godot, Graphite in General. A theme picked by
  hand stays until you enter a biome yourself. `locker.themes.matchBiome` turns it off.
- **Godot tools**, all local:
  - `godot_project_info`: Godot version of the project, main scene, autoloads, input actions, scripts and scenes.
  - `godot_api`: looks classes, methods and properties up in the API of *the installed* Godot (asked from the
    engine itself the first time, then cached), so the agent writes Godot 4 calls, not Godot 3 ones.
  - `godot_scene_tree`: the nodes of a scene file with their types and scripts.
  - `godot_run_game`: runs the game without a window for a few seconds and returns the errors and warnings;
    asks before it runs.
- **Buttons**: "Run game" and "Open in Godot", in a terminal like the FRC ones.
- **Finding Godot**: the `locker.godot.path` setting (or `LOCKER_GODOT_PATH`), then `godot`/`godot4` on the
  PATH, then the Flatpak (`org.godotengine.Godot`), then a few usual install folders.
- **GDScript in the editor**: the `godot-tools` extension is bundled from Open VSX (MIT). It wants the path of
  one program, so the first time a Godot project is opened Locker fills in `godotTools.editorPath.godot4`
  (for a Flatpak it writes a two-line launcher script to `~/.locker/bin/godot`), and
  `godotTools.lsp.headless` is on by default, so the extension starts Godot's language server itself without
  opening the Godot editor. Checked on a new profile: no "invalid executable" message, the status bar says
  "Connected", a deliberate syntax error is underlined, and the Godot process ends when Locker closes.
- **End-of-day check** (Claude Haiku 5.5, a copy of `test/fixtures/godot-4.7`): "make the player
  double-jump". The agent called `godot_project_info`, read `player.gd`, proposed one edit (+10 −2: a jump
  counter that resets on the floor), and `godot_run_game` came back with no errors. Godot's own
  `--check-only` accepts the script. Under $0.01.
- Seen in that check: the model sent a malformed list of edits four times before getting it right, and each
  time an approval card appeared for an edit that could not work. Fixed on day 5.
- Limits: the `godot-tools` icon shows in the left bar in every project; its "restart extension host" button
  and jumping from the Godot editor to a line are VS Code features that do nothing here; it only wakes up when
  `project.godot` is in the top folder.
- The fixture is a small game made for this repository out of plain shapes, with no outside art.
- Unit tests: `locker-themes` 94, `locker-biomes` 249 (one opt-in), `locker-core` 175.

## Day 5 (polish and the AppImage): what was built and what was checked
- **Errors in plain words.** A failed reply shows a card in the chat: a short title, one or two sentences with
  what to do, an "Open Providers & keys" button when the fix is there, and the provider's own message under
  "Details" with anything that looks like a key hidden. Eleven kinds are told apart (rejected key, no credit,
  rate limit, provider busy, no tool support, unknown model, chat too long, reply cut off, declined, network,
  stopped); anything else is shown with the provider's own words, shortened. The wording of each provider's errors comes from their documentation, their SDKs and a few test
  calls with made-up keys. Theia's pop-up with the raw error is no longer shown while the chat is on screen.
  Checked in the app against the stand-in server: 401, 402, 404 (no tool support) and 429.
- **Open Claude Code.** Locker's own agent takes API keys only. When the `claude` program is installed,
  Providers & keys shows a card with a button that opens a terminal in the project and starts it there, where it
  uses its own sign-in. Also in the command palette. The terminal is an ordinary one: it has the same
  environment as any other terminal in Locker.
- **Red Hat's telemetry question** no longer appears: Locker answers "no" once in the user's settings. A user
  who turns it on later is left alone. Checked: Java support starts ("Java: Ready") and nothing is asked.
- **An edit call that cannot be read** (small models sometimes send a broken list of edits) goes back to the
  model with the reason straight away. Before, the user was asked to approve an edit that could not work.
  Every edit that can be read still asks.
- **Godot project summary** now says which folder name file paths start with; the model used to try the
  game's name first.
- **Packaging.** `yarn build && yarn electron package` makes `applications/electron/dist/Locker-0.0.1-beta-x86_64.AppImage`
  (about 390 MB). The build is minified with no source maps, the archive holds no `node_modules`, the biomes and the
  98 bundled extensions sit next to it, and no update address is written into the app.
- **Checked from the AppImage** (headless, throwaway profiles, never the real `~/.locker`):
  - New profile: the start screen is up about 6 seconds after the first start (which copies the extensions),
    a key saved on the Providers page lands in the keychain and not in the settings or the log, survives a
    restart, and a first message gets its streamed answer.
  - Day 2: "create hello.py and run it" (Claude Haiku 5.5): asked before the write and before the command,
    showed the diff, reported the output. Stand-in model: write, Changes tab, Undo.
  - Day 3: "add an arm subsystem with a PID controller" on a fresh copy of the robot fixture: build passed in
    the app and again by hand; only `org.wpilib.*` imports. About $0.01.
  - Day 4: "make the player double-jump" on a fresh copy of the Godot fixture, twice: the game ran with no
    errors and Godot's own check accepts the script. The four themes apply; a custom theme was saved, exported,
    deleted and imported back identical, coloured the code, and was still selected after a restart.
  - Closing the window the normal way leaves no process behind and the biome of the folder is remembered.
- Unit tests at the tag: `locker-core` 193, `locker-biomes` 249 (one opt-in), `locker-themes` 94.
- Not checked: a real OpenRouter, OpenAI or Google key (no keys here; the stand-in server and the unit tests
  cover the code paths), the budget pause in a chat that is not on screen, native menus and file dialogs
  (the checks ran without a screen), any system other than this one (Zorin OS 18), and starting the AppImage
  by double-click from a file manager.

## Layout (agent first, not an editor with a chat bolted on)

- No icon strips. Each side panel has a row of tabs in its header instead (`locker-side-panel.ts`): the left
  side holds Chats, Search, Debug, Extensions and Testing; the right holds Files, Git, Outline and Changes. The
  open view is named, the rest are icons, and Files and Changes are always named.
- The buttons at the right of the top bar show and hide the chats, the terminal and the files. A hidden side
  panel takes no space at all.
- Files open beside the chat (`locker-editor-placement.ts`): the first one splits the middle to the right of the
  chat, later ones join it as tabs. A caller that asks for a place still gets it.
- The chat has no avatars, names or model chips; your message is a box, the answer is plain text, and the
  column is at most 860px wide. Buttons are filled with the text colour, not the accent; the accent is kept for
  focus, links and selection.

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
- `ai-features.chat.toolConfirmation`: the read-only tools start as "always allow", including the biome tools
  that only look things up. Everything else asks.
- `defaultTheme: "locker-graphite"`.
- `redhat.telemetry.enabled: false` for the bundled Java extension.
- `godotTools.lsp.headless: true`, so the Godot extension starts the language server without the Godot editor.

## Testing without touching the real desktop
- Headless: `electron --ozone-platform=headless --ozone-override-screen-size=1600,1000 --remote-debugging-port=9333`,
  driven over the DevTools protocol with `puppeteer-core`. Without the screen-size flag the window is 200 px wide.
- Keychain: run the app inside `dbus-run-session` with a config that has **no service directories**, and start a
  throwaway `gnome-keyring-daemon --unlock` on that bus. With the default session config, D-Bus auto-starts a
  locked keyring and its password prompt, which blocks every keychain call.
- `THEIA_CONFIG_DIR` and `--user-data-dir` point at throwaway folders, so the real `~/.locker` is never used.

## Assumptions to confirm with the user
- The repository URL `https://github.com/sahildasari/locker` appears in the package files, the About box, the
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
- When the model sends an edit whose text is not in the file, answer it with the error straight away instead
  of showing an approval card first (done for edits whose arguments cannot be read at all).
- Hide the Godot extension's icon outside Godot projects.
- Set a desktop name so that desktops tie the running window to the launcher entry (electron-builder warns
  about it), and offer a `.desktop` file or an installer.
- The Claude Code terminal passes on `ANTHROPIC_API_KEY` when it is set in the environment Locker was started
  from, like every terminal; Claude Code then asks which to use.
- Small models sometimes get "checking for problems" or a first file read wrong and try again; the steps show
  as warnings in the chat.
- Windows and macOS builds.
- Cost: count the chat-naming call, use OpenRouter's own `cost` field, and read cached-token details from
  OpenAI-compatible providers. Price table dates to look at again: 2027-01-12 (Gemini cache writes),
  2027-01-22 (Claude Opus 4.5 retires), 2027-05-07 (gemini-3.1-flash-lite).
