# Locker

[![Hackatime](https://hackatime.hackclub.com/api/v1/badge/U05D9BJD4UC/project/locker)](https://hackatime.hackclub.com) [![Hack Club](https://img.shields.io/badge/Hack_Club-EC3750?style=flat&logo=hackclub&logoColor=white)](https://hackclub.com) [![Latest release](https://img.shields.io/github/v/release/sahildasari/locker?include_prereleases&style=flat)](https://github.com/sahildasari/locker/releases) [![Downloads](https://img.shields.io/github/downloads/sahildasari/locker/total?style=flat)](https://github.com/sahildasari/locker/releases) [![Build](https://img.shields.io/github/actions/workflow/status/sahildasari/locker/release.yml?event=push&style=flat)](https://github.com/sahildasari/locker/actions/workflows/release.yml) [![MIT license](https://img.shields.io/github/license/sahildasari/locker?style=flat)](LICENSE)

[![Claude](https://img.shields.io/badge/Claude-D97757?style=flat&logo=claude&logoColor=white)](https://claude.com) [![Google Gemini](https://img.shields.io/badge/Gemini-4285F4?style=flat&logo=googlegemini&logoColor=white)](https://ai.google.dev) [![OpenAI](https://img.shields.io/badge/OpenAI-412991?style=flat)](https://platform.openai.com) [![OpenRouter](https://img.shields.io/badge/OpenRouter-6467F2?style=flat&logo=openrouter&logoColor=white)](https://openrouter.ai)

[![Windows](https://img.shields.io/badge/Windows-0078D4?style=flat)](https://github.com/sahildasari/locker/releases) [![Linux](https://img.shields.io/badge/Linux-FCC624?style=flat&logo=linux&logoColor=black)](https://github.com/sahildasari/locker/releases) [![FRC](https://img.shields.io/badge/FRC-009CD7?style=flat&logo=first&logoColor=white)](https://www.firstinspires.org/robotics/frc) [![Godot 4](https://img.shields.io/badge/Godot_4-478CBF?style=flat&logo=godotengine&logoColor=white)](https://godotengine.org) [![Eclipse Theia](https://img.shields.io/badge/Eclipse_Theia-2C2255?style=flat)](https://theia-ide.org) [![Electron](https://img.shields.io/badge/Electron-47848F?style=flat&logo=electron&logoColor=white)](https://www.electronjs.org) [![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org)

A tool that puts the AI agent first. Open a folder, talk to an AI that can read and edit your code and switch **biomes** (FRC, Godot, General) that give the AI the tools for what you are building. You bring your API key. I made this because i always wanted a chat wrapper for my ai that uses API keys.

![Locker screen](docs/images/locker-godot.png)

> **Status: beta (`beta`).** very rough around the edges. please submit issues for what breaks
## Install

Go to the [releases page](https://github.com/sahilchess/locker/releases). Locate **v0.0.2-beta** (the newest release appears at the top). Under **Assets**, download the file that matches your computer. Skip the 'Source code' files, because those are only for building the program yourself.

### Windows

1. Download `Locker-Setup-0.0.2-beta-x64.exe` ( 350 MB) and run it.

2. Choose an installation location (no administrator rightsre required). Locker will launch automatically when the installer completes and you will find it in the Start menu and on the desktop.

### Linux

Locker comes as a file for Linux (an AppImage). There is nothing to unpack and no installer.

1. Download `Locker-0.0.2-beta-x86_64.AppImage` ( 450 MB) or use a terminal:

```sh

curl -LO https://github.com/sahilchess/locker/releases/download/v0.0.2-beta/Locker-0.0.2-beta-x86_64.AppImage

```

2. Make it runnable. Start it:

```sh

cd ~/Downloads        # or wherever the file landed

chmod +x Locker-0.0.2-beta-x86_64.AppImage

./Locker-0.0.2-beta-x86_64.AppImage

```

In a file manager you can also right‑click the file, open **Properties**, check **Allow executing file as program** (or **Executable as Program**) and then double‑click it.

A Snap Store version (`locker-ide`) is pending the stores approval.

**Start using it**

1. On the start screen, click **Add a ** and paste an API key from Anthropic, OpenRouter, OpenAI or Google (see [Bring your own key](#bring-your-own-key)). Press **Test** to confirm the works.

2. Click ** folder** and choose a project or select a biome card (General, FRC, Godot) to open a folder in that biome.

3. Type what you want in the chat. The agent will read your project automatically and will ask for permission before it alters a file or runs a command.

Good to know:

- Linux: AppImages require FUSE 2. If the app fails to start, install it with `sudo install libfuse2` (or `libfuse2t64` on Ubuntu 24.04 and newer). Without FUSE you can extract the file once using `--appimage-extract`. Then start `squashfs-root/AppRun`.

- Keys are stored in your system keychain (Windows Credential Manager, GNOME Keyring or KWallet on Linux).

- On the launch, the bundled editor extensions are copied to `.locker` in your home folder (about 470 MB), which may take a little longer.

- The program does not update automatically. To update, download the file manually. (i am working on this)

## Features

- **Agent-first layout.** The chat is on the left, the conversation appears in the middle and your projects files are on the right.

- **. Keys.** Anthropic (Claude), OpenRouter, **OpenAI** and **Google Gemini** (status.

The command before it runs one. Allow once, for the chat or always.

- **You can see what it is doing.** Each step appears as a line such as "Read src/main.py" or "Edited README.md +3 −1”. The model writes its thoughts above the answer when it shares them and there is a Stop button.

- **Changes tab.** Every file that the agent touched during a chat is shown as a diff, with options to Keep or Undo for each file or for all files.

- **Chats are saved** on your computer. Resume after you restart the program.

- **Cost estimate** per chat appears in the status bar. A budget is set for each message (default $1). When the budget is reached, the agent pauses. You can change it

- **Biomes.** A biome supplies the agent with the knowledge, tools and buttons needed for a type of project. Locker selects the biome when it recognises the folder and the top bar always shows which biome you are using.

**FRC**: the agent checks your project. Looks up classes in *your installed* WPILib before writing code, then builds with WPILibs JDK. Build and Deploy buttons are available (Deploy asks first). you must have installed wpilib for this to work.

**Godot**: the agent reads your project, looks up calls in *your installed* Godot 4 and can run the game without a window to see errors. Run game and Open in Godot buttons are available. Gdscript is checked in the editor.

**General** for everything else

- **Themes.** Five built‑in themes (Graphite, Midnight Lab, Paper, Pit Lane, Pixel Grove) colour the app, the chat and your code. Create your own on the Themes page with a preview and share it as a small file (export and import). Each biome can use its theme.

- **Everything a regular IDE has**: an editor, terminal, search, git and extensions from [ VSX](https://open-vsx.org), because Locker is built on [Eclipse Theia](https://theia-ide.org).

Known gaps in this beta are listed at the end of [docs/notes.md](docs/notes.md).

## Not affiliated

Locker is an independent project. Locker is not affiliated with. Endorsed by Anthropic, OpenAI, Google, OpenRouter, FIRST, WPILib, the Godot Foundation or the Eclipse Foundation. Their names are listed only to indicate the tools Locker works with.

## License

[MIT](LICENSE). Locker is built on the [Theia IDE](https://github.com/eclipse-theia/theia-ide) template; see [NOTICE.md](NOTICE.md).
