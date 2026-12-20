import type {
  AiDirectorMode,
  ChatPack,
  EmoteEntry,
  Mood,
  OverlayState,
  PlatformSkin,
  ServerWsEvent,
  StageFilterMode
} from '../../shared/types.js';

const STAGE_NAMES = [
  'GHOST / PRE-LIVE',
  'CHILL ARRIVAL',
  'COZY HANGOUT',
  'CONVERSATIONAL',
  'Q&A FOCUS',
  'LOCKED IN',
  'SPICY BANTER',
  'POP OFF',
  'CLIP FARM',
  'VIRAL CHAOS',
  'PEAK OVERDRIVE'
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let currentState: OverlayState | null = null;
let localEmotes: EmoteEntry[] = [];
const mpsHistory: number[] = Array(14).fill(0);

async function api<T = unknown>(url: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data as T;
}

function setObsUrl() {
  const obsUrl = `${window.location.origin}/overlay`;
  const el = document.getElementById('obs-url');
  if (el) el.textContent = obsUrl;
}

// ==================== LEFT RAIL NAVIGATION ====================
document.querySelectorAll<HTMLButtonElement>('.rail-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    if (!tab) return;
    document.querySelectorAll('.rail-item').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(`tab-${tab}`).classList.add('active');
    if (tab === 'emotes') loadLocalEmotes();
    if (tab === 'packs') loadPacks();
    if (tab === 'hotkeys') renderHotkeyList();
  });
});

// ==================== PREVIEW BACKGROUND SWITCHER ====================
document.querySelectorAll<HTMLButtonElement>('.bg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.bg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const bg = btn.dataset.bg || 'dark';
    const wrap = $('preview-frame-wrap');
    const iframe = $<HTMLIFrameElement>('overlay-preview');
    wrap.classList.toggle('checker', bg === 'checker');
    iframe.src = bg === 'checker' ? '/overlay' : `/overlay?bg=${bg}`;
  });
});

// ==================== TOPBAR CONTROLS ====================
$('btn-copy-obs').addEventListener('click', async () => {
  const url = `${window.location.origin}/overlay`;
  await navigator.clipboard.writeText(url);
  const lbl = $('copy-obs-label');
  lbl.textContent = 'Copied URL';
  setTimeout(() => (lbl.textContent = 'Copy OBS Source'), 1300);
});

$('btn-open-obs').addEventListener('click', () => {
  window.open('/overlay?bg=demo', '_blank');
});

$('btn-float-hud').addEventListener('click', async () => {
  const btn = $('btn-float-hud');
  try {
    await api('/api/hud/popout', { method: 'POST', body: '{}' });
    const span = btn.querySelector('span');
    if (span) {
      span.textContent = 'HUD Pinned';
      setTimeout(() => (span.textContent = 'Float HUD'), 1600);
    }
  } catch {
    window.open('/overlay?bg=dark', 'PeakChatHUD', 'width=400,height=660,popup=yes');
  }
});

$('btn-toggle-run').addEventListener('click', () => {
  const running = !(currentState?.settings.running ?? true);
  patchSettings({ running });
});

$('btn-clear-chat').addEventListener('click', () => {
  api('/api/trigger/clear', { method: 'POST', body: '{}' }).catch(console.error);
});

// ==================== COLLAPSIBLE EVENT DRAWERS ====================
let openDrawer: string | null = null;
document.querySelectorAll<HTMLButtonElement>('.event-pill[data-drawer]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.drawer!;
    const isSame = openDrawer === target;
    document.querySelectorAll('.event-drawer').forEach((d) => d.classList.add('hidden'));
    document.querySelectorAll('.event-pill[data-drawer]').forEach((b) => b.classList.remove('open'));
    if (isSame) {
      openDrawer = null;
    } else {
      openDrawer = target;
      $(`drawer-${target}`).classList.remove('hidden');
      btn.classList.add('open');
      const input = $(`drawer-${target}`).querySelector('input');
      input?.focus();
    }
  });
});

