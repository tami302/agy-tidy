<div align="center">

<img src="./assets/logo.svg" width="84" height="84" alt="AGY Tidy Logo" />

# AGY Tidy

**Zero-dependency conversation status capsule, pin/archive organizer, and 20-step undo history for Google Antigravity.**

**English** | [简体中文](./README.zh-CN.md)

<p>
  <a href="https://github.com/tami302/agy-tidy/releases"><img src="https://img.shields.io/github/v/release/tami302/agy-tidy?style=flat-square&color=c65d3b&label=Release" alt="Latest Release" /></a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.0.0-15803d?style=flat-square" alt="Node.js >= 22" />
  <img src="https://img.shields.io/badge/Dependencies-0-1e293b?style=flat-square" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-334155?style=flat-square" alt="Platform" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-0f766e?style=flat-square" alt="License: MIT" /></a>
</p>

[Why AGY Tidy](#why-agy-tidy) · [Quick Install](#quick-install) · [Four-State System](#four-state-system) · [Topbar Capsule](#optional-enabling-the-topbar-capsule) · [Security & Boundaries](#security--safety-boundaries) · [FAQ](#faq)

<br />

<img src="./assets/preview-en.png" width="440" alt="AGY Tidy Side Panel Preview" />

<sub>All conversations shown above are fictional preview data.</sub>

</div>

> **Non-Affiliation Notice:** AGY Tidy is an independent open-source plugin and is not affiliated with or endorsed by Google LLC.

---

## Why AGY Tidy

After a couple of weeks in Antigravity, the conversation sidebar fills up fast: long-lived project threads sink out of sight, active tasks get buried under one-off questions, and cleaning up manually takes too many clicks — while deleting chats feels too risky.

**AGY Tidy fixes this with zero AI token cost:**
- **Direct local RPC (~50 ms)**: Talks straight to Antigravity's local `ConversationService` via pure Node.js — no LLM calls, no external packages, no `npm install`.
- **100% reversible by design**: Never deletes a conversation. Every action only updates `title`, `pinned`, and `archived`, backed by a persistent 20-step undo stack.
- **Works immediately, upgrades gracefully**: Full organization works out of the box in the official side panel (`has_web_ui: true`). If Antigravity runs with `--remote-debugging-port=0`, AGY Tidy also mounts a compact 5-button status capsule in the conversation titlebar.

---

## Four-State System

| State | Prefix | Pin / Archive | Guard & Undo Behavior |
| :--- | :---: | :--- | :--- |
| **`★ Pin`** *(or manual `//`)* | `★ ` / `//` | Pinned, unarchived | **Archive-locked shield** — accidental archive clicks are blocked until unpinned |
| **`▸ Active`** | `▸ ` | Pinned, unarchived | Marks ongoing work; click again to toggle off and unpin |
| **`Done`** | *(stripped)* | Unpinned, unarchived | Strips status prefix and unpins; saved to **20-step undo history** |
| **`Archive`** | *(stripped)* | Unpinned, archived | Requires **2 clicks (`Sure?` within 2.6 s)**; blocked on `★` / `//`; saved to **20-step undo history** |

### Two-Layer Undo
1. **Instant Undo Toast (4.8 s)**: Pops up right after `Done`, `Archive`, or unpinning for one-click recovery.
2. **Persistent 20-Step History**: Stored atomically in `~/.gemini/config/agy-tidy/history.json`, surviving Antigravity restarts.

---

## Quick Install

### Requirements
- **Google Antigravity** desktop app
- **Node.js `>= 22.0.0`** available on `PATH` as `node` (used for native `fetch` and `WebSocket`)

### Option A: One-Line Install (No Git Required)

Downloads the clean release package from [GitHub Releases](https://github.com/tami302/agy-tidy/releases) and extracts it directly into your Antigravity plugins folder.

**Windows (PowerShell):**
```powershell
$p="$env:USERPROFILE\.gemini\config\plugins"; $z="$env:TEMP\agy-tidy.zip"
New-Item -ItemType Directory -Force -Path $p | Out-Null
Invoke-WebRequest -Uri "https://github.com/tami302/agy-tidy/releases/latest/download/agy-tidy.zip" -OutFile $z
Remove-Item "$p\agy-tidy" -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive -Path $z -DestinationPath $p -Force; Remove-Item $z -Force
```

**macOS / Linux:**
```bash
mkdir -p ~/.gemini/config/plugins && \
curl -fsSL https://github.com/tami302/agy-tidy/releases/latest/download/agy-tidy.zip -o /tmp/agy-tidy.zip && \
rm -rf ~/.gemini/config/plugins/agy-tidy && \
unzip -qo /tmp/agy-tidy.zip -d ~/.gemini/config/plugins && \
rm -f /tmp/agy-tidy.zip
```

### Option B: Git Clone (Easy Updates via `git pull`)

**macOS / Linux:**
```bash
git clone https://github.com/tami302/agy-tidy.git ~/.gemini/config/plugins/agy-tidy
```

**Windows (PowerShell):**
```powershell
git clone https://github.com/tami302/agy-tidy.git "$env:USERPROFILE\.gemini\config\plugins\agy-tidy"
```

### Option C: Manual ZIP Download
1. Download **`agy-tidy.zip`** from the [latest Release](https://github.com/tami302/agy-tidy/releases/latest).
2. Extract the `agy-tidy` folder into `~/.gemini/config/plugins/` (`%USERPROFILE%\.gemini\config\plugins\` on Windows).

### Activate
Restart Antigravity (or refresh **Customizations → Plugins**), enable **AGY Tidy**, and open the **AGY Tidy** side panel.

---

## Optional: Enabling the Topbar Capsule

Starting in Antigravity `2.33+`, the local DevTools port is disabled by default. **AGY Tidy never modifies your OS shortcuts or kills/relaunches Antigravity.**

You already have full pin, archive, filter, and undo controls in the side panel without any flags. If you also want the quick 5-button capsule beside the conversation titlebar actions, launch Antigravity with:

```text
--remote-debugging-port=0 --remote-debugging-address=127.0.0.1
```

- **Windows**: Right-click your Antigravity shortcut → **Properties** → append the flags above after **Target** → fully quit and reopen Antigravity.
- **macOS**:
  ```bash
  open -a "Antigravity" --args --remote-debugging-port=0 --remote-debugging-address=127.0.0.1
  ```
- **Linux**: Append the flags to the `Exec=` line of your `.desktop` entry or terminal launch command and relaunch.

> **Tip:** If you already run another plugin that launches Antigravity with `--remote-debugging-port=0`, AGY Tidy detects it passively and lights up green automatically.

---

## Security & Safety Boundaries

- **Hard-blocked deletion**: `DeleteConversation` is never exposed and is explicitly rejected at both the RPC handler and transport layer.
- **Loopback-only traffic**: All HTTP, ConversationService RPC, and CDP WebSocket connections are strictly constrained to `127.0.0.1` / `localhost` / `[::1]` with `Host` and `Origin` checks.
- **No shortcut tampering**: Never edits OS shortcuts, never restarts host processes, never touches Antigravity credentials.
- **Zero telemetry**: Makes zero external network requests. Only writes local state (`preferences.json`, `history.json`, `agy-tidy.log`) to `~/.gemini/config/agy-tidy/`.

<details>
<summary><strong>Architecture & Repository Structure</strong></summary>

```text
Antigravity Host
  ├── Official Side Panel (has_web_ui: true) ──▶ sidecars/panel/main.mjs (SidecarApp)
  │                                                   │
  │                                                   ├─▶ src/core/conv-bridge.mjs ──▶ Local ConversationService
  │                                                   ├─▶ src/core/storage.mjs     ──▶ ~/.gemini/config/agy-tidy/
  │                                                   └─▶ src/cdp/topbar-injector.mjs (passive loopback CDP)
  └── Optional Titlebar Capsule ◀───────────────────────────┘ (only when --remote-debugging-port=0 is active)
```

```text
agy-tidy/
├── plugin.json                  # Antigravity plugin manifest
├── sidecars/panel/
│   ├── sidecar.json             # Official UI sidecar config (AUX_PANE)
│   ├── main.mjs                 # Sidecar runtime + standalone preview server
│   └── sdk.mjs                  # Zero-dependency sidecar_sdk loader
├── src/
│   ├── core/                    # ConversationService bridge, atomic JSON storage, zh/en i18n
│   ├── cdp/                     # Loopback CDP client & passive topbar injector
│   └── ui/                      # Side panel (HTML/CSS/JS) & topbar capsule (CSS/JS)
└── test/offline.test.mjs        # Zero-dependency offline test suite
```

</details>

---

## FAQ

- **Does AGY Tidy consume any AI tokens or quota?**
  No. It talks directly to Antigravity's local `ConversationService` over localhost — 0 tokens, ~50 ms latency.
- **The side panel says "Topbar Capsule: Inactive (debug port off)". Is something broken?**
  No. Everything in the side panel works normally without a debug port. That indicator only reflects the optional titlebar capsule. You can hide the capsule card toggle or enable `--remote-debugging-port=0` anytime.
- **How do I update or uninstall cleanly?**
  - **Update**: Re-run the one-line install command (or `git pull` inside `~/.gemini/config/plugins/agy-tidy`). Your undo history and preferences live separately in `~/.gemini/config/agy-tidy/` and stay intact.
  - **Uninstall**: Disable and remove the `agy-tidy` folder from `~/.gemini/config/plugins/` (and optionally delete `~/.gemini/config/agy-tidy/`).

---

## Development & Tests

```bash
# Run the full zero-dependency offline test suite
npm test

# Start standalone local UI preview (http://127.0.0.1:17896)
npm start
```

## License

[MIT](./LICENSE)
