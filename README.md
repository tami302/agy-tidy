# AGY Tidy

**Zero-dependency conversation status capsule, pin/archive organizer, and 20-step undo history for Google Antigravity.**

English | [简体中文](./README.zh-CN.md)

<p align="center">
  <img src="./assets/preview-en.png" width="440" alt="AGY Tidy Side Panel Preview" />
</p>
<p align="center"><sub>All conversations shown above are fictional preview data.</sub></p>

> **Non-Affiliation Notice:** AGY Tidy is an independent open-source plugin and is not affiliated with or endorsed by Google LLC.

---

## Features

- **Zero Token Cost, Zero External Dependencies**: Pure Node.js (`>= 22.0.0`, no `npm install`). Talks directly to Antigravity's local `ConversationService` in ~50 ms.
- **No-Delete Safety Invariant**: `DeleteConversation` is never exposed and is hard-blocked at the transport layer. Every action only updates `title`, `pinned`, and `archived` — **100% reversible**.
- **Four Clear Conversation States**:
  - **`★ Pin`** (also honors manual `//` prefixes): Permanent pin with an archive-lock shield.
  - **`▸ Active`**: In-progress pinned conversation.
  - **`Done`**: Unpin and strip status prefix.
  - **`Archive`**: Two-click confirmation (`Sure?` within 2.6 s), automatically blocked on `★` / `//` permanent pins.
- **20-Step Persistent Undo History**:
  - Every `Done`, `Archive`, or unpin action is saved atomically to `~/.gemini/config/agy-tidy/history.json`.
  - Quick **4.8 s Undo toast** right after clicking, plus a persistent 20-item history list that survives restarts.
- **Works Out of the Box + Graceful Topbar Upgrade**:
  - **Official Side Panel (`has_web_ui: true`)**: Works immediately after installing the plugin — no debug flags, no shortcut modifications, no process restarts.
  - **Passive Topbar Capsule Auto-Probe**: If Antigravity is running with `--remote-debugging-port=0`, AGY Tidy automatically attaches a compact 5-button status pill next to the conversation titlebar actions. If not, the side panel calmly shows a status indicator and a per-OS copyable guide.
- **Bilingual UI (`en` / `zh-CN`) & Adaptive Light/Dark Theme**.

---

## Requirements

- **Google Antigravity** desktop app
- **Node.js `>= 22.0.0`** available on your `PATH` as `node` (required for native `WebSocket` and `fetch`)

---

## Installation

Clone or copy this repository into your Antigravity plugins directory:

**macOS / Linux:**
```bash
git clone https://github.com/Tami032/agy-tidy.git ~/.gemini/config/plugins/agy-tidy
```

**Windows (PowerShell):**
```powershell
git clone https://github.com/Tami032/agy-tidy.git "$env:USERPROFILE\.gemini\config\plugins\agy-tidy"
```

Then restart Antigravity (or refresh **Customizations → Plugins**), enable **AGY Tidy**, and open the **AGY Tidy** side panel.

---

## Optional: Enabling the Conversation Topbar Capsule

Starting in Antigravity `2.33+`, the local DevTools port is disabled by default. **AGY Tidy never modifies your OS shortcuts or kills/relaunches your app.**

The side panel already gives you full pin / archive / undo control without any flags. If you also want the quick 5-button capsule in the conversation titlebar, launch Antigravity with:

```text
--remote-debugging-port=0 --remote-debugging-address=127.0.0.1
```

- **Windows**: Right-click your Antigravity shortcut → **Properties** → append the flags above after **Target** → fully quit and reopen Antigravity.
- **macOS**:
  ```bash
  open -a "Antigravity" --args --remote-debugging-port=0 --remote-debugging-address=127.0.0.1
  ```
- **Linux**: Append the flags to the `Exec=` line of your `.desktop` entry or terminal command and relaunch.

> **Tip:** If you already use plugins like Obsidian Prism that launch Antigravity with `--remote-debugging-port=0`, AGY Tidy detects the port automatically and lights up green in the side panel.

---

## Development & Tests

```bash
# Run the full zero-dependency offline test suite
npm test

# Start the standalone local UI preview (http://127.0.0.1:17896)
npm start
```

## License

[MIT](./LICENSE)