// ==================== SETTINGS SYNC & SPARKLINE ====================
let patchTimer: ReturnType<typeof setTimeout> | null = null;
function patchSettings(patch: Record<string, unknown>, immediate = true) {
  const run = () => api('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) }).catch(console.error);
  if (immediate) return run();
  if (patchTimer) clearTimeout(patchTimer);
  patchTimer = setTimeout(run, 110);
}

function updateSparkline(mps: number) {
  mpsHistory.push(mps);
  if (mpsHistory.length > 14) mpsHistory.shift();
  const maxVal = Math.max(4, ...mpsHistory);
  const pts = mpsHistory
    .map((v, i) => {
      const x = Math.round((i / (mpsHistory.length - 1)) * 84);
      const y = Math.round(23 - (v / maxVal) * 19);
      return `${x},${y}`;
    })
    .join(' ');
  const poly = document.getElementById('sparkline-path');
  if (poly) poly.setAttribute('points', pts);
}

function syncUiFromState(state: OverlayState) {
  currentState = state;
  const s = state.settings;

  $('status-text').textContent = s.running ? 'Live Session' : 'Paused';
  $('status-dot').classList.toggle('active', s.running);
  $('rail-live-dot').classList.toggle('paused', !s.running);
  $('btn-toggle-run').textContent = s.running ? 'Pause' : 'Resume';
  $('burst-badge').textContent = state.burstState.toUpperCase();

  $('tab-emote-count').textContent = String(state.activeEmoteCount);
  $('tab-pack-count').textContent = String(state.activePackCount);

  const mps = typeof state.msgsPerSec === 'number' ? state.msgsPerSec : 0;
  $('val-mps').textContent = mps.toFixed(1);
  updateSparkline(mps);

  document.querySelectorAll<HTMLButtonElement>('.skin-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.skin === s.skin);
  });

  if (document.activeElement !== $('inp-viewers')) $<HTMLInputElement>('inp-viewers').value = String(s.viewers);
  document.querySelectorAll<HTMLButtonElement>('.v-preset').forEach((b) => {
    const pv = Number(b.dataset.v);
    b.classList.toggle('active', Math.abs(s.targetViewers - pv) <= Math.max(25, pv * 0.12));
  });
  if (document.activeElement !== $('inp-subs')) $<HTMLInputElement>('inp-subs').value = String(s.subscribers);
  if (document.activeElement !== $('inp-sub-growth')) {
    $<HTMLInputElement>('inp-sub-growth').value = String(s.subGrowthPerMin ?? 24);
  }
  $<HTMLSelectElement>('sel-anim').value = s.animation || 'slide-right';
  if (document.activeElement !== $('inp-streamer')) $<HTMLInputElement>('inp-streamer').value = s.streamerName;

  $<HTMLInputElement>('inp-speed').value = String(s.speed);
  $('val-speed').textContent = `${s.speed.toFixed(1)}x`;
  $<HTMLInputElement>('inp-emote-scale').value = String(s.emoteScale);
  $('val-emote-scale').textContent = `${s.emoteScale.toFixed(2)}x`;
  $<HTMLInputElement>('inp-emote-rate').value = String(s.emoteOnlyRate);
  $('val-emote-rate').textContent = `${Math.round(s.emoteOnlyRate * 100)}%`;
  $<HTMLInputElement>('inp-font').value = String(s.fontSize);

  $<HTMLInputElement>('chk-subbox').checked = Boolean(s.showSubBox);
  $<HTMLInputElement>('chk-hud').checked = s.showHud;
  $<HTMLInputElement>('chk-sim').checked = s.showSimulatedBadge;
  $<HTMLSelectElement>('sel-names').value = s.compactNames || 'auto';
  $<HTMLInputElement>('chk-multi').checked = Boolean(s.multistreamBadges);
  $<HTMLInputElement>('chk-safe').checked = s.safeMode;

  const stageIdx = Math.max(0, Math.min(10, Math.round(s.stage ?? 5)));
  document.querySelectorAll<HTMLButtonElement>('.stage-pill').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.stage) === stageIdx);
  });
  $('stage-label').textContent = STAGE_NAMES[stageIdx] || 'LOCKED IN';
  $<HTMLSelectElement>('sel-stage-filter').value = s.stageFilter || 'all';

  const stealth = Boolean(s.hideShortcutHints);
  document.body.classList.toggle('stealth-hints', stealth);
  $('btn-stealth-hints').textContent = stealth ? 'Show Keys' : 'Hide Keys';
  $<HTMLInputElement>('chk-stealth-hints').checked = stealth;
  $<HTMLInputElement>('chk-global-hotkeys').checked = s.globalHotkeysEnabled !== false;

  $<HTMLInputElement>('inp-name-rate').value = String(s.nameMentionRate ?? 0.08);
  $('val-name-rate').textContent = `${Math.round((s.nameMentionRate ?? 0.08) * 100)}%`;
  $<HTMLInputElement>('chk-headphones').checked = Boolean(s.wearingHeadphones);
  $<HTMLInputElement>('chk-camera').checked = s.hasCamera !== false;
  $<HTMLInputElement>('chk-block-streamers').checked = s.blockOtherStreamers !== false;
  if (document.activeElement !== $('inp-blocked-terms')) {
    $<HTMLInputElement>('inp-blocked-terms').value = s.blockedTerms || '';
  }
  if (document.activeElement !== $('inp-persona')) {
    $<HTMLTextAreaElement>('inp-persona').value = s.streamerPersona || '';
  }

  $<HTMLSelectElement>('sel-ai-mode').value = s.aiMode || 'hybrid';
  const swarmLvl = String(s.aiSwarmLevel ?? 2);
  document.querySelectorAll<HTMLElement>('#ai-swarm-pills .model-chip').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.swarm === swarmLvl);
  });
  if (document.activeElement !== $('inp-stream-topic')) {
    $<HTMLInputElement>('inp-stream-topic').value = s.streamTopic || '';
  }
  $<HTMLInputElement>('chk-llm').checked = s.llmEnabled;
  if (document.activeElement !== $('inp-llm-url')) $<HTMLInputElement>('inp-llm-url').value = s.llmEndpoint;
  if (document.activeElement !== $('inp-llm-model')) $<HTMLInputElement>('inp-llm-model').value = s.llmModel;

  const phaseEl = $('ai-phase-pill');
  if (state.aiStatus) {
    if (state.aiStatus.phase === 'ai_live') {
      phaseEl.textContent = `AI LIVE (${state.aiStatus.generatedCount})`;
      phaseEl.classList.add('on');
    } else if (state.aiStatus.phase === 'pack_warmup') {
      phaseEl.textContent = 'AI WARMUP';
      phaseEl.classList.remove('on');
    } else {
      phaseEl.textContent = 'RULES ENGINE';
      phaseEl.classList.remove('on');
    }
    const aiPct = state.aiStatus.aiPercent ?? 0;
    const packPct = Math.max(0, 100 - aiPct);
    $('ai-mix-label').textContent = `AI: ${aiPct}% · Pack: ${packPct}%`;
    $('ai-meter-fill').style.width = `${aiPct}%`;
    $('ai-speed-label').textContent = `${(state.aiStatus.aiMsgsPerSec ?? 0).toFixed(1)} AI msg/s · ${(state.aiStatus.modelTps ?? 0).toFixed(1)} tok/s · Queue: ${state.aiStatus.queueDepth ?? 0}`;
  }

  const qaList = $('qa-queue-list');
  if (qaList && Array.isArray(state.recentQuestions)) {
    qaList.textContent = '';
    if (state.recentQuestions.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted small';
      empty.textContent = 'Waiting for direct questions from chat...';
      qaList.appendChild(empty);
    } else {
      for (const q of state.recentQuestions) {
        const item = document.createElement('div');
        item.className = 'qa-item';
        const userSpan = document.createElement('span');
        userSpan.className = 'qa-item-user';
        userSpan.textContent = q.user;
        const textSpan = document.createElement('span');
        textSpan.className = 'qa-item-text';
        textSpan.textContent = q.text;
        item.append(userSpan, textSpan);
        qaList.appendChild(item);
      }
    }
  }

  if (!micActive) {
    $('dock-mic-status').textContent = s.llmEnabled
      ? `Standby · ${s.aiMode.toUpperCase()} (${s.llmModel})`
      : 'Standby · Click switch to listen';
  }
}

// Skin switcher
document.querySelectorAll<HTMLButtonElement>('.skin-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    patchSettings({ skin: btn.dataset.skin as PlatformSkin });
  });
});

// Viewer presets
document.querySelectorAll<HTMLButtonElement>('.v-preset').forEach((btn) => {
  btn.addEventListener('click', () => {
    const v = Number(btn.dataset.v) || 1000;
    $<HTMLInputElement>('inp-viewers').value = String(v);
    patchSettings({ viewers: v, targetViewers: v });
  });
});

// Inputs, Sliders & Adobe-style Scrubby Numbers (drag left/right with mouse, or click to type)
function attachAdobeScrub(
  input: HTMLInputElement,
  opts: {
    min: number;
    max: number;
    stepScale: (val: number, shiftKey: boolean, altKey: boolean) => number;
    onValue: (val: number, immediate: boolean) => void;
  }
) {
  let startX = 0;
  let startVal = 0;
  let dragging = false;
  let down = false;

  input.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || document.activeElement === input) return;
    down = true;
    dragging = false;
    startX = e.clientX;
    startVal = Number(input.value) || 0;
  });

  window.addEventListener('pointermove', (e) => {
    if (!down) return;
    const dx = e.clientX - startX;
    if (!dragging && Math.abs(dx) < 4) return;

    if (!dragging) {
      dragging = true;
      input.classList.add('dragging');
      document.body.classList.add('scrubbing');
      window.getSelection()?.removeAllRanges();
    }

    const perPx = opts.stepScale(startVal, e.shiftKey, e.altKey);
    const next = Math.round(Math.max(opts.min, Math.min(opts.max, startVal + dx * perPx)));
    input.value = String(next);
    opts.onValue(next, false);
  });

  window.addEventListener('pointerup', () => {
    if (!down) return;
    down = false;
    if (dragging) {
      dragging = false;
      input.classList.remove('dragging');
      document.body.classList.remove('scrubbing');
      input.blur();
      const finalVal = Math.round(Math.max(opts.min, Math.min(opts.max, Number(input.value) || 0)));
      opts.onValue(finalVal, true);
    }
  });
}

attachAdobeScrub($<HTMLInputElement>('inp-viewers'), {
  min: 5,
  max: 900000,
  stepScale: (val, shift, alt) => (alt ? 1 : Math.max(2, Math.round(val * 0.008)) * (shift ? 5 : 1)),
  onValue: (v, immediate) => patchSettings({ viewers: v, targetViewers: v }, immediate)
});

attachAdobeScrub($<HTMLInputElement>('inp-subs'), {
  min: 0,
  max: 99999999,
  stepScale: (val, shift, alt) => (alt ? 1 : Math.max(2, Math.round(Math.max(200, val) * 0.006)) * (shift ? 5 : 1)),
  onValue: (v, immediate) => patchSettings({ subscribers: v }, immediate)
});

