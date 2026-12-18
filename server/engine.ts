import { EventEmitter } from 'events';
import type {
  BadgeType,
  ChatterRole,
  EmoteEntry,
  EmoteRef,
  EngineSettings,
  LivePoll,
  MessageToken,
  Mood,
  OverlayState,
  PackMessageObj,
  RenderedMessage,
  TimelineEvent
} from '../shared/types.js';
import { EmoteManager } from './emotes.js';
import { PackManager, normalizeDedupeKey } from './packs.js';

const TWITCH_COLORS = [
  '#FF4500',
  '#00E5FF',
  '#FF4D8D',
  '#2EE59D',
  '#FFD166',
  '#B388FF',
  '#4CC9F0',
  '#FF6B6B',
  '#72EFDD',
  '#F72585',
  '#80ED99',
  '#F4A261',
  '#38BDF8',
  '#E879F9',
  '#FB7185'
];

const TYPO_PAIRS: Array<[string, string]> = [
  ['their', 'thier'],
  ['actually', 'actualy'],
  ['really', 'realy'],
  ['stream', 'strem'],
  ['working', 'workign'],
  ['bro', 'bor'],
  ['please', 'pls'],
  ['because', 'becuase'],
  ['already', 'alredy'],
  ['thought', 'thoguht']
];

const FALLBACK_CAST: Array<{ name: string; role: ChatterRole }> = [
  { name: 'Servetbabapro', role: 'regular' },
  { name: 'K_Sober', role: 'regular' },
  { name: 'bijiserokapo', role: 'regular' },
  { name: 'mention_if_yapping', role: 'sub' },
  { name: 'melk0r___', role: 'vip' },
  { name: 'xX_ghostpepper_Xx', role: 'viewer' },
  { name: 'mango_dev', role: 'regular' },
  { name: 'tiredcatdad', role: 'sub' },
  { name: 'pixel_coder99', role: 'regular' },
  { name: 'pixelsloth', role: 'mod' },
  { name: 'retro_ramen', role: 'sub' },
  { name: 'Nightbot', role: 'bot' },
  { name: 'juicer_99', role: 'viewer' },
  { name: 'hype_squad07', role: 'regular' },
  { name: 'wifi_is_down_lol', role: 'viewer' },
  { name: 'frame_drop_club', role: 'sub' }
];

const SEVEN_TV_PAINTS = [
  'paint-cyber',
  'paint-gold',
  'paint-neon',
  'paint-toxic',
  'paint-sunset'
];

const STV_REAL_BADGES: BadgeType[] = [
  'stv_1',
  'stv_2',
  'stv_3',
  'stv_4',
  'stv_5',
  'stv_6',
  'stv_7',
  'stv_8'
];

const TWITCH_SUB_GIFTER_BITS: BadgeType[] = [
  'prime',
  'turbo',
  'gifter_1',
  'gifter_25',
  'gifter_50',
  'bits_100',
  'bits_1k',
  'bits_5k',
  'bits_10k',
  'predict_blue',
  'predict_pink',
  'artist',
  'glhf',
  'ffz_supporter'
];

interface CastMember {
  name: string;
  role: ChatterRole;
  color: string;
  paint?: string;
  badges: BadgeType[];
  sourcePlatform: 'youtube' | 'twitch';
  weight: number;
  lastSpokeAt: number;
  messageCount: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toEmoteRef(e: EmoteEntry): EmoteRef {
  return {
    id: e.id,
    code: e.code,
    url: e.url,
    animated: e.animated,
    wide: e.wide,
    zeroWidth: e.zeroWidth,
    sticker: e.sticker
  };
}

function superchatTier(amount: number, currency: string): 1 | 2 | 3 | 4 | 5 {
  const usd = currency.toUpperCase() === 'INR' ? amount / 84 : amount;
  if (usd >= 50) return 5;
  if (usd >= 20) return 4;
  if (usd >= 10) return 3;
  if (usd >= 5) return 2;
  return 1;
}

export class ChatEngine extends EventEmitter {
  private packs: PackManager;
  private emotes: EmoteManager;
  private settings: EngineSettings;
  private rng: () => number;

  private cast: CastMember[] = [];
  private bags: Map<Mood, Array<PackMessageObj & { packId: string }>> = new Map();
  private cooldowns: Map<string, number> = new Map(); // normalized text -> ts
  private history: RenderedMessage[] = [];
  private msgCounter = 0;

  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  private viewerTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private botTimer: ReturnType<typeof setInterval> | null = null;
  private scheduledTimers: Set<ReturnType<typeof setTimeout>> = new Set();

  private excitement = 0; // self-exciting Hawkes intensity [0..4]
  private lastExciteDecay = Date.now();
  private burstState: 'lull' | 'normal' | 'burst' | 'hype' = 'normal';
  private temporaryMood: Mood | null = null;
  private temporaryMoodUntil = 0;
  private readingPauseUntil = 0;

  private poll: LivePoll | null = null;
  private pinnedMessage: { user: string; text: string } | null = null;
  private hypeTrain: { level: number; percent: number; active: boolean } | null = null;
  private streamStartedAt = Date.now() - 1000 * 60 * 74; // pretend stream started ~1h14m ago

  private recentEmitTimestamps: number[] = [];
  private emoteCooldowns: Map<string, number> = new Map();
  private lastEmoteId = '';
  private wavePhase = 0;
  private waveMultiplier = 1.0;
  private subCarry = 0;
  private subTickTimer: ReturnType<typeof setInterval> | null = null;

