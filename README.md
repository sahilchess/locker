# Locker

An agent-first AI IDE. Open a folder, chat with an AI that reads and edits your code, and switch
**biomes** (FRC, Godot, General) that give the AI the right tools for what you are building.
You bring your own API key.

> **Status: pre-release.** `v0.0.1-beta` is being built. Expect rough edges and missing pieces.
> Linux only for now.

## What works today

- **Agent-first layout.** Chats on the left, the conversation in the middle, your project's files on the right.
- **Providers & keys.** Anthropic (Claude), OpenRouter, OpenAI and Google Gemini, each with a Test button.
  Keys are stored in your system keychain, never in a settings file.
- **Chat with streaming answers**, a model picker, and a default-model setting. The coding agent can read
  your project and asks before it runs a tool.
- **Everything a regular IDE has**: editor, terminal, search, git and extensions from [Open VSX](https://open-vsx.org),
  because Locker is built on [Eclipse Theia](https://theia-ide.org).

Still to come before the beta: the biome picker with the FRC and Godot tools, themes with a custom theme
editor, a Changes view for the agent's edits, and a packaged AppImage.

## Bring your own key

Locker has no account and no servers of its own.

- Your messages and code go from your computer straight to the AI provider you picked, and nowhere else.
- Locker collects no telemetry and no analytics. Extensions you install yourself may have their own settings.
- You pay your provider directly for what you use. Any cost Locker shows is an estimate.

Where to get a key: [Anthropic](https://platform.claude.com/settings/keys),
[OpenRouter](https://openrouter.ai/settings/keys) (one key for many models, including some free ones),
[OpenAI](https://platform.openai.com/api-keys), [Google Gemini](https://aistudio.google.com/apikey).
Local models through Ollama can be set up under **AI settings**.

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

## Repository layout

| Path | What it is |
|---|---|
| `applications/electron` | The desktop app: which extensions it bundles, its defaults, packaging |
| `theia-extensions/locker-core` | The layout, the sidebar, and AI provider keys |
| `theia-extensions/product` | Name, icons, start screen and About box |
| `test/mocks` | A stand-in OpenRouter server for testing without a key |
| `docs/notes.md` | A running log of what was checked while building |

## Not affiliated

Locker is an independent project. It is not affiliated with or endorsed by Anthropic, OpenAI, Google,
OpenRouter, FIRST, WPILib, the Godot Foundation or the Eclipse Foundation. Their names appear only to say
what Locker works with.

## License

[MIT](LICENSE). Locker is built on the [Theia IDE](https://github.com/eclipse-theia/theia-ide) template;
see [NOTICE.md](NOTICE.md).