attachAdobeScrub($<HTMLInputElement>('inp-sub-growth'), {
  min: 0,
  max: 5000,
  stepScale: (_val, shift, alt) => (alt ? 0.25 : shift ? 2.5 : 0.6),
  onValue: (v, immediate) => patchSettings({ subGrowthPerMin: v }, immediate)
});

$('inp-viewers').addEventListener('change', (e) => {
  const v = Math.max(5, Number((e.target as HTMLInputElement).value) || 100);
  patchSettings({ viewers: v, targetViewers: v });
});
$('inp-subs').addEventListener('change', (e) => {
  patchSettings({ subscribers: Math.max(0, Number((e.target as HTMLInputElement).value) || 0) });
});
$('inp-sub-growth').addEventListener('change', (e) => {
  patchSettings({ subGrowthPerMin: Math.max(0, Number((e.target as HTMLInputElement).value) || 0) });
});
$('sel-anim').addEventListener('change', (e) => {
  patchSettings({ animation: (e.target as HTMLSelectElement).value });
});
$('inp-streamer').addEventListener('change', (e) => {
  patchSettings({ streamerName: (e.target as HTMLInputElement).value.trim() || 'Streamer' });
});
$('inp-speed').addEventListener('input', (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  $('val-speed').textContent = `${v.toFixed(1)}x`;
  patchSettings({ speed: v }, false);
});
$('inp-emote-scale').addEventListener('input', (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  $('val-emote-scale').textContent = `${v.toFixed(2)}x`;
  patchSettings({ emoteScale: v }, false);
});
$('inp-emote-rate').addEventListener('input', (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  $('val-emote-rate').textContent = `${Math.round(v * 100)}%`;
  patchSettings({ emoteOnlyRate: v }, false);
});
$('inp-font').addEventListener('change', (e) => {
  patchSettings({ fontSize: Number((e.target as HTMLInputElement).value) || 18 });
});
$('chk-subbox').addEventListener('change', (e) => {
  patchSettings({ showSubBox: (e.target as HTMLInputElement).checked });
});
$('sel-names').addEventListener('change', (e) => {
  patchSettings({ compactNames: (e.target as HTMLSelectElement).value });
});
$('chk-hud').addEventListener('change', (e) => {
  patchSettings({ showHud: (e.target as HTMLInputElement).checked });
});
$('chk-sim').addEventListener('change', (e) => {
  patchSettings({ showSimulatedBadge: (e.target as HTMLInputElement).checked });
});
$('chk-multi').addEventListener('change', (e) => {
  patchSettings({ multistreamBadges: (e.target as HTMLInputElement).checked });
});
$('chk-safe').addEventListener('change', (e) => {
  patchSettings({ safeMode: (e.target as HTMLInputElement).checked });
});
$('sel-stage-filter').addEventListener('change', (e) => {
  patchSettings({ stageFilter: (e.target as HTMLSelectElement).value as StageFilterMode });
});
$('btn-qa-burst').addEventListener('click', () => fireTrigger('qa_burst'));
$('btn-voice-qa').addEventListener('click', () => fireTrigger('qa_burst'));
$('btn-stealth-hints').addEventListener('click', () => {
  patchSettings({ hideShortcutHints: !(currentState?.settings.hideShortcutHints ?? false) });
});
$('chk-stealth-hints').addEventListener('change', (e) => {
  patchSettings({ hideShortcutHints: (e.target as HTMLInputElement).checked });
});
$('chk-global-hotkeys').addEventListener('change', (e) => {
  patchSettings({ globalHotkeysEnabled: (e.target as HTMLInputElement).checked });
});
$('inp-name-rate').addEventListener('input', (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  $('val-name-rate').textContent = `${Math.round(v * 100)}%`;
  patchSettings({ nameMentionRate: v }, false);
});
$('chk-headphones').addEventListener('change', (e) => {
  patchSettings({ wearingHeadphones: (e.target as HTMLInputElement).checked });
});
$('chk-camera').addEventListener('change', (e) => {
  patchSettings({ hasCamera: (e.target as HTMLInputElement).checked });
});
$('chk-block-streamers').addEventListener('change', (e) => {
  patchSettings({ blockOtherStreamers: (e.target as HTMLInputElement).checked });
});
$('inp-blocked-terms').addEventListener('change', (e) => {
  patchSettings({ blockedTerms: (e.target as HTMLInputElement).value.trim() });
});
$('inp-persona').addEventListener('change', (e) => {
  patchSettings({ streamerPersona: (e.target as HTMLTextAreaElement).value.trim() });
});
$('sel-ai-mode').addEventListener('change', (e) => {
  const mode = (e.target as HTMLSelectElement).value as AiDirectorMode;
  patchSettings({
    aiMode: mode,
    ...(mode !== 'off' ? { llmEnabled: true } : {})
  });
});
$('chk-llm').addEventListener('change', (e) => {
  const enabled = (e.target as HTMLInputElement).checked;
  patchSettings({ llmEnabled: enabled });
  if (enabled) {
    void runAiProbe(true);
  }
});
$('inp-stream-topic').addEventListener('change', (e) => {
  patchSettings({ streamTopic: (e.target as HTMLInputElement).value.trim() || 'Live Stream' });
});

document.querySelectorAll<HTMLButtonElement>('.stage-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    const st = Number(btn.dataset.stage ?? 5);
    fireTrigger('stage', { stage: st });
  });
});

document.querySelectorAll<HTMLButtonElement>('.model-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    const model = btn.dataset.model || 'qwen2.5:1.5b';
    $<HTMLInputElement>('inp-llm-model').value = model;
    patchSettings({ llmModel: model });
  });
});

// ==================== TRIGGERS & VISUAL FLASH ====================
function flashPad(action: string) {
  const pad = document.querySelector<HTMLElement>(`.pad-card[data-action="${action}"]`);
  if (!pad) return;
  pad.classList.add('fired');
  setTimeout(() => pad.classList.remove('fired'), 210);
}

function fireTrigger(action: string, body: Record<string, unknown> = {}) {
  flashPad(action);
  api(`/api/trigger/${action}`, { method: 'POST', body: JSON.stringify(body) }).catch(console.error);
}

document.querySelectorAll<HTMLButtonElement>('.trig').forEach((btn) => {
  btn.addEventListener('click', () => fireTrigger(btn.dataset.trigger!));
});

// Events
$('btn-superchat').addEventListener('click', () => {
  fireTrigger('superchat', {
    text: $<HTMLInputElement>('inp-sc-text').value.trim() || undefined,
    amount: Number($<HTMLInputElement>('inp-sc-amt').value) || 200,
    currency: $<HTMLSelectElement>('inp-sc-cur').value
  });
  $<HTMLInputElement>('inp-sc-text').value = '';
});

$('btn-poll').addEventListener('click', () => {
  const q = $<HTMLInputElement>('inp-poll-q').value.trim() || 'Will he fix it without AI?';
  fireTrigger('poll', { question: q, options: ['YES DO IT', 'NOOO COOKED 💀'], durationSec: 25 });
});

$('btn-giftsub').addEventListener('click', () => fireTrigger('gift_sub', { count: 10 }));
$('btn-raid').addEventListener('click', () => fireTrigger('raid', { from: 'chat_raiders', count: 142 }));

$('btn-unpin-quick').addEventListener('click', () => {
  fireTrigger('unpin');
});

$('btn-pin').addEventListener('click', () => {
  fireTrigger('pin', { text: $<HTMLInputElement>('inp-pin').value.trim() });
});

$('btn-demo-skit').addEventListener('click', () => {
  fireTrigger('timeline', {
    events: [
      { atSec: 0.2, action: 'debate', value: 'Should I push straight to prod?' },
      { atSec: 5.5, action: 'fail' },
      { atSec: 10, action: 'superchat', value: 'told u not to push to prod 💀' },
      { atSec: 12.5, action: 'gaslight' }
    ]
  });
});

