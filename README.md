# Locker

An agent-first AI IDE. Open a folder, chat with an AI that reads and edits your code, and switch
**biomes** (FRC, Godot, General) that give the AI the right tools for what you are building.
You bring your own API key.

![Locker in the Godot biome: chats on the left, the chat in the middle, a script open beside it and the project files on the right](docs/images/locker-godot.png)

> **Status: beta (`v0.0.2-beta`).** It works, and it has rough edges. Windows and Linux.
> Please report what breaks.

## Install

Open the [releases page](https://github.com/sahilchess/locker/releases) and find **v0.0.2-beta** (the newest
release is at the top). Under **Assets**, download the file for your computer. Ignore the "Source code" files;
those are only for building it yourself.

### Windows

1. Download `Locker-Setup-0.0.2-beta-x64.exe` (about 350 MB) and open it.
2. Windows may say **"Windows protected your PC"**, because the installer is not code-signed yet. Click
   **More info**, then **Run anyway**.
3. Pick where to install it (no admin rights needed). Locker starts when the installer finishes, and it is in
   the Start menu and on the desktop afterwards.

### Linux

Locker is a single file for Linux (an AppImage). Nothing to unpack, no installer.

1. Download `Locker-0.0.2-beta-x86_64.AppImage` (about 450 MB), or from a terminal:

   ```sh
   curl -LO https://github.com/sahilchess/locker/releases/download/v0.0.2-beta/Locker-0.0.2-beta-x86_64.AppImage
   ```

2. Make it runnable and start it:

   ```sh
   cd ~/Downloads        # or wherever the file landed
   chmod +x Locker-0.0.2-beta-x86_64.AppImage
   ./Locker-0.0.2-beta-x86_64.AppImage
   ```

   In a file manager you can instead right-click the file, open **Properties**, tick **Allow executing file
   as program** (or **Executable as Program**), and double-click it.

A Snap Store version (`locker-ide`) is waiting for the store's approval.

**Start using it**

