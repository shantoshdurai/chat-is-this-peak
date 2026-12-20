import http from 'http';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { WebSocketServer, WebSocket } from 'ws';
import type { EngineSettings, Mood, ServerWsEvent, TimelineEvent } from '../shared/types.js';
import { EmoteManager } from './emotes.js';
import { PackManager, buildByoAiPrompt } from './packs.js';
import { ChatEngine } from './engine.js';
import { generateVoiceReaction, pingLocalAi, stopSpawnedOllama } from './listener.js';
import { localStt } from './stt.js';
import { generateColabDatasetJsonl, generateColabNotebookJson } from './colab-export.js';
import { GlobalHotkeyBridge, DEFAULT_HOTKEY_BINDINGS } from './hotkeys.js';
import { getDataRoot, getSeaAssetBuffer, isSeaBinary } from './paths.js';

const PORT = Number(process.env.PORT || 7777);
const HOST = '127.0.0.1';
const CONFIG_FILE = path.join(getDataRoot(), 'config.json');
const HOTKEYS_FILE = path.join(getDataRoot(), 'hotkeys.json');
const DIST_DIR = path.resolve(process.cwd(), 'dist');

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon'
};

function findAppBrowserExe(): string | null {
  const localApp = process.env.LOCALAPPDATA || '';
  const progFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
  const progFiles86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const candidates = [
    path.join(progFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(progFiles86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    localApp ? path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    path.join(progFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    path.join(progFiles86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(progFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function launchPanelAppWindow(): void {
  const url = `http://${HOST}:${PORT}/panel`;
  const browserExe = findAppBrowserExe();
  if (process.platform === 'win32' && browserExe) {
    const profileDir = path.join(process.env.TEMP || process.cwd(), 'PeakChatChromePanelProfile');
    spawn(
      browserExe,
      [
        `--app=${url}`,
        `--user-data-dir=${profileDir}`,
        '--window-size=1380,860',
        '--disable-extensions',
        '--no-first-run',
        '--no-default-browser-check'
      ],
      { detached: true, stdio: 'ignore' }
    ).unref();
    return;
  }
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  }
}

function launchAlwaysOnTopHud(): boolean {
  const url = `http://${HOST}:${PORT}/overlay?bg=dark`;
  const browserExe = findAppBrowserExe();
  if (process.platform !== 'win32' || !browserExe) return false;

  const profileDir = path.join(process.env.TEMP || process.cwd(), 'PeakChatChromeHudProfile');
  const child = spawn(
    browserExe,
    [
      `--app=${url}`,
      `--user-data-dir=${profileDir}`,
      '--window-size=400,660',
      '--window-position=24,60',
      '--disable-extensions',
      '--no-first-run',
      '--no-default-browser-check'
    ],
    { detached: true, stdio: 'ignore' }
  );
  const pid = child.pid;
  child.unref();

  // Pin the spawned App window Always-On-Top (HWND_TOPMOST) so single-monitor users see chat over borderless games
  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinTop {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
}
"@
for ($i = 0; $i -lt 25; $i++) {
  Start-Sleep -Milliseconds 250
  $procs = Get-Process chrome,brave,msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*Chat, Is This Peak*" }
  if ($procs) {
    foreach ($p in $procs) {
      [WinTop]::SetWindowPos($p.MainWindowHandle, [IntPtr](-1), 0, 0, 0, 0, 3) | Out-Null
    }
    break
  }
}
`;
  if (pid) {
    spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript], {
      detached: true,
      stdio: 'ignore'
    }).unref();
  }
  return true;
}

function loadSavedConfig(): Partial<EngineSettings> {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    }
  } catch {
    // ignore
  }
  return {};
}

function saveConfig(settings: EngineSettings): void {
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

async function readBinaryBody(req: http.IncomingMessage, maxBytes = 6 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Audio body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    const MAX = 10 * 1024 * 1024; // 10MB for custom GIF uploads
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      data += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (!data.trim()) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function isLocalOrigin(origin?: string): boolean {
  if (!origin) return true; // OBS Browser Source & curl often send no Origin
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin);
}

function loadSavedHotkeys(): Record<string, string> {
  try {
    if (fs.existsSync(HOTKEYS_FILE)) {
      return { ...DEFAULT_HOTKEY_BINDINGS, ...JSON.parse(fs.readFileSync(HOTKEYS_FILE, 'utf8')) };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_HOTKEY_BINDINGS };
}

function saveHotkeys(bindings: Record<string, string>): void {
  try {
    fs.mkdirSync(path.dirname(HOTKEYS_FILE), { recursive: true });
    fs.writeFileSync(HOTKEYS_FILE, JSON.stringify(bindings, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

async function bootstrap() {
  const emotes = new EmoteManager();
  const packs = new PackManager();
  const engine = new ChatEngine(packs, emotes, loadSavedConfig());
  const globalKeys = new GlobalHotkeyBridge();
  globalKeys.setBindings(loadSavedHotkeys());
  globalKeys.setEnabled(engine.getSettings().globalHotkeysEnabled !== false);

  globalKeys.on('hotkey', (action: string) => {
    if (action.startsWith('stage_')) {
      const stageNum = Number(action.replace('stage_', ''));
      if (!Number.isNaN(stageNum)) engine.setStage(stageNum);
      return;
    }
    if (['hype', 'fail', 'funny', 'chaos', 'gaslight', 'ambient', 'questions'].includes(action)) {
      engine.triggerMoodWave(action as Mood, 9500);
    } else if (action === 'stream_start') {
      engine.triggerStreamStart();
    } else if (action === 'debate') {
      engine.triggerDebate('Should he actually do it?', ['YES DO IT', 'NOOO DONT']);
    } else if (action === 'pause_reading') {
      engine.triggerReadingPause(5500);
    } else if (action === 'qa_burst') {
      void engine.triggerQaBurst();
    } else if (action === 'unpin') {
      engine.setPinnedMessage(null);
    }
  });

  // Seed 1000+ 7TV animated emotes & stickers automatically on first run if catalog is empty
  if (emotes.count() === 0) {
    console.log('[PeakChat] Empty emote catalog — fetching Top 1000 animated 7TV emotes & stickers...');
    emotes
      .importPreset('top1000')
      .then((res) => {
        console.log(`[PeakChat] Loaded ${res.total} animated 7TV emotes!`);
        engine.refreshData();
      })
      .catch((err) => {
        console.warn('[PeakChat] Could not fetch 7TV starter pack (offline?):', (err as Error).message);
      });
  }

  const useProdDist =
    isSeaBinary() ||
    process.argv.includes('--prod') ||
    process.env.NODE_ENV === 'production' ||
    !fs.existsSync(path.resolve(process.cwd(), 'src', 'panel', 'index.html'));

  let vite: {
    transformIndexHtml: (url: string, html: string) => Promise<string>;
    middlewares: (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void;
  } | null = null;

  if (!useProdDist) {
    const { createServer: createViteServer } = await import('vite');
    vite = await createViteServer({
      root: path.resolve(process.cwd(), 'src'),
      server: { middlewareMode: true },
      appType: 'custom'
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
      const pathname = url.pathname;
      const method = req.method || 'GET';

      // Serve custom uploaded GIFs / stickers
      if (method === 'GET' && pathname.startsWith('/custom-emotes/')) {
        const filePath = emotes.getCustomFilePath(pathname.replace('/custom-emotes/', ''));
        if (!filePath) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        const mime: Record<string, string> = {
          '.gif': 'image/gif',
          '.webp': 'image/webp',
          '.png': 'image/png',
          '.jpg': 'image/jpeg'
        };
        res.writeHead(200, {
          'Content-Type': mime[ext] || 'application/octet-stream',
          'Cache-Control': 'public, max-age=86400'
        });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      // --- API routes ---
      if (pathname.startsWith('/api/')) {
        if (!isLocalOrigin(req.headers.origin)) {
          sendJson(res, 403, { error: 'Forbidden origin' });
          return;
        }

        if (method === 'GET' && pathname === '/api/health') {
          sendJson(res, 200, { ok: true, port: PORT, prod: useProdDist });
          return;
        }

        if (method === 'POST' && pathname === '/api/hud/popout') {
          const launched = launchAlwaysOnTopHud();
          sendJson(res, 200, { ok: launched });
          return;
        }

        if (method === 'GET' && pathname === '/api/state') {
          sendJson(res, 200, engine.getState());
          return;
        }

        if (method === 'PATCH' && pathname === '/api/settings') {
          const body = (await readJsonBody(req)) as Partial<EngineSettings>;
          const state = engine.updateSettings(body);
          saveConfig(state.settings);
          globalKeys.setEnabled(state.settings.globalHotkeysEnabled !== false);
          sendJson(res, 200, state);
          return;
        }

        if (method === 'GET' && pathname === '/api/hotkeys') {
          sendJson(res, 200, { bindings: globalKeys.getBindings(), enabled: engine.getSettings().globalHotkeysEnabled });
          return;
        }

        if (method === 'POST' && pathname === '/api/hotkeys') {
          const body = await readJsonBody(req);
          if (body.bindings && typeof body.bindings === 'object') {
            const cleanBindings: Record<string, string> = {};
            for (const [k, v] of Object.entries(body.bindings as Record<string, unknown>)) {
              if (typeof v === 'string' && v.trim()) cleanBindings[k] = v.trim();
            }
            const merged = { ...DEFAULT_HOTKEY_BINDINGS, ...cleanBindings };
            saveHotkeys(merged);
            globalKeys.setBindings(merged);
          }
          sendJson(res, 200, { ok: true, bindings: globalKeys.getBindings() });
          return;
        }

        // Local AI health check + VRAM warmup (keep_alive: -1)
        if (method === 'GET' && pathname === '/api/ai/ping') {
          const probe = await pingLocalAi(engine.getSettings(), false);
          engine.setAiProbeStatus(probe.ok, probe.warmed, probe.error || '');
          sendJson(res, 200, probe);
          return;
        }

        if (method === 'POST' && pathname === '/api/ai/warm') {
          const probe = await pingLocalAi(engine.getSettings(), true);
          engine.setAiProbeStatus(probe.ok, probe.warmed, probe.error || '');
          sendJson(res, 200, probe);
          return;
        }

        if (method === 'GET' && pathname === '/api/ai/colab-notebook') {
          const baseModel = url.searchParams.get('model') || 'unsloth/Qwen2.5-1.5B-Instruct-bnb-4bit';
          const nbJson = generateColabNotebookJson(baseModel);
          res.writeHead(200, {
            'Content-Type': 'application/x-ipynb+json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="peakchat_qlora_colab.ipynb"'
          });
          res.end(nbJson);
          return;
        }

        if (method === 'GET' && pathname === '/api/ai/dataset') {
          const jsonl = generateColabDatasetJsonl(packs, engine.getSettings().streamerName);
          res.writeHead(200, {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Content-Disposition': 'attachment; filename="peakchat_dataset.jsonl"'
          });
          res.end(jsonl);
          return;
        }

        // Stream Deck / Hotkey / Panel Triggers: POST /api/trigger/:action
        if (method === 'POST' && pathname.startsWith('/api/trigger/')) {
          const action = pathname.replace('/api/trigger/', '');
          const body = await readJsonBody(req);

          if (['hype', 'fail', 'funny', 'chaos', 'gaslight', 'ambient', 'questions'].includes(action)) {
            engine.triggerMoodWave(action as Mood, Number(body.durationMs) || 9500);
          } else if (action === 'stream_start') {
            engine.triggerStreamStart();
          } else if (action === 'debate') {
            engine.triggerDebate(
              body.question ? String(body.question) : 'Should he actually do it?',
              Array.isArray(body.options) && body.options.length === 2
                ? [String(body.options[0]), String(body.options[1])]
                : ['YES DO IT', 'NOOO DONT']
            );
          } else if (action === 'superchat') {
            engine.triggerSuperChat({
              text: body.text ? String(body.text) : undefined,
              amount: body.amount ? Number(body.amount) : undefined,
              currency: body.currency ? String(body.currency) : undefined,
              user: body.user ? String(body.user) : undefined
            });
          } else if (action === 'gift_sub') {
            engine.triggerGiftSubBomb(Number(body.count) || 10);
          } else if (action === 'raid') {
            engine.triggerRaid(String(body.from || 'chat_raiders'), Number(body.count) || 142);
          } else if (action === 'poll') {
            engine.startPoll(
              String(body.question || 'Will he fix it without AI?'),
              Array.isArray(body.options) ? body.options.map(String) : ['YES', 'NO 💀'],
              Number(body.durationSec) || 25
            );
          } else if (action === 'pin') {
            engine.setPinnedMessage(body.text ? String(body.text) : null, body.user ? String(body.user) : undefined);
          } else if (action === 'unpin') {
            engine.setPinnedMessage(null);
          } else if (action === 'pause_reading') {
            engine.triggerReadingPause(Number(body.durationMs) || 5500);
          } else if (action === 'loud_mic') {
            engine.triggerLoudMicSpike();
          } else if (action === 'qa_burst') {
            void engine.triggerQaBurst();
          } else if (action === 'stage') {
            const st = Number(body.stage);
            if (!Number.isNaN(st)) engine.setStage(st);
          } else if (action === 'clear') {
            engine.clearChat();
          } else if (action === 'timeline' && Array.isArray(body.events)) {
            engine.runTimeline(body.events as TimelineEvent[]);
          } else {
            sendJson(res, 400, { error: `Unknown trigger: ${action}` });
            return;
          }

          sendJson(res, 200, { ok: true, action });
          return;
        }

        // Offline Local Whisper STT endpoints
        if (method === 'GET' && pathname === '/api/voice/stt-status') {
          sendJson(res, 200, localStt.getStatus());
          return;
        }

        if (method === 'POST' && pathname === '/api/voice/stt-warm') {
          const status = await localStt.ensureStarted();
          sendJson(res, 200, status);
          return;
        }

        if (method === 'POST' && pathname === '/api/voice/transcribe') {
          const audioBuf = await readBinaryBody(req);
          if (audioBuf.length < 44) {
            sendJson(res, 400, { error: 'Empty audio buffer' });
            return;
          }
          const result = await localStt.transcribeWav(audioBuf);
          sendJson(res, 200, result);
          return;
        }

        // Live Voice Listener reaction endpoint
        if (method === 'POST' && pathname === '/api/voice/react') {
          const body = await readJsonBody(req);
          const transcript = String(body.transcript || '').trim();
          const mode = body.mode === 'ambient' ? 'ambient' : 'focus';
          engine.recordSpeech(transcript);
          const reaction = await generateVoiceReaction(transcript, engine.getSettings(), {
            ...engine.getAiContext(),
            mode
          });
          if (reaction.targetStage !== undefined) {
            engine.setStage(reaction.targetStage);
          }
          if (reaction.detectedIntent === 'qa_burst' && reaction.source === 'local-rules') {
            void engine.triggerQaBurst();
          } else {
            engine.injectLiveWave({
              mood: reaction.mood,
              messages: reaction.messages,
              debateSplit: reaction.debateSplit,
              pollQuestion: reaction.pollQuestion,
              pollOptions: reaction.pollOptions,
              pinText: reaction.pinText,
              mode,
              focusTopic: reaction.correctedTranscript || transcript
            });
          }
          sendJson(res, 200, reaction);
          return;
        }

        // --- Packs API ---
        if (method === 'GET' && pathname === '/api/packs') {
          sendJson(res, 200, { packs: packs.list() });
          return;
        }

        if (method === 'POST' && pathname === '/api/packs/import') {
          const body = await readJsonBody(req);
          const report = packs.importRawJson(String(body.raw || ''), engine.getSettings().safeMode);
          engine.refreshData();
          sendJson(res, 200, report);
          return;
        }

        if (method === 'POST' && pathname === '/api/packs/prompt') {
          const body = await readJsonBody(req);
          const prompt = buildByoAiPrompt({
            streamerName: String(body.streamerName || engine.getSettings().streamerName),
            niche: String(body.niche || 'coding + gaming + chaos'),
            topic: String(body.topic || 'live stream'),
            platform: String(body.platform || engine.getSettings().skin),
            language: String(body.language || 'English + Tanglish')
          });
          sendJson(res, 200, { prompt });
          return;
        }

        if (pathname.startsWith('/api/packs/')) {
          const id = decodeURIComponent(pathname.replace('/api/packs/', ''));
          if (method === 'PATCH') {
            const body = await readJsonBody(req);
            const updated = packs.togglePack(id, Boolean(body.enabled));
            engine.refreshData();
            sendJson(res, updated ? 200 : 404, updated || { error: 'Pack not found' });
            return;
          }
          if (method === 'DELETE') {
            const ok = packs.deletePack(id);
            engine.refreshData();
            sendJson(res, ok ? 200 : 404, { ok });
            return;
          }
        }

        // --- Emotes & Stickers Studio API ---
        if (method === 'GET' && pathname === '/api/emotes') {
          sendJson(res, 200, { emotes: emotes.list(), total: emotes.count() });
          return;
        }

        if (method === 'GET' && pathname === '/api/emotes/search7tv') {
          const q = url.searchParams.get('q') || '';
          const animatedOnly = url.searchParams.get('animated') === 'true';
          const items = await emotes.search7TV(q, 40, animatedOnly);
          sendJson(res, 200, { items });
          return;
        }

        if (method === 'POST' && pathname === '/api/emotes/import-preset') {
          const body = await readJsonBody(req);
          const preset = String(body.preset || 'xqc_speed') as 'starter' | 'xqc_speed' | 'top500' | 'top1000';
          const result = await emotes.importPreset(preset);
          engine.refreshData();
          sendJson(res, 200, result);
          return;
        }

        if (method === 'POST' && pathname === '/api/emotes/add7tv') {
          const body = await readJsonBody(req);
          const entry = emotes.addEmote(body as never);
          engine.refreshData();
          sendJson(res, 200, entry);
          return;
        }

        if (method === 'POST' && pathname === '/api/emotes/upload') {
          const body = await readJsonBody(req);
          const entry = emotes.addCustomUpload({
            code: String(body.code || 'custom'),
            dataUrl: String(body.dataUrl || ''),
            moods: Array.isArray(body.moods) ? (body.moods as Mood[]) : ['funny', 'hype', 'chaos'],
            wide: Boolean(body.wide),
            sticker: Boolean(body.sticker),
            zeroWidth: Boolean(body.zeroWidth)
          });
          engine.refreshData();
          sendJson(res, 200, entry);
          return;
        }

        if (pathname.startsWith('/api/emotes/')) {
          const id = decodeURIComponent(pathname.replace('/api/emotes/', ''));
          if (method === 'PATCH') {
            const body = await readJsonBody(req);
            const updated = emotes.updateEmote(id, body as never);
            engine.refreshData();
            sendJson(res, updated ? 200 : 404, updated || { error: 'Emote not found' });
            return;
          }
          if (method === 'DELETE') {
            const ok = emotes.deleteEmote(id);
            engine.refreshData();
            sendJson(res, ok ? 200 : 404, { ok });
            return;
          }
        }

        sendJson(res, 404, { error: 'Not found' });
        return;
      }

      // --- HTML Pages & Static Assets (SEA embedded assets -> pre-built dist/ -> Vite dev) ---
      if (useProdDist) {
        const cleanRel =
          pathname === '/' || pathname === '/panel' || pathname === '/panel/'
            ? 'panel/index.html'
            : pathname === '/overlay' || pathname === '/overlay/'
              ? 'overlay/index.html'
              : pathname.replace(/^\/+/, '');

        const embedded = getSeaAssetBuffer(`dist/${cleanRel}`);
        if (embedded) {
          const ext = path.extname(cleanRel).toLowerCase();
          res.writeHead(200, { 'Content-Type': STATIC_MIME[ext] || 'application/octet-stream' });
          res.end(embedded);
          return;
        }

        const mappedPath = path.resolve(DIST_DIR, cleanRel);
        if (mappedPath.startsWith(DIST_DIR) && fs.existsSync(mappedPath) && fs.statSync(mappedPath).isFile()) {
          const ext = path.extname(mappedPath).toLowerCase();
          res.writeHead(200, { 'Content-Type': STATIC_MIME[ext] || 'application/octet-stream' });
          res.end(fs.readFileSync(mappedPath));
          return;
        }
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      if (pathname === '/' || pathname === '/panel' || pathname === '/panel/') {
        const htmlPath = path.resolve(process.cwd(), 'src', 'panel', 'index.html');
        let html = fs.readFileSync(htmlPath, 'utf8');
        html = await vite!.transformIndexHtml('/panel/index.html', html);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (pathname === '/overlay' || pathname === '/overlay/') {
        const htmlPath = path.resolve(process.cwd(), 'src', 'overlay', 'index.html');
        let html = fs.readFileSync(htmlPath, 'utf8');
        html = await vite!.transformIndexHtml('/overlay/index.html', html);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      // Delegate JS/CSS/TS assets to Vite
      vite!.middlewares(req, res, () => {
        res.writeHead(404);
        res.end('Not found');
      });
    } catch (err) {
      console.error('[Server] Error:', err);
      sendJson(res, 500, { error: (err as Error).message });
    }
  });

  // --- WebSocket Server ---
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    if (!isLocalOrigin(req.headers.origin)) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws);
    });
  });

  function broadcast(payload: ServerWsEvent): void {
    const data = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    }
  }

  wss.on('connection', (ws) => {
    const init: ServerWsEvent = {
      type: 'init',
      state: engine.getState(),
      history: engine.getHistory()
    };
    ws.send(JSON.stringify(init));
  });

  engine.on('message', (message) => broadcast({ type: 'message', message }));
  engine.on('state', (state) => broadcast({ type: 'state', state }));
  engine.on('delete_message', (id) => broadcast({ type: 'delete_message', id }));
  engine.on('clear', () => broadcast({ type: 'clear' }));
  engine.on('heart', (color) => broadcast({ type: 'heart', color }));

  engine.start();

  const shutdown = () => {
    globalKeys.stop();
    localStt.stop();
    stopSpawnedOllama();
    engine.destroy();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', () => {
    globalKeys.stop();
    localStt.stop();
    stopSpawnedOllama();
    engine.destroy();
  });

  server.listen(PORT, HOST, () => {
    console.log('');
    console.log('======================================================');
    console.log('  Chat, Is This Peak? — Local Server Running!');
    console.log(`  Control Panel : http://${HOST}:${PORT}/panel`);
    console.log(`  OBS Overlay   : http://${HOST}:${PORT}/overlay`);
    console.log(`  Data Folder   : ${getDataRoot()}`);
    console.log('======================================================');
    console.log('  Keep this window open while streaming in OBS.');
    console.log('');
    if (!process.argv.includes('--no-open') && (isSeaBinary() || process.argv.includes('--open'))) {
      launchPanelAppWindow();
    }
  });
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