// ==================== GAME-SAFE REBINDABLE HOTKEYS ====================
interface HotkeyActionDef {
  action: string;
  label: string;
  defaultCombo: string;
}

const HOTKEY_ACTIONS: HotkeyActionDef[] = [
  { action: 'stream_start', label: 'Start Wave', defaultCombo: 'Numpad1' },
  { action: 'hype', label: 'Hype', defaultCombo: 'Numpad2' },
  { action: 'fail', label: 'Fail', defaultCombo: 'Numpad3' },
  { action: 'funny', label: 'Laugh', defaultCombo: 'Numpad4' },
  { action: 'chaos', label: 'Chaos', defaultCombo: 'Numpad5' },
  { action: 'debate', label: 'Debate', defaultCombo: 'Numpad6' },
  { action: 'gaslight', label: 'Gaslight', defaultCombo: 'Numpad7' },
  { action: 'pause_reading', label: 'Read Pause', defaultCombo: 'Numpad8' },
  { action: 'qa_burst', label: 'Q&A Burst', defaultCombo: 'Numpad9' }
];

const HOTKEY_STORAGE_KEY = 'peakchat_hotkeys_v1';
let keyBindings: Record<string, string> = loadBindings();
let rebindingAction: string | null = null;

function loadBindings(): Record<string, string> {
  const defaults: Record<string, string> = {};
  for (const h of HOTKEY_ACTIONS) defaults[h.action] = h.defaultCombo;
  try {
    const raw = localStorage.getItem(HOTKEY_STORAGE_KEY);
    if (raw) return { ...defaults, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return defaults;
}

function saveBindings() {
  try {
    localStorage.setItem(HOTKEY_STORAGE_KEY, JSON.stringify(keyBindings));
  } catch {
    // ignore
  }
  syncPadKeyBadges();
  api('/api/hotkeys', { method: 'POST', body: JSON.stringify({ bindings: keyBindings }) }).catch(() => {});
}

function formatKeyBadge(combo: string): string {
  return combo
    .replace(/^Numpad/, 'NUM ')
    .replace(/^Digit/, '')
    .replace(/^Key/, '')
    .replace(/Control\+/g, 'CTRL+')
    .replace(/Alt\+/g, 'ALT+')
    .replace(/Shift\+/g, 'SHIFT+')
    .toUpperCase();
}

function eventToCombo(e: KeyboardEvent): string | null {
  if (['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) {
    return null;
  }
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Control');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(e.code);
  return parts.join('+');
}

function syncPadKeyBadges() {
  for (const h of HOTKEY_ACTIONS) {
    const el = document.querySelector<HTMLElement>(`[data-key-for="${h.action}"]`);
    if (el) el.textContent = formatKeyBadge(keyBindings[h.action] || h.defaultCombo);
  }
}

function renderHotkeyList() {
  const container = $('hotkey-list');
  container.textContent = '';
  for (const h of HOTKEY_ACTIONS) {
    const row = document.createElement('div');
    row.className = 'hotkey-row';

    const name = document.createElement('span');
    name.className = 'hotkey-name';
    name.textContent = h.label;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `rebind-btn ${rebindingAction === h.action ? 'listening' : ''}`;
    btn.textContent = rebindingAction === h.action ? 'Press key...' : formatKeyBadge(keyBindings[h.action] || h.defaultCombo);
    btn.onclick = () => {
      rebindingAction = rebindingAction === h.action ? null : h.action;
      renderHotkeyList();
    };

    row.append(name, btn);
    container.appendChild(row);
  }
}

$('btn-reset-hotkeys').addEventListener('click', () => {
  rebindingAction = null;
  const defaults: Record<string, string> = {};
  for (const h of HOTKEY_ACTIONS) defaults[h.action] = h.defaultCombo;
  keyBindings = defaults;
  saveBindings();
  renderHotkeyList();
});

window.addEventListener('keydown', (e) => {
  if (rebindingAction) {
    e.preventDefault();
    if (e.code === 'Escape') {
      rebindingAction = null;
      renderHotkeyList();
      return;
    }
    const combo = eventToCombo(e);
    if (!combo) return;
    keyBindings[rebindingAction] = combo;
    rebindingAction = null;
    saveBindings();
    renderHotkeyList();
    return;
  }

  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (e.code === 'KeyU' && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault();
    fireTrigger('unpin');
    return;
  }

  const combo = eventToCombo(e);
  if (!combo) return;

  // Avoid double firing when Windows system-wide hotkey listener handles it globally
  if (currentState?.settings.globalHotkeysEnabled && navigator.userAgent.includes('Windows')) {
    return;
  }

  const stageMatch = combo.match(/^Control\+Shift\+Digit(\d)$/);
  if (stageMatch) {
    e.preventDefault();
    fireTrigger('stage', { stage: Number(stageMatch[1]) });
    return;
  }
  if (combo === 'Control+Shift+Equal') {
    e.preventDefault();
    fireTrigger('stage', { stage: 10 });
    return;
  }

  for (const [action, bound] of Object.entries(keyBindings)) {
    if (bound === combo) {
      e.preventDefault();
      fireTrigger(action);
      return;
    }
  }
});

// ==================== GAMEPAD / CONTROLLER CHORD ENGINE ====================
// Standard Xbox / PlayStation layout: button 4 = LB/L1 modifier
const GAMEPAD_CHORDS: Record<number, { action: string; name: string }> = {
  12: { action: 'stream_start', name: 'LB + D-Pad Up' },
  3: { action: 'hype', name: 'LB + Y' },
  1: { action: 'fail', name: 'LB + B' },
  0: { action: 'funny', name: 'LB + A' },
  2: { action: 'chaos', name: 'LB + X' },
  15: { action: 'debate', name: 'LB + D-Pad Right' },
  13: { action: 'gaslight', name: 'LB + D-Pad Down' },
  14: { action: 'pause_reading', name: 'LB + D-Pad Left' }
};

let prevGamepadButtons: boolean[] = [];

function pollGamepad() {
  const enabled = ($<HTMLInputElement>('chk-gamepad')?.checked ?? true);
  if (enabled && typeof navigator.getGamepads === 'function') {
    const pads = navigator.getGamepads();
    const gp = Array.from(pads).find((p): p is Gamepad => Boolean(p && p.connected));
    const dot = document.getElementById('gamepad-dot');
    const nameEl = document.getElementById('gamepad-name');
    const lastEl = document.getElementById('gamepad-last-btn');

    if (gp) {
      if (dot) dot.classList.add('on');
      if (nameEl) nameEl.textContent = gp.id;

      const lbHeld = Boolean(gp.buttons[4]?.pressed);
      for (const [idxStr, chord] of Object.entries(GAMEPAD_CHORDS)) {
        const idx = Number(idxStr);
        const pressed = Boolean(gp.buttons[idx]?.pressed);
        const wasPressed = Boolean(prevGamepadButtons[idx]);
        if (lbHeld && pressed && !wasPressed) {
          fireTrigger(chord.action);
          if (lastEl) lastEl.textContent = chord.name;
        }
      }
      prevGamepadButtons = gp.buttons.map((b) => b.pressed);
    } else {
      if (dot) dot.classList.remove('on');
      if (nameEl) nameEl.textContent = 'No controller detected — press any button on your controller to connect';
      prevGamepadButtons = [];
    }
  }
  requestAnimationFrame(pollGamepad);
}
requestAnimationFrame(pollGamepad);

// ==================== VOICE LISTENER & LOCAL AI ====================
let recognition: unknown = null;
let micActive = false;
let loudActive = false;
let audioStream: MediaStream | null = null;
let micVizStream: MediaStream | null = null;
let lastLoudSpike = 0;
let interimFlushTimer: ReturnType<typeof setTimeout> | null = null;
let lastSentTranscript = '';
let lastSentAt = 0;
let localMicCleanup: (() => void) | null = null;
let activeSttLabel = '';
let cueFocusActive = false;
let cueWasAmbient = false;
let lastAmbientReactAt = 0;
const AMBIENT_COOLDOWN_MS = 18000;

function stopMicVisualizer() {
  localMicCleanup?.();
  localMicCleanup = null;
  micVizStream?.getTracks().forEach((t) => t.stop());
  micVizStream = null;
  document.querySelectorAll<HTMLElement>('#dock-waveform span').forEach((s) => {
    s.style.height = '';
  });
  if (!loudActive) {
    $('vol-meter-bar').style.width = '0%';
  }
}

function downsampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / 16000;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let acc = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      acc += input[j];
      count++;
    }
    const sample = count > 0 ? acc / count : input[start] || 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function encodeWav16k(pcm16: Int16Array): ArrayBuffer {
  const buf = new ArrayBuffer(44 + pcm16.length * 2);
  const view = new DataView(buf);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm16.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm16.length * 2, true);
  let off = 44;
  for (let i = 0; i < pcm16.length; i++, off += 2) {
    view.setInt16(off, pcm16[i], true);
  }
  return buf;
}

async function startMicVisualizer(enableVad = false) {
  try {
    if (!micVizStream) {
      micVizStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
    }
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(micVizStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);
    const bars = Array.from(document.querySelectorAll<HTMLElement>('#dock-waveform span'));

    let proc: ScriptProcessorNode | null = null;
    let silentGain: GainNode | null = null;

    if (enableVad) {
      proc = ctx.createScriptProcessor(4096, 1, 1);
      silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      src.connect(proc);
      proc.connect(silentGain);
      silentGain.connect(ctx.destination);

      const preRoll: Float32Array[] = [];
      let speechChunks: Float32Array[] = [];
      let speaking = false;
      let speechStartedAt = 0;
      let lastSpeechAt = 0;
      let transcribing = false;

      const flushUtterance = async (chunks: Float32Array[]) => {
        if (transcribing || !chunks.length) return;
        transcribing = true;
        try {
          let total = 0;
          for (const c of chunks) total += c.length;
          const merged = new Float32Array(total);
          let pos = 0;
          for (const c of chunks) {
            merged.set(c, pos);
            pos += c.length;
          }
          const wav = encodeWav16k(downsampleTo16k(merged, ctx.sampleRate));
          $('dock-mic-status').textContent = `Transcribing (${activeSttLabel || 'Local STT'})...`;
          const res = await fetch('/api/voice/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'audio/wav' },
            body: wav
          });
          if (res.ok) {
            const data = (await res.json()) as { text?: string; latencyMs?: number };
            const text = (data.text || '').trim();
            const cleanWord = text.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
            if (cleanWord.length >= 2 && cleanWord !== 'you' && cleanWord !== 'thank you') {
              const mode: 'ambient' | 'focus' = cueFocusActive ? 'focus' : 'ambient';
              if (mode === 'ambient' && Date.now() - lastAmbientReactAt < AMBIENT_COOLDOWN_MS) {
                $('last-transcript').textContent = `"${text}"`;
                $('last-reaction-meta').textContent = `Heard quietly (ambient cooldown) — click "Cue: React To Me Now" for instant reply`;
                if (micActive) $('dock-mic-status').textContent = `Ambient · ${activeSttLabel}`;
              } else {
                if (mode === 'ambient') lastAmbientReactAt = Date.now();
                await sendVoiceTranscript(text, mode);
                if (cueFocusActive) {
                  cueFocusActive = false;
                  if (!cueWasAmbient && micActive) {
                    micActive = false;
                    stopMicVisualizer();
                    syncMicUi('Cue reacted · Standby');
                  } else {
                    syncMicUi();
                  }
                }
              }
            } else if (micActive) {
              $('dock-mic-status').textContent = `${cueFocusActive ? 'Cue Ready' : 'Ambient'} · ${activeSttLabel || 'Local STT'}`;
            }
          }
        } catch {
          // ignore transient chunk errors
        } finally {
          transcribing = false;
        }
      };

      proc.onaudioprocess = (ev) => {
        if (!micActive) return;
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);

        let sum = 0;
        for (let i = 0; i < copy.length; i++) sum += copy[i] * copy[i];
        const rms = Math.sqrt(sum / copy.length);
        const now = Date.now();

        if (!speaking) {
          preRoll.push(copy);
          if (preRoll.length > 4) preRoll.shift();
          if (rms > 0.022) {
            speaking = true;
            speechStartedAt = now;
            lastSpeechAt = now;
            speechChunks = [...preRoll];
            $('last-transcript').textContent = 'Listening (hearing voice)...';
            $('dock-mic-status').textContent = 'Hearing voice...';
          }
        } else {
          speechChunks.push(copy);
          if (rms > 0.016) {
            lastSpeechAt = now;
          }
          const silenceMs = now - lastSpeechAt;
          const durMs = now - speechStartedAt;
          if ((silenceMs > 680 && durMs > 350) || durMs > 6500) {
            const toSend = speechChunks;
            speechChunks = [];
            speaking = false;
            void flushUtterance(toSend);
          }
        }
      };
    }

    localMicCleanup = () => {
      try {
        proc?.disconnect();
        silentGain?.disconnect();
        ctx.close().catch(() => {});
      } catch {
        // ignore
      }
    };

    const renderBars = () => {
      if (!micActive) {
        stopMicVisualizer();
        return;
      }
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      const level = Math.min(1, rms * 6.5);
      const pct = Math.min(100, Math.round(rms * 340));
      if (!loudActive) {
        $('vol-meter-bar').style.width = `${pct}%`;
      }
      bars.forEach((bar, idx) => {
        const shape = 1 - Math.abs(idx - (bars.length - 1) / 2) / (bars.length * 0.7);
        const h = Math.round(4 + level * 18 * Math.max(0.25, shape) * (0.7 + ((idx % 3) * 0.2)));
        bar.style.height = `${Math.min(22, h)}px`;
        bar.style.background = level > 0.08 ? '#ffffff' : 'rgba(255,255,255,0.35)';
      });
      requestAnimationFrame(renderBars);
    };
    renderBars();
  } catch (err) {
    $('last-reaction-meta').textContent = `Mic access failed: ${(err as Error).message}`;
    $('dock-mic-status').textContent = `Mic blocked: ${(err as Error).message}`;
  }
}