  constructor(packs: PackManager, emotes: EmoteManager, initialSettings?: Partial<EngineSettings>) {
    super();
    this.packs = packs;
    this.emotes = emotes;
    this.settings = {
      skin: 'speed',
      running: true,
      viewers: 18400,
      targetViewers: 18400,
      subscribers: 12840,
      subGrowthPerMin: 48,
      speed: 1.0,
      mood: 'ambient',
      streamerName: 'Streamer',
      showHud: false,
      showSubBox: true,
      showSimulatedBadge: false,
      multistreamBadges: true,
      compactNames: 'auto',
      animation: 'slide-right',
      fontSize: 18,
      emoteScale: 1.05,
      emoteOnlyRate: 0.24,
      safeMode: true,
      seed: 1337,
      llmEndpoint: 'http://127.0.0.1:11434/v1/chat/completions',
      llmModel: 'qwen2.5:1.5b',
      llmApiKey: '',
      llmEnabled: false,
      ...initialSettings
    };
    this.rng = mulberry32(this.settings.seed);
    this.rebuildCast();
    this.rebuildBags();
  }

  private rand(): number {
    return this.rng();
  }

  private randInt(min: number, max: number): number {
    return Math.floor(this.rand() * (max - min + 1)) + min;
  }

  private pick<T>(arr: T[]): T {
    return arr[Math.floor(this.rand() * arr.length)];
  }

