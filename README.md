# locker

[![hackatime](https://hackatime.hackclub.com/api/v1/badge/U05D9BJD4UC/project/locker)](https://hackatime.hackclub.com) [![hack club](https://img.shields.io/badge/hack_club-EC3750?style=flat&logo=hackclub&logoColor=white)](https://hackclub.com) [![latest release](https://img.shields.io/github/v/release/sahildasari/locker?include_prereleases&style=flat)](https://github.com/sahildasari/locker/releases) [![downloads](https://img.shields.io/github/downloads/sahildasari/locker/total?style=flat)](https://github.com/sahildasari/locker/releases) [![build](https://img.shields.io/github/actions/workflow/status/sahildasari/locker/release.yml?event=push&style=flat)](https://github.com/sahildasari/locker/actions/workflows/release.yml) [![mit license](https://img.shields.io/github/license/sahildasari/locker?style=flat)](LICENSE)

[![claude](https://img.shields.io/badge/claude-D97757?style=flat&logo=claude&logoColor=white)](https://claude.com) [![google gemini](https://img.shields.io/badge/gemini-4285F4?style=flat&logo=googlegemini&logoColor=white)](https://ai.google.dev) [![openai](https://img.shields.io/badge/openai-412991?style=flat)](https://platform.openai.com) [![openrouter](https://img.shields.io/badge/openrouter-6467F2?style=flat&logo=openrouter&logoColor=white)](https://openrouter.ai)

[![windows](https://img.shields.io/badge/windows-0078D4?style=flat)](https://github.com/sahildasari/locker/releases) [![linux](https://img.shields.io/badge/linux-FCC624?style=flat&logo=linux&logoColor=black)](https://github.com/sahildasari/locker/releases) [![frc](https://img.shields.io/badge/frc-009CD7?style=flat&logo=first&logoColor=white)](https://www.firstinspires.org/robotics/frc) [![godot 4](https://img.shields.io/badge/godot_4-478CBF?style=flat&logo=godotengine&logoColor=white)](https://godotengine.org) [![eclipse theia](https://img.shields.io/badge/eclipse_theia-2C2255?style=flat)](https://theia-ide.org) [![electron](https://img.shields.io/badge/electron-47848F?style=flat&logo=electron&logoColor=white)](https://www.electronjs.org) [![typescript](https://img.shields.io/badge/typescript-3178C6?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org)

a tool that puts the ai agent first. open a folder, talk to an ai that can read and edit your code and switch **biomes** (frc, godot, general) that give the ai the tools for what you are building. you bring your api key. i made this becuase i always wanted a chat wrapper for my ai that uses api keys.

![locker screen](docs/images/locker-godot.png)

> **status: beta (`beta`).** very rough around the edges. please submit issues for what breaks.

## install

go to the [releases page](https://github.com/sahildasari/locker/releases). locate **v0.0.2-beta** (the newest release appears at the top). under **assets**, download the file that matches your computer. skip the 'source code' files, because those are only for building the program yourself.

### windows

1. download `Locker-Setup-0.0.2-beta-x64.exe` (350 mb) and run it.

2. choose an instalation location (no administrator rights required). locker will launch automaticaly when the installer completes and you will find it in the start menu and on the desktop.

### linux

locker comes as a file for linux (an appimage). there is nothing to unpack and no installer.

1. download `Locker-0.0.2-beta-x86_64.AppImage` (450 mb) or use a terminal:

```sh

curl -LO https://github.com/sahildasari/locker/releases/download/v0.0.2-beta/Locker-0.0.2-beta-x86_64.AppImage

```

2. make it runnable. start it:

```sh

cd ~/Downloads        # or wherever the file landed

chmod +x Locker-0.0.2-beta-x86_64.AppImage

./Locker-0.0.2-beta-x86_64.AppImage

```

in a file manager you can also right‑click the file, open **properties**, check **allow executing file as program** (or **executable as program**) and then double‑click it.

a snap store version (`locker-ide`) is pending the store's approval.

**start using it**

1. on the start screen, paste an api key from anthropic, openrouter, openai or google. press **test** to confirm.

2. choose a project folder or select a biome card (general, frc, godot) to open a folder in that biome.

3. type what you want in the chat. the agent will read your project automatically and will ask for permision before it alters a file or runs a command.

good to know:

- linux: appimages require fuse 2. if the app fails to start, install `libfuse2` (or `libfuse2t64` on ubuntu 24.04 and newer). without fuse you can extract the file once using `--appimage-extract`. then start `squashfs-root/AppRun`.

- keys are stored in your system keychain (windows credential manager, gnome keyring or kwallet on linux).

- on launch, the bundled editor extentions are copied to `.locker` in your home folder (about 470 mb), which may take a little longer.

- the program does not update automatically. to update, download the file manually. (i am working on this)

## features

- **agent-first layout.** the chat is on the left, the conversation apears in the middle and your project's files are on the right.

- **keys.** anthropic (claude), openrouter, **openai** and **google gemini**.

allow the command once, for the chat or always, before it runs.

- **you can see what it is doing.** each step appears as a line such as "read src/main.py" or "edited readme.md +3 −1". the model writes its thoughts above the answer when it shares them and there is a stop button.

- **changes tab.** every file that the agent touched during a chat is shown as a diff, with options to keep or undo for each file or for all files.

- **chats are saved** on your computer. resume after you restart the program.

- **cost estimate** per chat appears in the status bar. a budget is set for each message (default $1). when the budget is reached, the agent pauses. you can change it.

- **biomes.** a biome supplies the agent with the knowlege, tools and buttons needed for a type of project. locker selects the biome when it reconises the folder and the top bar always shows which biome you are using.

**frc**: the agent checks your project, looks up classes in *your installed* wpilib before writing code, then builds with wpilib's jdk. build and deploy buttons are availible (deploy asks first). you must have installed wpilib for this to work.

**godot**: the agent reads your project, looks up calls in *your installed* godot 4 and can run the game without a window to see errors. run game and open in godot buttons are available. gdscript is checked in the editor.

**general** for everything else.

- **themes.** five built‑in themes (graphite, midnight lab, paper, pit lane, pixel grove) colour the app, the chat and your code. create your own on the themes page with a preview and share it as a small file (export and import). each biome can use its theme.

- **everything a regular ide has**: an editor, terminal, search, git and extensions from [vsx](https://open-vsx.org), because locker is built on [eclipse theia](https://theia-ide.org).

known gaps in this beta are listed at the end of [docs/notes.md](docs/notes.md).

## not affiliated

locker is an independant project. locker is not affiliated with/endorsed by anthropic, openai, google, openrouter, first, wpilib, the godot foundation or the eclipse foundation. their names are listed only to indicate the tools locker works with.

## license

[mit](LICENSE). locker is built on the [theia ide](https://github.com/eclipse-theia/theia-ide) template; see [notice.md](NOTICE.md).