function syncMicUi(customStatus?: string) {
  $('voice-status').textContent = cueFocusActive ? 'CUE FOCUS' : micActive ? 'AMBIENT' : 'OFF';
  $('voice-status').classList.toggle('on', micActive);
  $('btn-mic-toggle').textContent = micActive && !cueFocusActive ? 'Stop Ambient Listen' : 'Ambient AI Listen';
  const cueBtn = $('btn-mic-cue');
  cueBtn.textContent = cueFocusActive ? 'Listening For Cue... (Cancel)' : 'Cue: React To Me Now';
  cueBtn.classList.toggle('btn-white', cueFocusActive);
  cueBtn.classList.toggle('btn-outline', !cueFocusActive);

  $('btn-dock-mic').classList.toggle('on', micActive);
  $('btn-dock-mic').setAttribute('aria-checked', String(micActive));
  $('mic-dock').classList.toggle('listening', micActive);
  $('dock-waveform').classList.toggle('active', micActive);
  $('dock-mic-dot').classList.toggle('on', micActive);

  if (customStatus) {
    $('dock-mic-status').textContent = customStatus;
    return;
  }
  if (!micActive) {
    const s = currentState?.settings;
    $('dock-mic-status').textContent = s?.llmEnabled
      ? `Standby · Local ${s.llmModel} Ready`
      : 'Standby · Click switch to listen';
  } else {
    $('dock-mic-status').textContent = currentState?.settings.llmEnabled
      ? `Listening · ${currentState.settings.llmModel} Ready`
      : 'Listening · Speak naturally';
  }
}