1. On the start screen, click **Add a key** and paste an API key from Anthropic, OpenRouter, OpenAI or Google
   (see [Bring your own key](#bring-your-own-key)). Press **Test** to check it.
2. Click **Open folder** and pick a project, or pick a biome card (General, FRC, Godot) to open a folder in it.
3. Type what you want in the chat. The agent reads your project on its own and asks before it changes a file or
   runs a command.

Good to know:

- Linux: AppImages need FUSE 2. If the app does not start, install it (`sudo apt install libfuse2`, or `libfuse2t64`
  on Ubuntu 24.04 and newer). Without FUSE you can unpack the file once with `--appimage-extract` and start
  `squashfs-root/AppRun`.
- Keys are kept in your system keychain (Windows Credential Manager; GNOME Keyring or KWallet on Linux, which
  run on the usual desktops).
- The first start copies the bundled editor extensions to `.locker` in your home folder (about 470 MB), so it takes a little longer.
- There is no auto-update. To update, download the new file.

## What works today

- **Agent-first layout.** Chats on the left, the conversation in the middle, your project's files on the right.
- **Providers & keys.** Anthropic (Claude), OpenRouter, OpenAI and Google Gemini, each with a Test button.
  Keys are stored in your system keychain, never in a settings file.
- **An agent that asks first.** It reads your project on its own, and shows you the diff before it changes a
  file and the command before it runs one. Allow once, for the chat, or always.
- **You can see what it is doing.** Each step is one plain line ("Read src/main.py", "Edited README.md +3 −1"),
  with the model's thinking above the answer when the model shares it, and a Stop button.
- **Changes tab.** Every file the agent touched in a chat, as a diff, with Keep and Undo per file or for all.
- **Chats are saved** on your computer and continue after a restart.
- **Cost estimate** per chat in the status bar, and a budget per message (default $1) that pauses the agent.
- **Biomes.** A biome gives the agent the knowledge, tools and buttons for one kind of project. Locker offers
  the right one when it recognises the folder, and the bar at the top always shows which one you are in.
  - **FRC**: the agent checks your project and looks classes up in *your installed* WPILib before it writes
    code, then builds with WPILib's JDK. Build and Deploy buttons (Deploy always asks first).
  - **Godot**: the agent reads your project, looks calls up in *your installed* Godot 4, and can run the game
    without a window to see the errors. Run game and Open in Godot buttons, and GDScript checking in the editor.
  - **General** for everything else.
- **Themes.** Five built in (Graphite, Midnight Lab, Paper, Pit Lane, Pixel Grove) that colour the whole app, the chat
  and your code. Make your own on the Themes page with a live preview, and share it as a small file
  (export and import). Each biome can bring its theme along.
- **Errors in plain words.** A rejected key, an empty balance, a rate limit or a model that cannot use tools
  is explained in the chat with what to do next. The provider's own message is one click away.
- **Everything a regular IDE has**: editor, terminal, search, git and extensions from [Open VSX](https://open-vsx.org),
  because Locker is built on [Eclipse Theia](https://theia-ide.org).

Known gaps in this beta are listed at the end of [docs/notes.md](docs/notes.md).

## Bring your own key

Locker has no account and no servers of its own.

- Your messages and code go from your computer straight to the AI provider you picked, and nowhere else.
- Locker collects no telemetry and no analytics. Extensions you install yourself may have their own settings.
- You pay your provider directly for what you use. Any cost Locker shows is an estimate.

Where to get a key: [Anthropic](https://platform.claude.com/settings/keys),
[OpenRouter](https://openrouter.ai/settings/keys) (one key for many models, including some free ones),
[OpenAI](https://platform.openai.com/api-keys), [Google Gemini](https://aistudio.google.com/apikey).
Local models through Ollama can be set up under **AI settings**.

Locker's own agent works with API keys only; it cannot sign in with a Claude, ChatGPT or Copilot subscription.
If you have Claude Code installed, **Providers & keys** has a button that opens it in a terminal next to your
files, where it uses its own sign-in.

## Build from source

You need Linux, Node.js 24 or newer, yarn 1.x, Python 3 and a C/C++ compiler, plus a few headers:

```sh
sudo apt install libx11-dev libxkbfile-dev libsecret-1-dev
```

Then, in a clone of this repository:

```sh
yarn install
yarn build:dev          # compiles the extensions and the app, takes a few minutes the first time
yarn download:plugins   # fetches the bundled editor extensions (about 470 MB)
yarn electron start
```

Without sudo, `scripts/dev-env.sh` explains how to point the compiler at locally unpacked headers.

To make the AppImage yourself: `yarn build` and then `yarn electron package`. The file lands in
`applications/electron/dist/`.

Tests: `yarn --cwd theia-extensions/locker-core test`, and the same for `locker-biomes` and `locker-themes`.

## Repository layout

| Path | What it is |
|---|---|
| `applications/electron` | The desktop app: which extensions it bundles, its defaults, packaging |
| `theia-extensions/locker-core` | The agent and its approvals, the Changes tab, the cost estimate, the layout, and AI provider keys |
| `theia-extensions/locker-biomes` | The biome bar and picker, and the FRC and Godot tools the agent gets |
| `theia-extensions/locker-themes` | The theme engine, the four built-in themes and the Themes page |
| `theia-extensions/product` | Name, icons, start screen and About box |
| `biomes` | One folder per biome: `manifest.json` and the text the agent is given |
| `themes` | The built-in themes as `.lockertheme.json` files, as examples for your own |
| `test/fixtures` | A small robot project and a small Godot game that the tests and checks run against |
| `test/mocks` | A stand-in OpenRouter server for testing without a key |
| `docs/notes.md` | A running log of what was checked while building |

## Not affiliated

Locker is an independent project. It is not affiliated with or endorsed by Anthropic, OpenAI, Google,
OpenRouter, FIRST, WPILib, the Godot Foundation or the Eclipse Foundation. Their names appear only to say
what Locker works with.

## License

[MIT](LICENSE). Locker is built on the [Theia IDE](https://github.com/eclipse-theia/theia-ide) template;
see [NOTICE.md](NOTICE.md).