  private schedule(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.scheduledTimers.delete(t);
      fn();
    }, Math.max(0, ms));
    this.scheduledTimers.add(t);
  }

  private clearScheduled(): void {
    for (const t of this.scheduledTimers) clearTimeout(t);
    this.scheduledTimers.clear();
  }

  getSettings(): EngineSettings {
    return { ...this.settings };
  }

  getHistory(): RenderedMessage[] {
    return this.history.slice(-50);
  }

  private getLiveMsgsPerSec(): number {
    const cutoff = Date.now() - 5000;
    while (this.recentEmitTimestamps.length > 0 && this.recentEmitTimestamps[0] < cutoff) {
      this.recentEmitTimestamps.shift();
    }
    return Number((this.recentEmitTimestamps.length / 5).toFixed(1));
  }

  getState(): OverlayState {
    return {
      settings: this.getSettings(),
      poll: this.poll ? { ...this.poll, options: this.poll.options.map((o) => ({ ...o })) } : null,
      pinnedMessage: this.pinnedMessage ? { ...this.pinnedMessage } : null,
      hypeTrain: this.hypeTrain ? { ...this.hypeTrain } : null,
      burstState: this.burstState,
      msgsPerSec: this.getLiveMsgsPerSec(),
      activeEmoteCount: this.emotes.listEnabled().length,
      activePackCount: this.packs.listEnabled().length
    };
  }

  updateSettings(patch: Partial<EngineSettings>): OverlayState {
    const prevRunning = this.settings.running;
    const prevSeed = this.settings.seed;
    const prevSkin = this.settings.skin;
    const prevMulti = this.settings.multistreamBadges;

    this.settings = { ...this.settings, ...patch };
    if (patch.viewers !== undefined && patch.targetViewers === undefined) {
      this.settings.targetViewers = patch.viewers;
    }
    // Auto-match Speed white sub counter visibility when switching skins (user can still override manually)
    if (patch.skin !== undefined && patch.skin !== prevSkin && patch.showSubBox === undefined) {
      this.settings.showSubBox = patch.skin === 'speed';
    }

    if (patch.seed !== undefined && patch.seed !== prevSeed) {
      this.rng = mulberry32(this.settings.seed);
      this.rebuildBags();
    }
    if (
      (patch.skin !== undefined && patch.skin !== prevSkin) ||
      (patch.multistreamBadges !== undefined && patch.multistreamBadges !== prevMulti)
    ) {
      this.rebuildCast();
    }

    if (!prevRunning && this.settings.running) {
      this.start();
    } else if (prevRunning && !this.settings.running) {
      this.stop();
    }

    this.emitState();
    return this.getState();
  }

  refreshData(): void {
    this.rebuildCast();
    this.rebuildBags();
    this.emitState();
  }

  rebuildCast(): void {
    const merged = this.packs.getMergedUsernames();
    const rawList = merged.length >= 15 ? merged : [...merged, ...FALLBACK_CAST];
    const seen = new Set<string>();
    const cast: CastMember[] = [];

    for (const item of rawList) {
      const key = item.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const role = (item.role as ChatterRole) || (this.rand() < 0.24 ? 'regular' : this.rand() < 0.42 ? 'sub' : 'viewer');
      const sourcePlatform: 'youtube' | 'twitch' = this.rand() < 0.72 ? 'youtube' : 'twitch';
      const badges = this.buildBadgesForRole(role, sourcePlatform);
      const color = this.pick(TWITCH_COLORS);
      const paint =
        this.settings.skin === 'twitch' && (role === 'vip' || role === 'sub') && this.rand() < 0.14
          ? this.pick(SEVEN_TV_PAINTS)
          : undefined;
      const weight =
        role === 'regular' ? 3.5 : role === 'sub' || role === 'vip' ? 2.2 : role === 'mod' ? 0.5 : role === 'bot' ? 0 : 1.0;

      cast.push({
        name: item.name,
        role,
        color,
        paint,
        badges,
        sourcePlatform,
        weight,
        lastSpokeAt: 0,
        messageCount: 0
      });
    }

    this.cast = cast;
  }

  private buildBadgesForRole(role: ChatterRole, sourcePlatform: 'youtube' | 'twitch'): BadgeType[] {
    const skin = this.settings.skin;
    const badges: BadgeType[] = [];

    // SPEED MULTISTREAM (YouTube + Twitch 1:1): ONLY the crisp YouTube or Twitch platform logo — NO badge clutter!
    if (skin === 'speed') {
      badges.push(sourcePlatform);
      // Very rare single mod/member badge on ~8% of lines just like real Speed chat
      if (role === 'mod') badges.push(sourcePlatform === 'youtube' ? 'yt_mod' : 'mod');
      else if (sourcePlatform === 'twitch' && role === 'vip' && this.rand() < 0.4) badges.push('vip');
      return badges;
    }

    if (skin === 'youtube') {
      if (role === 'mod') badges.push('yt_mod');
      else if (role === 'sub' || (role === 'regular' && this.rand() < 0.35)) badges.push('yt_member');
      else if (this.rand() < 0.05) badges.push('yt_verified');
      return badges;
    }

    if (skin === 'instagram') {
      return badges;
    }

    // TWITCH / xQc / ohnePixel CLEAN MODE:
    // Optional multistream platform icon if toggled on
    if (this.settings.multistreamBadges) {
      badges.push(sourcePlatform);
    }

    if (role === 'bot') {
      badges.push('bot');
      return badges;
    }
    if (role === 'mod') {
      badges.push('mod');
      return badges;
    }
    if (role === 'vip') {
      badges.push('vip');
      return badges;
    }
    // Keep Twitch chat CLEAN: ~65% of chatters have ZERO extra badges, ~30% have 1 clean badge, ~5% have 2
    if (role === 'sub' && this.rand() < 0.55) {
      badges.push(this.pick(['prime', 'founder', 'gifter_1', 'bits_1k', ...STV_REAL_BADGES]));
    } else if (role === 'regular' && this.rand() < 0.25) {
      badges.push(this.pick(['prime', 'turbo', ...STV_REAL_BADGES]));
    } else if (role === 'viewer' && this.rand() < 0.1) {
      badges.push('prime');
    }
    return badges;
  }

  rebuildBags(): void {
    const moods: Mood[] = [
      'stream_start',
      'ambient',
      'hype',
      'fail',
      'funny',
      'chaos',
      'questions',
      'debate_yes',
      'debate_no',
      'gaslight'
    ];
    for (const mood of moods) {
      this.refillBag(mood);
    }
  }

  private refillBag(mood: Mood): void {
    const pool = this.packs.getMergedMoodPool(mood, this.settings.safeMode);
    // Fisher-Yates shuffle
    const copy = [...pool];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    this.bags.set(mood, copy);
  }

  public drawFromBag(mood: Mood, now = Date.now()): PackMessageObj | null {
    let bag = this.bags.get(mood);
    if (!bag || bag.length === 0) {
      this.refillBag(mood);
      bag = this.bags.get(mood);
    }
    if (!bag || bag.length === 0) return null;

    const cooldownMs = 20 * 60 * 1000; // 20 min per-text cooldown
    for (let i = bag.length - 1; i >= 0; i--) {
      const candidate = bag[i];
      const key = normalizeDedupeKey(candidate.text);
      const lastUsed = this.cooldowns.get(key) || 0;
      if (now - lastUsed > cooldownMs) {
        bag.splice(i, 1);
        this.cooldowns.set(key, now);
        return candidate;
      }
    }

    // All items are on cooldown — pick the oldest one so chat never stalls
    const fallback = bag.pop()!;
    this.cooldowns.set(normalizeDedupeKey(fallback.text), now);
    return fallback;
  }

  private pickChatter(roleFilter?: ChatterRole): CastMember {
    const now = Date.now();
    if (roleFilter) {
      const filtered = this.cast.filter((c) => c.role === roleFilter);
      if (filtered.length > 0) return this.pick(filtered);
    }

    const candidates = this.cast.filter((c) => c.role !== 'bot' && now - c.lastSpokeAt > 2800);
    const list = candidates.length > 0 ? candidates : this.cast.filter((c) => c.role !== 'bot');
    const totalWeight = list.reduce((sum, c) => sum + c.weight, 0);
    let r = this.rand() * totalWeight;
    for (const c of list) {
      r -= c.weight;
      if (r <= 0) {
        c.lastSpokeAt = now;
        c.messageCount++;
        return c;
      }
    }
    const chosen = list[0] || this.cast[0];
    chosen.lastSpokeAt = now;
    chosen.messageCount++;
    return chosen;
  }

  start(): void {
    this.settings.running = true;
    if (this.loopTimer) clearTimeout(this.loopTimer);
    this.scheduleNextTick();

    if (!this.viewerTimer) {
      this.viewerTimer = setInterval(() => this.tickViewerDrift(), 4500);
    }
    if (!this.subTickTimer) {
      this.subTickTimer = setInterval(() => this.tickLiveSubsAndWave(), 1500);
    }
    if (!this.botTimer) {
      this.botTimer = setInterval(() => this.maybeEmitBotOrMod(), 38000);
    }
    this.emitState();
  }

  stop(): void {
    this.settings.running = false;
    if (this.loopTimer) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
    this.clearScheduled();
    this.emitState();
  }

  destroy(): void {
    this.stop();
    if (this.viewerTimer) clearInterval(this.viewerTimer);
    if (this.subTickTimer) clearInterval(this.subTickTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.botTimer) clearInterval(this.botTimer);
    this.viewerTimer = null;
    this.subTickTimer = null;
    this.pollTimer = null;
    this.botTimer = null;
  }

  clearChat(): void {
    this.history = [];
    this.emit('clear');
  }

  private emitState(): void {
    this.emit('state', this.getState());
  }

  private decayExcitement(): void {
    const now = Date.now();
    const dtSec = (now - this.lastExciteDecay) / 1000;
    this.lastExciteDecay = now;
    this.excitement *= Math.exp(-dtSec / 5.0);
    if (this.excitement > 2.1) this.burstState = 'hype';
    else if (this.excitement > 1.0) this.burstState = 'burst';
    else if (this.excitement < 0.2 && this.rand() < 0.25) this.burstState = 'lull';
    else this.burstState = 'normal';
  }

  private boostExcitement(amount: number): void {
    this.decayExcitement();
    this.excitement = Math.min(4.2, this.excitement + amount);
  }

  public computeDelayMs(): number {
    this.decayExcitement();
    const now = Date.now();
    if (now < this.readingPauseUntil) {
      return this.randInt(2400, 4200);
    }

    // Calibrated viewer-driven scaling + truly responsive Speed slider (0.1x is genuinely slow, 3x is Speed avalanche!)
    const baseMsgsPerMin = 0.28 * Math.pow(Math.max(15, this.settings.viewers), 0.64);
    const speedSlider = Math.max(0.1, Math.min(4, this.settings.speed));
    // Non-linear speed curve so 0.2x feels calm (~0.12x) while 2.5x feels explosive
    const speedMult = Math.pow(speedSlider, 1.35);
    const stateMult =
      this.burstState === 'hype'
        ? 2.2
        : this.burstState === 'burst'
          ? 1.55
          : this.burstState === 'lull'
            ? 0.45
            : 1.0;

    const effectivePerSec =
      ((baseMsgsPerMin * speedMult * stateMult * this.waveMultiplier) / 60) * (1 + this.excitement * 0.45);
    const meanMs = 1000 / Math.max(0.1, Math.min(18, effectivePerSec));
    const u = Math.max(0.05, this.rand());
    return Math.round(Math.max(55, Math.min(6500, -Math.log(u) * meanMs)));
  }

  private tickLiveSubsAndWave(): void {
    if (!this.settings.running) return;
    // Living chat speed wave: smoothly oscillates between calm lulls and Speed-style chat surges
    this.wavePhase += 0.24 + this.rand() * 0.14;
    const rawWave = Math.sin(this.wavePhase) * 0.65 + Math.sin(this.wavePhase * 2.3) * 0.35;
    // Maps [-1..1] -> [0.55 .. 2.15]
    this.waveMultiplier = rawWave > 0.55 ? 1.5 + (rawWave - 0.55) * 1.45 : Math.max(0.55, 1.0 + rawWave * 0.45);

    if (rawWave > 0.72 && this.excitement < 1.3) {
      this.boostExcitement(0.55);
    }

    // Real-time rolling subscriber growth
    const ratePerMin = Math.max(0, this.settings.subGrowthPerMin || 0);
    if (ratePerMin > 0) {
      const surgeFactor = this.burstState === 'hype' ? 2.2 : this.burstState === 'burst' ? 1.45 : 1.0;
      const expected = (ratePerMin / 40) * surgeFactor * (0.5 + this.rand());
      this.subCarry += expected;
      const whole = Math.floor(this.subCarry);
      if (whole > 0) {
        this.subCarry -= whole;
        this.settings.subscribers += whole;
      }
    }
    this.emitState();
  }

  private scheduleNextTick(): void {
    if (!this.settings.running) return;
    const delay = this.computeDelayMs();
    this.loopTimer = setTimeout(() => {
      if (!this.settings.running) return;
      this.emitAmbientOrMoodMessage();
      this.scheduleNextTick();
    }, delay);
  }

  private getEffectiveMood(): Mood {
    const now = Date.now();
    if (this.temporaryMood && now < this.temporaryMoodUntil) {
      // Even during hype/fail, ~20% of chatters stay ambient/oblivious
      return this.rand() < 0.2 ? 'ambient' : this.temporaryMood;
    }
    this.temporaryMood = null;
    // In normal mode, ~40% ambient/off-topic, ~22% questions, rest current selected mood
    if (this.settings.mood === 'ambient') {
      const r = this.rand();
      if (r < 0.55) return 'ambient';
      if (r < 0.78) return 'questions';
      if (r < 0.88) return 'funny';
      if (r < 0.94) return 'hype';
      return 'chaos';
    }
    const r = this.rand();
    if (r < 0.35) return 'ambient';
    if (r < 0.45) return 'questions';
    return this.settings.mood;
  }

  private emitAmbientOrMoodMessage(): void {
    const mood = this.getEffectiveMood();

    // Instagram floating hearts + occasional "joined" notice
    if (this.settings.skin === 'instagram') {
      if (this.rand() < 0.45) {
        this.emit('heart', this.pick(['#ff3b5c', '#ff758f', '#ffb703', '#fb5607', '#ff006e']));
      }
      if (this.rand() < 0.08) {
        const joiner = this.pickChatter();
        this.emitMessage({
          kind: 'joined',
          chatter: joiner,
          text: 'joined',
          allowEmoteInject: false
        });
        return;
      }
    }

    // Rare mini-beef between 2 regulars (~3.5% chance in ambient)
    if (mood === 'ambient' && this.rand() < 0.035) {
      const beefs = this.packs.getMergedBeefs();
      if (beefs.length > 0) {
        this.triggerMiniBeef(this.pick(beefs));
        return;
      }
    }

    // Emote-only message using fresh non-repeating mood emotes
    const activeEmotes = this.emotes.getForMood(mood);
    const emoteOnlyChance =
      mood === 'hype' || mood === 'funny' || mood === 'chaos' || mood === 'fail'
        ? this.settings.emoteOnlyRate * 1.15
        : this.settings.emoteOnlyRate * 0.5;

    if (activeEmotes.length > 0 && this.rand() < emoteOnlyChance) {
      const chosen = this.pickFreshMoodEmote(activeEmotes);
      const chatter = this.pickChatter();
      const repeatCount = chosen.wide ? 1 : this.rand() < 0.24 ? 2 : 1;
      const tokens: MessageToken[] = [];
      for (let i = 0; i < repeatCount; i++) {
        tokens.push(this.makeEmoteToken(chosen));
      }
      this.emitRendered(chatter, 'chat', tokens, chosen.code);
      this.boostExcitement(0.18);

      // Occasional staggered reaction wave (faithful reaction latency, mixed mood emotes so it doesn't clone-spam)
      if ((mood === 'hype' || mood === 'funny' || mood === 'chaos') && this.rand() < 0.1) {
        this.spawnEmoteEchoTrain(chosen, mood, this.randInt(2, 4));
      }
      return;
    }

    const drawn = this.drawFromBag(mood);
    if (!drawn) return;

    const chatter = this.pickChatter();
    const mutated = this.mutateText(drawn.text);
    const msg = this.emitMessage({
      kind: 'chat',
      chatter,
      text: mutated.text,
      mood,
      allowEmoteInject: true
    });

    this.boostExcitement(drawn.echo ? 0.45 : 0.14);

    // Typo self-correction 1.5 - 2.6s later by the SAME chatter!
    if (mutated.correction) {
      const fix = mutated.correction;
      this.schedule(() => {
        if (!this.settings.running) return;
        this.emitMessage({
          kind: 'chat',
          chatter,
          text: `*${fix}`,
          mood,
          allowEmoteInject: false
        });
      }, this.randInt(1400, 2600));
    }

    // Echo train!
    if (drawn.echo && drawn.echo[1] > 0) {
      const count = this.randInt(drawn.echo[0], drawn.echo[1]);
      this.spawnTextEchoTrain(drawn.text, mood, count);
    }

    // Smart Nightbot reply when someone types !uptime, !specs, !github, !discord, !commands, !playlist
    const cmdMatch = mutated.text.trim().match(/^!(uptime|specs|github|discord|commands|playlist)\b/i);
    if (cmdMatch) {
      this.scheduleBotCommandReply(chatter.name, cmdMatch[1].toLowerCase());
    }

    // Rare mod deletion (<message deleted>) + "mods??"
    if ((mood === 'chaos' || mood === 'fail') && this.rand() < 0.03) {
      this.schedule(() => {
        this.deleteMessage(msg.id);
        this.schedule(() => {
          if (!this.settings.running) return;
          this.emitMessage({
            kind: 'chat',
            chatter: this.pickChatter(),
            text: this.pick(['mods??', 'o7', 'CAUGHT', 'timeout speedrun 💀', 'free my boy']),
            mood: 'chaos',
            allowEmoteInject: true
          });
        }, this.randInt(600, 1400));
      }, this.randInt(1800, 3500));
    }
  }

  private mutateText(raw: string): { text: string; correction?: string } {
    let text = raw.replace(/\{streamer\}/gi, this.settings.streamerName);

    // ~6% chance: inject a natural typo that gets *corrected 2s later!
    if (this.rand() < 0.06) {
      for (const [correct, typo] of TYPO_PAIRS) {
        const re = new RegExp(`\\b${correct}\\b`, 'i');
        if (re.test(text)) {
          return { text: text.replace(re, typo), correction: correct };
        }
      }
    }

    // ~14% chance: elongate last vowel or exclamation ("LETS GOOOOO", "BROOO")
    if (this.rand() < 0.14 && text.length < 30 && /[a-zA-Z]$/.test(text)) {
      const last = text[text.length - 1];
      if (/[oaeiuOAEIU]/.test(last)) {
        text = text + last.repeat(this.randInt(2, 5));
      }
    }

    // ~8% chance: flip to ALL CAPS on short hype/chaos lines
    if (this.rand() < 0.08 && text.length <= 18 && text === text.toLowerCase()) {
      text = text.toUpperCase();
    }

    return { text };
  }

  private makeEmoteToken(emote: EmoteEntry): MessageToken {
    const overlays: EmoteRef[] = [];
    const zw = this.emotes.getZeroWidthOverlays();
    if (zw.length > 0 && !emote.wide && this.rand() < 0.1) {
      overlays.push(toEmoteRef(this.pick(zw)));
    }
    return {
      type: 'emote',
      emote: toEmoteRef(emote),
      overlays: overlays.length > 0 ? overlays : undefined
    };
  }

  public tokenizeText(text: string, mood: Mood, allowEmoteInject: boolean): MessageToken[] {
    const tokens: MessageToken[] = [];
    const words = text.split(/(\s+)/);

    let hasEmote = false;
    for (const part of words) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        tokens.push({ type: 'text', value: part });
        continue;
      }

      if (part.startsWith('@') && part.length > 2) {
        tokens.push({ type: 'mention', value: part });
        continue;
      }

      const stripped = part.replace(/^:|:$/g, '');
      const found = this.emotes.getByCode(stripped);
      if (found) {
        tokens.push(this.makeEmoteToken(found));
        hasEmote = true;
      } else {
        tokens.push({ type: 'text', value: part });
      }
    }

    // Optionally append a mood-matched animated 7TV emote (~32% chance, never repeating immediately)
    if (allowEmoteInject && !hasEmote && this.rand() < 0.32) {
      const moodEmotes = this.emotes.getForMood(mood);
      if (moodEmotes.length > 0) {
        tokens.push({ type: 'text', value: ' ' });
        tokens.push(this.makeEmoteToken(this.pickFreshMoodEmote(moodEmotes)));
      }
    }

    return tokens;
  }

  private emitMessage(opts: {
    kind: RenderedMessage['kind'];
    chatter: CastMember;
    text: string;
    mood?: Mood;
    allowEmoteInject?: boolean;
    replyTo?: { user: string; text: string };
    superchat?: RenderedMessage['superchat'];
    eventMeta?: RenderedMessage['eventMeta'];
  }): RenderedMessage {
    const tokens = this.tokenizeText(opts.text, opts.mood || 'ambient', Boolean(opts.allowEmoteInject));
    return this.emitRendered(
      opts.chatter,
      opts.kind,
      tokens,
      opts.text,
      opts.replyTo,
      opts.superchat,
      opts.eventMeta
    );
  }

  private emitRendered(
    chatter: CastMember,
    kind: RenderedMessage['kind'],
    tokens: MessageToken[],
    rawText: string,
    replyTo?: { user: string; text: string },
    superchat?: RenderedMessage['superchat'],
    eventMeta?: RenderedMessage['eventMeta']
  ): RenderedMessage {
    const isFirstTime = chatter.messageCount === 1 && chatter.role === 'viewer' && this.rand() < 0.22;
    const msg: RenderedMessage = {
      id: `m_${Date.now().toString(36)}_${++this.msgCounter}`,
      ts: Date.now(),
      kind,
      user: {
        name: chatter.name,
        color: chatter.color,
        paint: chatter.paint,
        badges: chatter.badges,
        role: chatter.role,
        sourcePlatform: chatter.sourcePlatform,
        isFirstTime
      },
      platform: this.settings.skin,
      tokens,
      rawText,
      replyTo,
      superchat,
      eventMeta
    };

    this.history.push(msg);
    if (this.history.length > 80) this.history.shift();
    this.recentEmitTimestamps.push(msg.ts);
    this.emit('message', msg);
    return msg;
  }

  deleteMessage(id: string): void {
    const found = this.history.find((m) => m.id === id);
    if (found) found.deleted = true;
    this.emit('delete_message', id);
  }

  private pickFreshMoodEmote(pool: EmoteEntry[]): EmoteEntry {
    const now = Date.now();
    const cooldownMs = Math.max(4500, Math.round(16000 / Math.max(0.5, this.settings.speed)));
    const fresh = pool.filter(
      (e) => e.id !== this.lastEmoteId && now - (this.emoteCooldowns.get(e.id) || 0) > cooldownMs
    );
    const candidates = fresh.length > 0 ? fresh : pool.filter((e) => e.id !== this.lastEmoteId);
    const chosen = this.pick(candidates.length > 0 ? candidates : pool);
    this.lastEmoteId = chosen.id;
    this.emoteCooldowns.set(chosen.id, now);
    return chosen;
  }

  private spawnTextEchoTrain(baseText: string, mood: Mood, count: number): void {
    const speedScale = Math.max(0.45, Math.min(2.2, this.settings.speed));
    let elapsed = Math.round(this.randInt(550, 1100) / speedScale);
    for (let i = 0; i < count; i++) {
      elapsed += Math.round(this.randInt(420, 980) / speedScale);
      this.schedule(() => {
        if (!this.settings.running) return;
        const chatter = this.pickChatter();
        let variant = baseText;
        if (this.rand() < 0.25) variant = variant.toUpperCase();
        else if (this.rand() < 0.2) variant = variant.toLowerCase();
        // Only repeat single-token hype words ("W W"), never chop multi-word phrases
        if (!variant.includes(' ') && variant.length <= 6 && this.rand() < 0.25) {
          variant = `${variant} ${variant}`;
        }
        this.emitMessage({
          kind: 'chat',
          chatter,
          text: variant,
          mood,
          allowEmoteInject: this.rand() < 0.35
        });
      }, elapsed);
    }
  }

  private spawnEmoteEchoTrain(emote: EmoteEntry, mood: Mood, count: number): void {
    const speedScale = Math.max(0.5, Math.min(2.2, this.settings.speed));
    const pool = this.emotes.getForMood(mood);
    let elapsed = Math.round(this.randInt(700, 1300) / speedScale);
    for (let i = 0; i < count; i++) {
      elapsed += Math.round(this.randInt(650, 1550) / speedScale);
      this.schedule(() => {
        if (!this.settings.running) return;
        const chatter = this.pickChatter();
        // Half the followers react with a different emote from the same mood so chat doesn't clone-spam
        const chosen = pool.length > 1 && this.rand() < 0.55 ? this.pickFreshMoodEmote(pool) : emote;
        const reps = chosen.wide ? 1 : this.rand() < 0.22 ? 2 : 1;
        const tokens: MessageToken[] = [];
        for (let r = 0; r < reps; r++) tokens.push(this.makeEmoteToken(chosen));
        this.emitRendered(chatter, 'chat', tokens, chosen.code);
      }, elapsed);
    }
  }

  private triggerMiniBeef(beef: { a: string; b: string }): void {
    const chatterA = this.pickChatter('regular');
    let chatterB = this.pickChatter('sub');
    if (chatterB.name === chatterA.name) chatterB = this.pickChatter();

    this.emitMessage({
      kind: 'chat',
      chatter: chatterA,
      text: beef.a,
      mood: 'ambient',
      allowEmoteInject: true
    });

    this.schedule(() => {
      if (!this.settings.running) return;
      this.emitMessage({
        kind: 'chat',
        chatter: chatterB,
        text: `@${chatterA.name} ${beef.b}`,
        mood: 'funny',
        allowEmoteInject: true,
        replyTo: { user: chatterA.name, text: beef.a }
      });
    }, this.randInt(1900, 3400));
  }

  // --- Public Live Triggers (Control Panel, Hotkeys, HTTP API, Voice Listener) ---

  triggerMoodWave(mood: Mood, durationMs = 9000): void {
    this.temporaryMood = mood;
    this.temporaryMoodUntil = Date.now() + durationMs;
    this.boostExcitement(1.9);

    // Authentic 0.8s - 2.5s reaction latency!
    const waveSize = this.randInt(7, 13);
    for (let i = 0; i < waveSize; i++) {
      // First reactors land at 0.8-1.5s, peak around ~2.8-3.8s, trail out to ~6.5s
      const delay = Math.round(800 + i * this.randInt(220, 460) + this.randInt(0, 350));
      this.schedule(() => {
        if (!this.settings.running) return;
        const emotes = this.emotes.getForMood(mood);
        if (emotes.length > 0 && this.rand() < 0.34) {
          const e = this.pickFreshMoodEmote(emotes);
          this.emitRendered(this.pickChatter(), 'chat', [this.makeEmoteToken(e)], e.code);
          return;
        }
        const drawn = this.drawFromBag(mood);
        if (!drawn) return;
        const mutated = this.mutateText(drawn.text);
        this.emitMessage({
          kind: 'chat',
          chatter: this.pickChatter(),
          text: mutated.text,
          mood,
          allowEmoteInject: true
        });
      }, delay);
    }

    if (mood === 'hype' || mood === 'chaos') {
      this.settings.viewers += this.randInt(18, 95);
      this.emitState();
    }
  }

  triggerStreamStart(): void {
    const pool = this.packs.getMergedMoodPool('stream_start', this.settings.safeMode);
    const tier1 = pool.filter((m) => m.order === 1);
    const tier2 = pool.filter((m) => m.order === 2);
    const tier3 = pool.filter((m) => !m.order || m.order === 3);

    const sequence = [
      ...(tier1.length ? tier1.slice(0, 3) : [{ text: 'first' }, { text: 'FIRSTTTT' }]),
      ...(tier2.length ? tier2.slice(0, 4) : [{ text: 'early gang' }, { text: 'yooo hes live' }]),
      ...(tier3.length ? tier3.slice(0, 4) : [{ text: 'noti squad' }])
    ];

    let delay = 400;
    for (const item of sequence) {
      delay += this.randInt(320, 780);
      this.schedule(() => {
        this.emitMessage({
          kind: 'chat',
          chatter: this.pickChatter(),
          text: item.text,
          mood: 'stream_start',
          allowEmoteInject: true
        });
      }, delay);
    }
  }

  triggerDebate(question?: string, options?: [string, string]): void {
    this.boostExcitement(2.2);
    if (question) {
      this.startPoll(question, options || ['YES DO IT', 'NOOO DONT'], 22);
    }

    const total = this.randInt(12, 18);
    for (let i = 0; i < total; i++) {
      const delay = 850 + i * this.randInt(240, 480) + this.randInt(0, 300);
      const side: Mood = this.rand() < 0.5 ? 'debate_yes' : 'debate_no';
      this.schedule(() => {
        if (!this.settings.running) return;
        const drawn = this.drawFromBag(side);
        if (!drawn) return;
        this.emitMessage({
          kind: 'chat',
          chatter: this.pickChatter(),
          text: this.mutateText(drawn.text).text,
          mood: side,
          allowEmoteInject: true
        });
      }, delay);
    }
  }

  injectLiveWave(opts: {
    mood: Mood;
    messages: string[];
    debateSplit?: boolean;
    pollQuestion?: string;
    pollOptions?: [string, string];
  }): void {
    this.boostExcitement(2.1);
    this.temporaryMood = opts.mood;
    this.temporaryMoodUntil = Date.now() + 8000;

    if (opts.pollQuestion && opts.pollOptions) {
      this.startPoll(opts.pollQuestion, opts.pollOptions, 22);
    }

    // Staggered realistic stream latency: 0.9s to ~5.5s
    opts.messages.forEach((line, idx) => {
      const delay = 900 + idx * this.randInt(240, 480) + this.randInt(0, 280);
      this.schedule(() => {
        if (!this.settings.running) return;
        this.emitMessage({
          kind: 'chat',
          chatter: this.pickChatter(),
          text: line,
          mood: opts.mood,
          allowEmoteInject: true
        });
      }, delay);
    });

    // Mix in 2-4 emote reactions mid-wave
    const moodEmotes = this.emotes.getForMood(opts.mood);
    if (moodEmotes.length > 0) {
      const extraEmotes = this.randInt(2, 4);
      for (let i = 0; i < extraEmotes; i++) {
        this.schedule(() => {
          if (!this.settings.running) return;
          const e = this.pickFreshMoodEmote(moodEmotes);
          this.emitRendered(this.pickChatter(), 'chat', [this.makeEmoteToken(e)], e.code);
        }, this.randInt(1300, 4200));
      }
    }
  }

  triggerLoudMicSpike(): void {
    this.injectLiveWave({
      mood: 'chaos',
      messages: [
        'MY EARS 💀💀💀',
        'BRO CHILLLLLL',
        'RIP HEADPHONE USERS',
        'AYYYYOOOOO',
        'ICANT 😭😭😭',
        'VOLUME WARNING',
        'W SCREAM',
        'LMAOOOOO'
      ]
    });
  }

  triggerSuperChat(custom?: { text?: string; amount?: number; currency?: string; user?: string }): void {
    const pool = this.packs.getMergedSuperchats(this.settings.safeMode);
    const picked =
      custom?.text
        ? {
            text: custom.text,
            amount: custom.amount || 200,
            currency: custom.currency || 'INR'
          }
        : pool.length > 0
          ? this.pick(pool)
          : { text: 'W stream keep cooking!', amount: 200, currency: 'INR' };

    const chatter = custom?.user
      ? { ...this.pickChatter('sub'), name: custom.user }
      : this.pickChatter('sub');

    const stickers = this.emotes.listEnabled().filter((e) => e.sticker || e.animated);
    const stickerUrl = stickers.length > 0 && this.rand() < 0.45 ? this.pick(stickers).url : undefined;

    this.emitMessage({
      kind: 'superchat',
      chatter,
      text: picked.text,
      mood: 'hype',
      allowEmoteInject: false,
      superchat: {
        amount: picked.amount,
        currency: picked.currency,
        tier: superchatTier(picked.amount, picked.currency),
        stickerUrl
      }
    });

    // Chat reacts to big Super Chats
    this.schedule(() => {
      this.emitMessage({
        kind: 'chat',
        chatter: this.pickChatter(),
        text: this.pick(['W DONO', 'W SUPERCHAT', 'RICH CHATTER', 'LMAOOO W DONO']),
        mood: 'hype',
        allowEmoteInject: true
      });
    }, this.randInt(1000, 2000));
  }

  triggerGiftSubBomb(count = 10): void {
    const gifter = this.pickChatter('sub');
    this.settings.subscribers += count;
    this.hypeTrain = {
      level: Math.min(5, (this.hypeTrain?.level || 0) + 1),
      percent: this.randInt(35, 92),
      active: true
    };
    this.emitState();

    this.emitMessage({
      kind: 'gift_sub',
      chatter: gifter,
      text: `gifted ${count} Tier 1 Subs to the community!`,
      mood: 'hype',
      allowEmoteInject: false,
      eventMeta: { count }
    });

    // Instant sub-bomb celebration wave
    const cheers = ['W GIFTER', 'W', 'THANK YOU', 'POGGERS', 'LETS GOOOO', 'W SUBS', 'OIL PRINCE IN CHAT'];
    for (let i = 0; i < Math.min(12, count + 2); i++) {
      this.schedule(() => {
        this.emitMessage({
          kind: 'chat',
          chatter: this.pickChatter(),
          text: this.pick(cheers),
          mood: 'hype',
          allowEmoteInject: true
        });
      }, 600 + i * this.randInt(160, 340));
    }

    // End hype train after 25s
    this.schedule(() => {
      this.hypeTrain = null;
      this.emitState();
    }, 25000);
  }

  triggerRaid(from = 'chat_raiders', count = 142): void {
    this.settings.viewers += count;
    this.settings.targetViewers += Math.round(count * 0.75);
    this.emitState();

    this.emitMessage({
      kind: 'raid',
      chatter: this.pickChatter('vip'),
      text: `${from} is raiding with a party of ${count}!`,
      mood: 'hype',
      allowEmoteInject: false,
      eventMeta: { from, count }
    });

    for (let i = 0; i < 12; i++) {
      this.schedule(() => {
        this.emitMessage({
          kind: 'chat',
          chatter: this.pickChatter(),
          text: this.pick(['RAIDDD', 'W RAID', `RAID FROM ${from.toUpperCase()}`, 'LETS GOOO RAID', 'HI YOUTUBE']),
          mood: 'hype',
          allowEmoteInject: true
        });
      }, 700 + i * this.randInt(170, 360));
    }
  }

  startPoll(question: string, options: string[], durationSec = 25): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.poll = {
      id: `poll_${Date.now().toString(36)}`,
      question,
      options: options.map((label) => ({ label, votes: this.randInt(2, 9) })),
      endsAt: Date.now() + durationSec * 1000
    };
    this.emitState();

    this.pollTimer = setInterval(() => {
      if (!this.poll) return;
      if (Date.now() >= this.poll.endsAt) {
        if (this.pollTimer) clearInterval(this.pollTimer);
        this.pollTimer = null;
        this.schedule(() => {
          this.poll = null;
          this.emitState();
        }, 5000);
        return;
      }
      // Organic votes ticking up
      const idx = this.rand() < 0.54 ? 0 : this.randInt(0, this.poll.options.length - 1);
      this.poll.options[idx].votes += this.randInt(1, Math.max(3, Math.round(this.settings.viewers / 450)));
      this.emitState();
    }, 900);
  }

  setPinnedMessage(text: string | null, user?: string): void {
    this.pinnedMessage = text ? { user: user || this.settings.streamerName, text } : null;
    this.emitState();
  }

  triggerReadingPause(durationMs = 5500): void {
    this.readingPauseUntil = Date.now() + durationMs;
  }

  runTimeline(events: TimelineEvent[]): void {
    for (const ev of events) {
      this.schedule(() => {
        if (ev.action === 'mood' && ev.value) this.triggerMoodWave(ev.value as Mood);
        else if (ev.action === 'superchat') this.triggerSuperChat(ev.value ? { text: ev.value } : undefined);
        else if (ev.action === 'gift_sub') this.triggerGiftSubBomb(ev.count || 10);
        else if (ev.action === 'raid') this.triggerRaid(ev.value || 'chat_raiders', ev.count || 142);
        else if (ev.action === 'gaslight') this.triggerMoodWave('gaslight');
        else if (ev.action === 'debate') this.triggerDebate(ev.value || 'Should he do it?');
        else if (ev.action === 'poll') this.startPoll(ev.value || 'Will he fix it without AI?', ['YES', 'NO 💀']);
        else if (ev.action === 'pause_reading') this.triggerReadingPause(ev.count || 5500);
      }, Math.max(0, ev.atSec * 1000));
    }
  }

  private tickViewerDrift(): void {
    if (!this.settings.running) return;
    // Mean-reverting random walk every ~6.5s
    const diff = this.settings.targetViewers - this.settings.viewers;
    const pull = diff * 0.12;
    const noiseScale = Math.max(2, Math.round(this.settings.targetViewers * 0.012));
    const noise = (this.rand() - 0.48) * 2 * noiseScale;
    this.settings.viewers = Math.max(1, Math.round(this.settings.viewers + pull + noise));
    if (this.rand() < 0.25) {
      this.settings.subscribers += this.randInt(0, 2);
    }
    this.emitState();
  }

  private scheduleBotCommandReply(requester: string, cmd: string): void {
    const mins = Math.max(1, Math.floor((Date.now() - this.streamStartedAt) / 60000));
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    const replies: Record<string, string> = {
      uptime: `@${requester} ${this.settings.streamerName} has been live for ${hrs > 0 ? `${hrs}h ${rem}m` : `${rem}m`}!`,
      specs: `@${requester} Specs: Custom Streaming Rig · 1080p60 OBS · Chat Is This Peak Overlay`,
      github: `@${requester} Check out the channel links in the bio / about section!`,
      discord: `@${requester} Join the community Discord for stream alerts & lobbies!`,
      commands: `@${requester} Commands: !uptime !specs !discord !playlist !github`,
      playlist: `@${requester} Current vibe: Late Night Lo-Fi & Synth Mix`
    };
    const replyText = replies[cmd];
    if (!replyText) return;

    this.schedule(() => {
      if (!this.settings.running) return;
      const bot = this.pickChatter('bot');
      this.emitMessage({
        kind: 'chat',
        chatter: bot,
        text: replyText,
        mood: 'ambient',
        allowEmoteInject: false
      });
    }, this.randInt(900, 1700));
  }

  private maybeEmitBotOrMod(): void {
    if (!this.settings.running) return;
    if (this.rand() < 0.45) {
      const bot = this.pickChatter('bot');
      this.emitMessage({
        kind: 'chat',
        chatter: bot,
        text: this.pick([
          `Subscribe & turn on notifications for ${this.settings.streamerName}!`,
          'Type !github !discord !specs in chat for commands',
          'Enjoying the stream? Drop a W in chat!'
        ]),
        mood: 'ambient',
        allowEmoteInject: false
      });
    } else if (this.rand() < 0.35) {
      const mod = this.pickChatter('mod');
      this.emitMessage({
        kind: 'chat',
        chatter: mod,
        text: this.pick(['chill with the spam chat', 'keep it clean guys', '!discord', 'W stream today']),
        mood: 'ambient',
        allowEmoteInject: false
      });
    }
  }
}