async function sendVoiceTranscript(transcript: string, mode: 'ambient' | 'focus' = 'focus') {
  const clean = transcript.trim();
  if (!clean) return;
  const norm = clean.toLowerCase();
  const now = Date.now();
  // Prevent double-firing when interim debounce and isFinal resolve the same phrase
  if (norm === lastSentTranscript && now - lastSentAt < 3500) return;
  lastSentTranscript = norm;
  lastSentAt = now;

  $('last-transcript').textContent = `"${clean}"`;
  $('last-reaction-meta').textContent = mode === 'ambient' ? 'Subtle ambient reaction...' : 'Generating focused chat reaction...';
  $('dock-mic-status').textContent = `Reacting (${mode}): "${clean.slice(0, 22)}"`;
  try {
    const res = await api<{
      source: string;
      detectedIntent: string;
      messages: string[];
      latencyMs: number;
      correctedTranscript?: string;
      pinText?: string;
    }>('/api/voice/react', { method: 'POST', body: JSON.stringify({ transcript: clean, mode }) });
    if (res.correctedTranscript && res.correctedTranscript.toLowerCase() !== clean.toLowerCase()) {
      $('last-transcript').textContent = `"${res.correctedTranscript}" (heard: "${clean}")`;
    }
    const pinNote = res.pinText ? ` · Pinned: "${res.pinText}"` : '';
    $('last-reaction-meta').textContent = `[${mode.toUpperCase()}] ${res.source} (${res.detectedIntent}) in ${res.latencyMs}ms → ${res.messages.length} lines${pinNote}`;
    if (micActive) {
      $('dock-mic-status').textContent = `${res.detectedIntent} → ${res.messages.length} lines`;
    }
  } catch (err) {
    $('last-reaction-meta').textContent = `Error: ${(err as Error).message}`;
    if (micActive) $('dock-mic-status').textContent = `Error: ${(err as Error).message}`;
  }
}

async function startMicPipeline(): Promise<boolean> {
  micActive = true;
  syncMicUi('Loading offline Moonshine/Whisper mic...');
  $('last-reaction-meta').textContent = 'Starting local offline STT...';

  try {
    const stt = await api<{ ready: boolean; model?: string; error?: string }>('/api/voice/stt-warm', {
      method: 'POST',
      body: '{}'
    });
    if (!micActive) return false;
    if (stt.ready) {
      activeSttLabel = stt.model || 'Moonshine/Whisper';
      await startMicVisualizer(true);
      if (!micActive) return false;
      $('last-reaction-meta').textContent = cueFocusActive
        ? `Cue active (${activeSttLabel}) — speak your question/line now!`
        : `Ambient ${activeSttLabel} active — subtle reactions every ~18s`;
      syncMicUi(`${cueFocusActive ? 'Cue Ready' : 'Ambient'} · ${activeSttLabel}`);
      return true;
    }
  } catch {
    // Fall back below
  }
  return false;
}

async function toggleMicListener() {
  if (micActive) {
    micActive = false;
    cueFocusActive = false;
    cueWasAmbient = false;
    activeSttLabel = '';
    if (interimFlushTimer) {
      clearTimeout(interimFlushTimer);
      interimFlushTimer = null;
    }
    try {
      (recognition as { stop?: () => void } | null)?.stop?.();
    } catch {
      // ignore
    }
    recognition = null;
    stopMicVisualizer();
    syncMicUi();
    return;
  }

  cueFocusActive = false;
  cueWasAmbient = false;
  if (await startMicPipeline()) return;

  if (!micActive) return;
  const w = window as unknown as {
    SpeechRecognition?: new () => Record<string, unknown>;
    webkitSpeechRecognition?: new () => Record<string, unknown>;
  };
  const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!SpeechRec) {
    micActive = false;
    const msg = 'Offline Whisper unavailable & browser SpeechRecognition missing — use Voice AI test box';
    $('last-reaction-meta').textContent = msg;
    syncMicUi(msg);
    return;
  }

  const rec = new SpeechRec() as {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onresult: (ev: {
      resultIndex: number;
      results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
    }) => void;
    onend: () => void;
    onerror: (ev: { error: string }) => void;
    start: () => void;
    stop: () => void;
  };
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = 'en-US';

  rec.onresult = (ev) => {
    const last = ev.results[ev.results.length - 1];
    const text = last[0].transcript.trim();
    $('last-transcript').textContent = last.isFinal ? `"${text}"` : `Listening: ${text}...`;
    $('dock-mic-status').textContent = text ? `"${text.slice(0, 32)}"` : 'Listening...';

    if (interimFlushTimer) {
      clearTimeout(interimFlushTimer);
      interimFlushTimer = null;
    }

    if (last.isFinal && text.length >= 3) {
      sendVoiceTranscript(text);
    } else if (text.length >= 6) {
      // Auto-commit if speech pauses for 900ms even before browser marks isFinal!
      interimFlushTimer = setTimeout(() => {
        if (micActive && text.length >= 6) {
          sendVoiceTranscript(text);
        }
      }, 900);
    }
  };
  rec.onerror = (ev) => {
    if (ev.error === 'no-speech' || ev.error === 'aborted') return;
    const friendly =
      ev.error === 'not-allowed' || ev.error === 'service-not-allowed'
        ? 'Mic permission blocked — allow microphone in Chrome/Edge'
        : ev.error === 'network'
          ? 'Browser speech service offline — check internet or use Voice AI test box'
          : `Mic error: ${ev.error}`;
    $('last-reaction-meta').textContent = friendly;
    $('dock-mic-status').textContent = friendly;
  };
  rec.onend = () => {
    if (micActive) {
      try {
        rec.start();
      } catch {
        // ignore rapid restart race
      }
    }
  };

  recognition = rec;
  micActive = true;
  try {
    rec.start();
    startMicVisualizer();
    syncMicUi();
  } catch (err) {
    micActive = false;
    syncMicUi(`Mic failed: ${(err as Error).message}`);
  }
}

$('btn-mic-toggle').addEventListener('click', toggleMicListener);
$('btn-dock-mic').addEventListener('click', toggleMicListener);
$('btn-mic-cue').addEventListener('click', async () => {
  if (cueFocusActive) {
    cueFocusActive = false;
    if (!cueWasAmbient && micActive) {
      await toggleMicListener();
    } else {
      syncMicUi();
    }
    return;
  }
  cueWasAmbient = micActive;
  cueFocusActive = true;
  if (micActive) {
    $('last-reaction-meta').textContent = 'Cue armed — speak your next line for a focused chat reaction!';
    syncMicUi(`Cue Ready · ${activeSttLabel || 'Listening'}`);
    return;
  }
  await startMicPipeline();
});

$('btn-voice-test').addEventListener('click', () => {
  const txt = $<HTMLInputElement>('inp-voice-test').value.trim();
  if (txt) sendVoiceTranscript(txt);
});

$('inp-voice-test').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const txt = $<HTMLInputElement>('inp-voice-test').value.trim();
    if (txt) sendVoiceTranscript(txt);
  }
});

