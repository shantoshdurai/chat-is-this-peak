# Chat, Is This Peak?

Realistic, voice-reactive live stream chat simulator for **OBS Studio**, video skits, demos, and solo creators.

Built to feel like a real fast-moving multistream chat — with **staggered reaction delay (0.8–2.5s)**, **echo trains**, **270+ animated 7TV emotes**, **voice mic reactions**, **Adobe-style drag-scrubbing numbers**, **controller chords**, and **Bring-Your-Own-AI** JSON packs.

> **Disclosure:** Built for skits, parodies, content creation, UI demos, and filmmaking. Includes an optional `"Simulated Chat"` disclosure pill in Settings. Not affiliated with YouTube, Twitch, Instagram, or 7TV.

---

## Download & Run (Windows `.exe`)

1. Download **`ChatIsThisPeak.exe`** from the [**Releases**](../../releases) page.
2. Double-click **`ChatIsThisPeak.exe`** (if Windows SmartScreen prompts for an unsigned app, click **More info → Run anyway**).
3. The server starts locally at `http://127.0.0.1:7777` and opens the Control Panel window automatically.

*(Keep the small `ChatIsThisPeak` status window open while streaming/recording in OBS.)*

---

## How to Use in OBS Studio

1. Open **OBS Studio**.
2. Under **Sources**, click **`+`** → choose **Browser**.
3. Name it `Fake Stream Chat` and click **OK**.
4. In the Control Panel, click **Copy OBS Source** (or paste this URL directly):
   ```text
   http://127.0.0.1:7777/overlay
   ```
5. Set the Browser Source properties:
   - **Width:** `420` (or `360`–`500` depending on your layout)
   - **Height:** `700`
   - **FPS:** `30`
   - **Custom CSS:** leave empty (transparent background is built in)
   - Uncheck **"Shutdown source when not visible"** (prevents chat from resetting when switching OBS scenes)
6. **Move & Resize anywhere in OBS:** Drag the red box anywhere on your OBS canvas, drag any corner handle to scale it, or hold **`Alt` + drag an edge** to crop. Username widths auto-shrink if you make the box narrow.

### Only Have 1 Monitor? (Live On-Screen Reader)

If you play games on a single monitor and cannot keep OBS open beside your game:
- Click **`Float HUD`** in the top-right bar of the Control Panel.
- It opens a compact **Always-On-Top** floating chat window that stays pinned above Borderless Windowed games and apps so you can read and react to chat in real time (while OBS captures the transparent overlay cleanly).

---

## Key Features

- **4 Stream Skins:**
  - `YT + Twitch` — 2-column multistream feed with official YouTube/Twitch platform icons and live rolling white subscriber counter
  - `7TV` — clean badge-sparse streamer chat with wide animated GIFs and gradient paints
  - `YT` — circular profile avatars + YouTube Live member/mod badges + Super Chats
  - `IG` — fading mobile live feed with join notices and floating hearts
- **Realistic Chat Physics:**
  - Self-exciting burst/lull pacing scaled sublinearly by viewer count
  - **Adobe-style drag scrubbing** — click and drag horizontally on `Viewers`, `Subscribers`, or `+/m` to smoothly slide values up/down (hold `Shift` for faster, `Alt` for 1-by-1), or click once to type
  - Staggered reaction latency (first chatter reacts after 0.8–2.5s), typo self-corrections (`thier` → `*their`), `<message deleted>` mod timeouts, and non-repeating emote cooldowns
- **Voice Mic Listener + Optional Local AI:**
  - Flip **Voice Mic Listener** ON at the bottom dock and speak naturally (e.g., *"Should I do it or not?"*) to trigger delayed chat waves and live Yes/No polls
  - Optionally enable a local OpenAI-compatible model (like Ollama `qwen2.5:1.5b` on `127.0.0.1:11434`) in **Voice AI**
- **Game-Safe Hotkeys & Controller Chords:**
  - Defaults to `Numpad 1–8` (rebindable to `F13–F24` or `Ctrl/Alt` combos in **Hotkeys**) so it never clashes with WASD
  - **Gamepad Chords:** Hold **`LB` + D-Pad / A / B / X / Y** mid-game to trigger Hype, Fail, Laugh, Chaos, Debate, or Gaslight
- **BYO-AI Chat Packs:**
  - Open **Packs** → click **Generate Prompt**, paste into ChatGPT / Gemini / Claude / DeepSeek with your own channel vibe/bio, and paste the JSON straight back into **Import & Merge Pack**

---

## Run from Source (Developers)

Requires Node.js 20+:

```bash
git clone https://github.com/shantoshdurai/chat-is-this-peak.git
cd chat-is-this-peak
npm install
npm run dev
```

Run tests or build the standalone `.exe` yourself:

```bash
npm test
npm run build:exe
```

Outputs `release/ChatIsThisPeak.exe`.

---

## License

MIT
