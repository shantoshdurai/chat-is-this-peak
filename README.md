# Chat, Is This Peak?

Zero-viewer stream chat that actually behaves like one.  
Built for **OBS Studio**, video skits, rehearsals, and solo creators.

```text
Mic / Hotkeys / Packs ──▶ Local Engine (127.0.0.1:7777) ──▶ OBS Browser Source (/overlay)
                                                          └── Control Panel (/panel)
```

> Built for skits, parodies, demos, and filmmaking. Includes an optional `Simulated Chat` tag in Settings. Not affiliated with YouTube, Twitch, Instagram, or 7TV.

---

## Quick Start (Windows)

1. Grab **`ChatIsThisPeak.exe`** from [**Releases**](../../releases) and double-click it.
2. In **OBS Studio**: `Sources` → `+` → **Browser** → paste `http://127.0.0.1:7777/overlay`.
3. Set `Width: 420`, `Height: 700`, `FPS: 30`, and uncheck *Shutdown source when not visible*.

Single monitor? Click **Float HUD** in the top bar for an always-on-top chat window over fullscreen/borderless games.

---

## What It Does

- **Human timing, not random timers:** Self-exciting burst/lull waves, echo trains (`"6 7"`, `"L"` cascades), `0.8–2.5s` reaction delay, `*their` typo corrections, `<message deleted>` mod snipes, and a live rolling subscriber counter.
- **Four skins + 1,000+ animated emotes:** Switch between `YT + Twitch`, `7TV`, `YT`, and `IG`. Drag-stretch the preview width from `260px` to `760px`, or drag numbers Adobe-style on `Viewers`, `Subscribers`, and `+/m`.
- **Voice cues & local LLM (optional):**
  - Offline speech capture triggers 2–4 option **live polls**, **pinned cards**, or **30-second chat waves** from what you just said (`"yellow or pink?"`, `"say my name"`, `"listening to chat"`).
  - Point **AI Director** at any local model (Ollama `qwen2.5:1.5b`, `llama3.2:1b`, etc.) or OpenAI-compatible endpoint, set Swarm `0–4`, and add your own channel vibe in **Settings → Creator Context**.
- **Game-safe controls:** Global Windows hotkeys (`Numpad 1–9`, `Ctrl+Shift+U` to unpin) and **Gamepad chords** (`LB + D-Pad / A / B / X / Y`), plus `Hide Keys` stealth mode.
- **Bring-Your-Own-AI Packs:** Export a tailored prompt in **Packs**, generate fresh slang/lore in any LLM, and drop the JSON straight in.

---

## Run from Source

Requires **Node.js 20+** (and optionally Python + `moonshine-voice` / Ollama for offline voice & local AI):

```bash
git clone https://github.com/shantoshdurai/chat-is-this-peak.git
cd chat-is-this-peak
npm install
npm run dev
```

Tests & standalone `.exe` build:

```bash
npm test
npm run build:exe
```

Outputs `release/ChatIsThisPeak.exe`.

---

## License

MIT