$('btn-loud-toggle').addEventListener('click', async () => {
  if (loudActive) {
    loudActive = false;
    audioStream?.getTracks().forEach((t) => t.stop());
    audioStream = null;
    $('btn-loud-toggle').textContent = 'Loud Yell Auto-React: OFF';
    $('vol-meter-bar').style.width = '0%';
    return;
  }
  try {
    audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(audioStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);
    loudActive = true;
    $('btn-loud-toggle').textContent = 'Loud Yell Auto-React: ON';

    const loop = () => {
      if (!loudActive) return;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      const pct = Math.min(100, Math.round(rms * 320));
      $('vol-meter-bar').style.width = `${pct}%`;
      if (rms > 0.24 && Date.now() - lastLoudSpike > 7000) {
        lastLoudSpike = Date.now();
        fireTrigger('loud_mic');
      }
      requestAnimationFrame(loop);
    };
    loop();
  } catch (err) {
    $('last-reaction-meta').textContent = `Mic access failed: ${(err as Error).message}`;
  }
});

document.querySelectorAll<HTMLElement>('#ai-swarm-pills .model-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    const lvl = Number(btn.dataset.swarm ?? 2);
    patchSettings({ aiSwarmLevel: lvl });
    document.querySelectorAll<HTMLElement>('#ai-swarm-pills .model-chip').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
  });
});

$('btn-save-llm').addEventListener('click', () => {
  patchSettings({
    aiMode: $<HTMLSelectElement>('sel-ai-mode').value as AiDirectorMode,
    streamTopic: $<HTMLInputElement>('inp-stream-topic').value.trim() || 'Live Stream',
    llmEnabled: $<HTMLInputElement>('chk-llm').checked,
    llmEndpoint: $<HTMLInputElement>('inp-llm-url').value.trim(),
    llmModel: $<HTMLInputElement>('inp-llm-model').value.trim(),
    llmApiKey: $<HTMLInputElement>('inp-llm-key').value.trim()
  });
  const btn = $('btn-save-llm');
  btn.textContent = 'Saved';
  setTimeout(() => (btn.textContent = 'Save AI Settings'), 1200);
});

let aiProbeBusy = false;

async function runAiProbe(warm: boolean) {
  if (aiProbeBusy) return;
  aiProbeBusy = true;
  const pingBtn = $<HTMLButtonElement>('btn-ai-ping');
  const warmBtn = $<HTMLButtonElement>('btn-ai-warm');
  pingBtn.disabled = true;
  warmBtn.disabled = true;
  const statusEl = $('ai-probe-status');
  statusEl.textContent = warm ? 'Loading model silently...' : 'Checking local AI endpoint...';
  try {
    await patchSettings({
      llmEnabled: $<HTMLInputElement>('chk-llm').checked,
      llmEndpoint: $<HTMLInputElement>('inp-llm-url').value.trim(),
      llmModel: $<HTMLInputElement>('inp-llm-model').value.trim(),
      llmApiKey: $<HTMLInputElement>('inp-llm-key').value.trim()
    });
    const res = await api<{
      ok: boolean;
      provider: string;
      models: string[];
      activeModel: string;
      warmed: boolean;
      latencyMs: number;
      error?: string;
    }>(warm ? '/api/ai/warm' : '/api/ai/ping', { method: warm ? 'POST' : 'GET', body: warm ? '{}' : undefined });

    if (!res.ok) {
      statusEl.textContent = `Offline (${res.error || 'Cannot connect'})`;
      return;
    }
    const listText = res.models.length > 0 ? `Models: ${res.models.slice(0, 5).join(', ')}` : 'Connected';
    statusEl.textContent = res.warmed
      ? `Warmed in ${res.latencyMs}ms · ${listText}`
      : `Connected (${res.latencyMs}ms) · ${listText}`;
  } catch (err) {
    statusEl.textContent = `Error: ${(err as Error).message}`;
  } finally {
    aiProbeBusy = false;
    pingBtn.disabled = false;
    warmBtn.disabled = false;
  }
}

$('btn-ai-ping').addEventListener('click', () => runAiProbe(false));
$('btn-ai-warm').addEventListener('click', () => runAiProbe(true));

$('btn-dl-dataset').addEventListener('click', () => {
  window.location.href = '/api/ai/dataset';
});

$('btn-dl-colab').addEventListener('click', () => {
  const model = encodeURIComponent($<HTMLSelectElement>('sel-colab-base').value);
  window.location.href = `/api/ai/colab-notebook?model=${model}`;
});

// ==================== EMOTES & STICKERS ====================
async function loadLocalEmotes() {
  const data = await api<{ emotes: EmoteEntry[]; total: number }>('/api/emotes');
  localEmotes = data.emotes;
  renderLocalEmotes();
}

function renderLocalEmotes() {
  const q = $<HTMLInputElement>('inp-filter-emotes').value.trim().toLowerCase();
  const grid = $('local-emote-grid');
  grid.textContent = '';

  const list = localEmotes.filter((e) => !q || e.code.toLowerCase().includes(q)).slice(0, 180);
  for (const em of list) {
    const card = document.createElement('div');
    card.className = `emote-card ${em.enabled ? '' : 'disabled'}`;

    const img = document.createElement('img');
    img.src = em.url;
    img.alt = em.code;
    img.loading = 'lazy';

    const code = document.createElement('div');
    code.className = 'emote-code';
    code.textContent = em.code;
    code.title = `${em.code} (${em.moods.join(', ')})`;

    const acts = document.createElement('div');
    acts.className = 'emote-actions';

    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'mini-btn';
    toggleBtn.textContent = em.enabled ? 'On' : 'Off';
    toggleBtn.onclick = async () => {
      await api(`/api/emotes/${encodeURIComponent(em.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !em.enabled })
      });
      loadLocalEmotes();
    };

    const wideBtn = document.createElement('button');
    wideBtn.className = 'mini-btn';
    wideBtn.textContent = em.wide ? 'Wide' : '1x';
    wideBtn.onclick = async () => {
      await api(`/api/emotes/${encodeURIComponent(em.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ wide: !em.wide })
      });
      loadLocalEmotes();
    };

    const delBtn = document.createElement('button');
    delBtn.className = 'mini-btn';
    delBtn.textContent = '×';
    delBtn.onclick = async () => {
      await api(`/api/emotes/${encodeURIComponent(em.id)}`, { method: 'DELETE' });
      loadLocalEmotes();
    };

    acts.append(toggleBtn, wideBtn, delBtn);
    card.append(img, code, acts);
    grid.appendChild(card);
  }
}

$('inp-filter-emotes').addEventListener('input', renderLocalEmotes);

document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const preset = btn.dataset.preset!;
    $('emote-status').textContent = 'Importing from 7TV...';
    btn.disabled = true;
    try {
      const res = await api<{ added: number; total: number }>('/api/emotes/import-preset', {
        method: 'POST',
        body: JSON.stringify({ preset })
      });
      $('emote-status').textContent = `Added ${res.added} emotes (${res.total} total).`;
      loadLocalEmotes();
    } catch (err) {
      $('emote-status').textContent = `Import failed: ${(err as Error).message}`;
    } finally {
      btn.disabled = false;
    }
  });
});

