<div align="center">

<img src="extension/icons/icon-128.png" width="80" alt="">

# Lumen

**Your own AI in the browser sidebar.**<br>
Pick the model, sign in with the login you already have, and ask about the page you're on.

Chrome · Arc · Brave · Edge · Dia · any Chromium browser &nbsp;—&nbsp; macOS

[![Version](https://img.shields.io/github/manifest-json/v/MarcusLai07/lumen?filename=extension%2Fmanifest.json&style=flat-square&label=version&color=d97757)](extension/manifest.json)
[![MIT license](https://img.shields.io/badge/license-MIT-4c4c4c?style=flat-square)](LICENSE)
[![Sponsor](https://img.shields.io/badge/%E2%9D%A4_Sponsor-db61a2?style=flat-square&logo=github&logoColor=white)](https://github.com/sponsors/MarcusLai07)

<br>

<img src="docs/media/demo.gif" width="880" alt="Lumen docked beside a video page: asking which songs are in a DJ set, clicking a timestamp to jump the video, then the ⚡ menu, the model picker and the pull request list">

<sub>[▶ Watch in full quality (MP4)](docs/media/demo.mp4)</sub>

</div>

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/MarcusLai07/lumen/main/install.sh | bash
```

It downloads Lumen to `~/Lumen`, sets up the small local router, copies the extension's folder path to your clipboard and opens your browser's extensions page (your default browser if it's Chromium-based). Then:

1. Turn on **Developer mode** (top right).
2. Click **Load unpacked** → press **⌘⇧G** → **⌘V** → Return → **Select**.
3. Pin Lumen from the 🧩 menu and click it.

**Update:** run the same line again, then click ↻ on Lumen in the extensions page.

<details>
<summary><b>Options, uninstall, and what it installs</b></summary>

<br>

| | |
|---|---|
| Needs | macOS, Node.js 18+ (the installer offers `brew install node` if it's missing) |
| Pull requests | uses your `gh` logins if the GitHub CLI is installed (`brew install gh && gh auth login`) |
| Video tools | asks before installing `yt-dlp` + `ffmpeg` (≈0.5 GB). Skip the question with `--with-video` or `--no-video` |
| Somewhere else | `--dir ~/Apps/Lumen` |
| Uninstall | `curl -fsSL …/install.sh \| bash -s -- --uninstall` then remove Lumen from the extensions page |
| From a clone | `git clone https://github.com/MarcusLai07/lumen && ./lumen/install.sh` |

Flags go after `bash -s --` when piped, e.g. `… | bash -s -- --with-video`.

The router is copied to `~/Library/Application Support/lumen/` (macOS won't let a browser start programs inside `~/Documents`) and registered with every Chromium browser on your Mac. `host/browsers.js` finds them by their data folders rather than by name, so a browser it has never heard of works too; one with no extensions yet counts once you've loaded Lumen in it, so load it there and run the installer again. `node host/browsers.js` lists what it finds. API keys live in `~/.config/lumen/config.json`, readable only by you. Logs: `~/Library/Logs/lumen/host.log`.

**Why the manual click?** Browsers only let you add an extension from outside their store through *Load unpacked*. No script is allowed to do it for you.

</details>

### Connect a model

Open Lumen's **ⓘ** screen. Use a login you already have, or paste an API key.

| | Use your login (no key) | Or an API key |
|---|---|---|
| **Claude** | [Claude Code](https://claude.com/claude-code): run `claude` once to sign in | Anthropic |
| **OpenAI** | [Codex CLI](https://github.com/openai/codex): `npm i -g @openai/codex && codex login` | OpenAI |
| **Gemini** | [Gemini CLI](https://github.com/google-gemini/gemini-cli): `npm i -g @google/gemini-cli`, run `gemini` | Gemini |
| **DeepSeek** | – | DeepSeek |

Installed a CLI after Lumen? Run the install line again so the router finds it.

## What it does

<table>
<tr>
<td width="33%" valign="top">
<img src="docs/media/chat.png" alt="A reply listing a DJ set's tracks, each time a link that jumps the video">
<br><b>Chat about your tabs.</b> The page you're on and any highlighted text go along; type <code>@</code> for other tabs. Times like <code>3:55</code> in an answer jump the video.
</td>
<td width="33%" valign="top">
<img src="docs/media/menu.png" alt="The Instant tab of the ⚡ menu">
<br><b>Instant actions, zero tokens.</b> Tech stack, video timestamps and transcripts, page outline, links, contacts and page info, worked out on your Mac with no AI.
</td>
<td width="33%" valign="top">
<img src="docs/media/models.png" alt="The model picker">
<br><b>Any model, mid-chat.</b> Claude, GPT, Gemini or DeepSeek. Switch whenever you like; the chat carries over.
</td>
</tr>
<tr>
<td valign="top">
<img src="docs/media/prs.png" alt="The pull request list: merged and closed PRs to mark read, then PRs waiting for your review with their checks">
<br><b>Your pull requests, live.</b> Open PRs from every <code>gh</code> account, with checks and review status. New review requests open in a tab group; merged and closed ones wait until you mark them read.
</td>
<td valign="top">
<img src="docs/media/skills.png" alt="The AI skills tab of the ⚡ menu">
<br><b>Skills.</b> Summarize, Explain, Translate, Compare tabs… or write your own. Type <code>/</code>, drag to reorder, edit or delete any of them.
</td>
<td valign="top">
<img src="docs/media/home.png" alt="The empty chat with the media strip: a DJ set playing and a paused live stream showing Go live">
<br><b>A player for every tab.</b> Play, skip, seek and mute whatever's playing. Live streams get a <b>LIVE</b> tag; fall behind and <b>Go live</b> jumps back to now.
</td>
</tr>
</table>

<details>
<summary><b>Everything else</b></summary>

<br>

- **Save images & videos** from a page at full size, into `Downloads/Lumen/<site>/`.
- **Pull request pages:** ⚡ → Instant has the PR's checks, a re-run of failed jobs, the full diff for follow-up questions, and the branch name. The list is checked every 3 minutes, finds a PR's tab anywhere (Dia live folders too), closes PR tabs once they're merged, and can notify you. Needs the [GitHub CLI](https://cli.github.com) signed in.
- **RAM view** (the chip button): how much memory your browser uses right now, read from macOS, split into tabs, the app, extensions and graphics. Below it, the tabs of every profile, heaviest first, with when you last opened each one. The moon unloads a single tab; tick several (or **Select idle** for ones untouched for 30 minutes, in every profile) and **Unload**. Unloaded tabs stay where they are, Dia folders and favorites included, and reload when you open them. The total updates to show what that freed. The per-tab figure is the JavaScript memory the page reports, so the whole tab uses more. To reach your other profiles, Lumen's background in each one keeps a small router connected (about 20 MB each).
- **Attachments:** images, PDFs, text, a screenshot of the tab, or a recent download.
- **Read-only browsing:** when it needs more, the AI can read your tabs and open links in the background. It never clicks or types, and asks before visiting links that came from nowhere. Allow one page and the rest of that site opens without asking for the rest of the chat; sites you name yourself never ask.
- **Saved chats:** searchable history; edit a question or regenerate an answer.
- **Right-click → Lumen** on text or images, and `ai` + space in the address bar.
- **Voice input**, light and dark glass themes, and motion that turns off with *Reduce motion*.

</details>

<details>
<summary><b>Timestamps for any YouTube video</b></summary>

<br>

No chapters and no timestamped comments? Lumen gets a transcript through the router, cached in `~/Library/Caches/lumen/transcripts`:

1. YouTube's captions via [yt-dlp](https://github.com/yt-dlp/yt-dlp), in about 10 seconds;
2. otherwise it transcribes the audio on your Mac with [Parakeet](https://github.com/senstella/parakeet-mlx) or [whisper.cpp](https://github.com/ggml-org/whisper.cpp);
3. with a Gemini key, Gemini can watch the video (it hears music, handy for DJ sets).

```bash
brew install yt-dlp ffmpeg whisper.cpp
uv tool install parakeet-mlx   # optional, faster for English and European audio
```

The first local transcription downloads a model (1.6 GB whisper, 2.5 GB Parakeet; set `LUMEN_WHISPER_MODEL=ggml-small.bin` before installing for a smaller one).

</details>

<details>
<summary><b>Dia: open Lumen with ⌘E</b></summary>

<br>

In Dia → Settings → Shortcuts, move **Chat…** (⌘E) and **New Chat** (⇧⌘E) to other keys. Then set ⌘E for Lumen in `dia://extensions/shortcuts`.

</details>

## Privacy

Everything runs on your machine. Your questions go only to the provider you pick. Chats are stored in the browser, keys in a file only you can read, and the router only answers Lumen's own extension ID.

## Support

Lumen is free and open source. If it's made your browsing better, you can chip in from anywhere, by card: [**❤ Sponsor on GitHub**](https://github.com/sponsors/MarcusLai07). Every bit keeps the updates coming. Thank you! ✦

<details>
<summary><b>For developers</b></summary>

<br>

```
Side panel (extension/)  ──native messaging──▶  host/router.js  ──▶  providers/*.js
                                                                    ├─ claude-cli / codex-cli / gemini-cli
                                                                    ├─ anthropic-api
                                                                    └─ openai-compatible: OpenAI, Gemini, DeepSeek
```

- The panel (`extension/panel/`) owns the conversation and keeps chats in IndexedDB. API providers get the history with each request; CLI providers resume their own session.
- CLIs run in an empty folder with tools off, so they only chat. Browsing tools (`host/providers/tools.js`) run in the panel; Claude Code reaches them through a small MCP server over a Unix socket.
- The media strip (`extension/media.js`) needs no router. Add a site's skip buttons to `ADAPTERS`.
- The RAM view's total comes from `host/memory.js`: the browser starts the router, so the router's parent is the browser and its other children are the browser's helpers, measured with `top` (Activity Monitor's footprint). Tabs come from `extension/tabmem.js`; other profiles answer through `extension/bridge-worker.js` and `host/bridge.js` (one Unix socket per profile in `~/Library/Caches/lumen/profiles`).
- Browsers: `host/browsers.js` treats a folder under Application Support as a Chromium browser when its `Local State` lists profiles and one of them has extensions (NW.js and CEF apps have the first, not the second), or when it's a browser known by name. The installer and `host/bridge.js` both use it.
- New provider: add a file in `host/providers/` and register it in `host/providers/index.js`.

```bash
node dev/serve.js                                   # the panel at /extension/sidepanel.html?harness, with fake APIs
node host/test-host.js "hello" claude-cli haiku     # the router, without a browser
CHROME=/path/to/chrome-headless-shell node dev/capture.mjs   # re-record docs/media
```

`dev/capture.mjs` drives the real panel, with demo data, docked in `dev/stage.html` (a stand-in browser window beside a video page) and records the hero video, `hero.png` and the panel screenshots.

Upgrading from BYO Sidebar? Run the installer: it moves your keys and caches, and saved chats carry over.

</details>

<br>

<sub>Not affiliated with The Browser Company or Dia. MIT licensed. Motion by [anime.js](https://animejs.com) (MIT).</sub>