async function run7tvSearch() {
  const q = $<HTMLInputElement>('inp-7tv-search').value.trim();
  if (!q) return;
  $('emote-status').textContent = `Searching 7TV for "${q}"...`;
  const grid = $('seven-tv-results');
  grid.textContent = '';
  try {
    const data = await api<{ items: EmoteEntry[] }>(`/api/emotes/search7tv?q=${encodeURIComponent(q)}`);
    $('emote-status').textContent = `Found ${data.items.length} results for "${q}".`;
    for (const item of data.items) {
      const card = document.createElement('div');
      card.className = 'emote-card';
      const img = document.createElement('img');
      img.src = item.url;
      img.alt = item.code;
      const code = document.createElement('div');
      code.className = 'emote-code';
      code.textContent = item.code;
      const addBtn = document.createElement('button');
      addBtn.className = 'mini-btn';
      addBtn.textContent = '+ Add';
      addBtn.onclick = async () => {
        await api('/api/emotes/add7tv', { method: 'POST', body: JSON.stringify(item) });
        addBtn.textContent = 'Added';
        loadLocalEmotes();
      };
      card.append(img, code, addBtn);
      grid.appendChild(card);
    }
  } catch (err) {
    $('emote-status').textContent = `Search failed: ${(err as Error).message}`;
  }
}

$('btn-7tv-search').addEventListener('click', run7tvSearch);
$('inp-7tv-search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') run7tvSearch();
});

$('btn-upload-emote').addEventListener('click', async () => {
  const fileInput = $<HTMLInputElement>('inp-custom-file');
  const file = fileInput.files?.[0];
  if (!file) {
    $('emote-status').textContent = 'Choose an image/GIF file first.';
    return;
  }
  const code = $<HTMLInputElement>('inp-custom-code').value.trim() || file.name.replace(/\.[^.]+$/, '');
  const moods = $<HTMLInputElement>('inp-custom-moods')
    .value.split(',')
    .map((s) => s.trim())
    .filter(Boolean) as Mood[];

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  try {
    await api('/api/emotes/upload', {
      method: 'POST',
      body: JSON.stringify({
        code,
        dataUrl,
        moods,
        wide: $<HTMLInputElement>('chk-custom-wide').checked,
        sticker: $<HTMLInputElement>('chk-custom-sticker').checked,
        zeroWidth: $<HTMLInputElement>('chk-custom-zw').checked
      })
    });
    $('emote-status').textContent = `Uploaded "${code}".`;
    fileInput.value = '';
    $<HTMLInputElement>('inp-custom-code').value = '';
    loadLocalEmotes();
  } catch (err) {
    $('emote-status').textContent = `Upload failed: ${(err as Error).message}`;
  }
});

// ==================== CHAT PACKS & BYO-AI ====================
async function loadPacks() {
  const data = await api<{ packs: ChatPack[] }>('/api/packs');
  const list = $('packs-list');
  list.textContent = '';

  for (const p of data.packs) {
    const totalLines = Object.values(p.moods).reduce((sum, arr) => sum + (arr?.length || 0), 0);
    const row = document.createElement('div');
    row.className = 'pack-row';

    const info = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'pack-title';
    title.textContent = p.pack.name;
    const meta = document.createElement('div');
    meta.className = 'muted small';
    meta.textContent = `${totalLines} lines · ${p.superchats?.length || 0} superchats · ${p.pack.created || 'custom'}`;
    info.append(title, meta);

    const acts = document.createElement('div');
    acts.className = 'row-actions';
    const toggleBtn = document.createElement('button');
    toggleBtn.className = `btn btn-sm ${p.enabled !== false ? 'btn-white' : 'btn-outline'}`;
    toggleBtn.textContent = p.enabled !== false ? 'Enabled' : 'Disabled';
    toggleBtn.onclick = async () => {
      await api(`/api/packs/${encodeURIComponent(p.pack.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: p.enabled === false })
      });
      loadPacks();
    };

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-sm btn-ghost';
    delBtn.textContent = 'Delete';
    delBtn.onclick = async () => {
      await api(`/api/packs/${encodeURIComponent(p.pack.id)}`, { method: 'DELETE' });
      loadPacks();
    };

    acts.append(toggleBtn, delBtn);
    row.append(info, acts);
    list.appendChild(row);
  }
}

$('btn-gen-prompt').addEventListener('click', async () => {
  const data = await api<{ prompt: string }>('/api/packs/prompt', {
    method: 'POST',
    body: JSON.stringify({
      streamerName: currentState?.settings.streamerName || 'Streamer',
      niche: $<HTMLInputElement>('inp-pr-niche').value,
      topic: $<HTMLInputElement>('inp-pr-topic').value,
      platform: currentState?.settings.skin || 'speed',
      language: $<HTMLInputElement>('inp-pr-lang').value
    })
  });
  $<HTMLTextAreaElement>('txt-prompt').value = data.prompt;
});

$('btn-copy-prompt').addEventListener('click', async () => {
  const txt = $<HTMLTextAreaElement>('txt-prompt').value;
  if (!txt) return;
  await navigator.clipboard.writeText(txt);
  $('btn-copy-prompt').textContent = 'Copied';
  setTimeout(() => ($('btn-copy-prompt').textContent = 'Copy Prompt'), 1200);
});

$('btn-import-pack').addEventListener('click', async () => {
  const raw = $<HTMLTextAreaElement>('txt-import-json').value.trim();
  if (!raw) return;
  try {
    const rep = await api<{
      packName: string;
      imported: number;
      rejected: number;
      dupes: number;
    }>('/api/packs/import', {
      method: 'POST',
      body: JSON.stringify({ raw })
    });
    $('import-report').textContent = `Imported "${rep.packName}": ${rep.imported} added, ${rep.dupes} dupes, ${rep.rejected} rejected.`;
    $<HTMLTextAreaElement>('txt-import-json').value = '';
    loadPacks();
  } catch (err) {
    $('import-report').textContent = `Import error: ${(err as Error).message}`;
  }
});

// ==================== WEBSOCKET LIVE CONNECTION ====================
function connectWs() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data) as ServerWsEvent;
      if (msg.type === 'init' || msg.type === 'state') {
        syncUiFromState(msg.state);
      }
    } catch {
      // ignore
    }
  };
  ws.onclose = () => setTimeout(connectWs, 1500);
}

setObsUrl();
syncPadKeyBadges();

// ==================== STRETCH / RESIZE CHAT PREVIEW ====================
const contentGridEl = document.querySelector<HTMLElement>('.content-grid');
const previewResizerEl = $('preview-resizer');
const previewSliderEl = $<HTMLInputElement>('rng-preview-width');
const previewWidthValEl = $('preview-width-val');
const overlayIframeEl = $('overlay-preview');

function applyPreviewWidth(px: number, persist = true) {
  const maxAllowed = Math.max(360, Math.min(820, window.innerWidth - 460));
  const clamped = Math.round(Math.max(260, Math.min(maxAllowed, px)));
  contentGridEl?.style.setProperty('--preview-w', `${clamped}px`);
  previewSliderEl.value = String(clamped);
  previewWidthValEl.textContent = `${clamped}px`;
  if (persist) {
    try {
      localStorage.setItem('citp_preview_width', String(clamped));
    } catch {
      // ignore
    }
  }
}

try {
  const savedW = Number(localStorage.getItem('citp_preview_width'));
  if (savedW >= 260) applyPreviewWidth(savedW, false);
} catch {
  // ignore
}

previewSliderEl.addEventListener('input', () => {
  applyPreviewWidth(Number(previewSliderEl.value));
});

previewResizerEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  previewResizerEl.classList.add('dragging');
  overlayIframeEl.style.pointerEvents = 'none';
  const startX = e.clientX;
  const startW = Number(previewSliderEl.value) || 370;

  const onMove = (ev: PointerEvent) => {
    const delta = startX - ev.clientX;
    applyPreviewWidth(startW + delta);
  };
  const onUp = () => {
    previewResizerEl.classList.remove('dragging');
    overlayIframeEl.style.pointerEvents = '';
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
});

connectWs();
