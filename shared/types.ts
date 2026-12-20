export type PlatformSkin = 'speed' | 'twitch' | 'youtube' | 'instagram';

export type Mood =
  | 'stream_start'
  | 'ambient'
  | 'hype'
  | 'fail'
  | 'funny'
  | 'chaos'
  | 'questions'
  | 'debate_yes'
  | 'debate_no'
  | 'gaslight';

export type ChatterRole = 'viewer' | 'regular' | 'sub' | 'member' | 'mod' | 'vip' | 'bot';

export type BadgeType =
  | 'twitch'
  | 'youtube'
  | 'kick'
  | 'mod'
  | 'vip'
  | 'verified'
  | 'prime'
  | 'turbo'
  | 'founder'
  | 'gifter_1'
  | 'gifter_25'
  | 'gifter_50'
  | 'gifter_leader'
  | 'bits_100'
  | 'bits_1k'
  | 'bits_5k'
  | 'bits_10k'
  | 'predict_blue'
  | 'predict_pink'
  | 'artist'
  | 'glhf'
  | 'bot'
  | 'ffz_supporter'
  | 'stv_1'
  | 'stv_2'
  | 'stv_3'
  | 'stv_4'
  | 'stv_5'
  | 'stv_6'
  | 'stv_7'
  | 'stv_8'
  | 'yt_mod'
  | 'yt_member'
  | 'yt_verified';

export type SlideAnimation = 'slide-right' | 'slide-left' | 'slide-up';

export type AiDirectorMode = 'off' | 'reactive' | 'hybrid' | 'autonomous';

export type StageFilterMode = 'all' | 'questions_only' | 'ai_focus' | 'reactions_only';

export interface EmoteRef {
  id: string;
  code: string;
  url: string;
  animated: boolean;
  wide: boolean;
  zeroWidth: boolean;
  sticker?: boolean;
}

export interface EmoteEntry extends EmoteRef {
  moods: Mood[];
  source: '7tv' | 'custom';
  enabled: boolean;
  width?: number;
  height?: number;
}

export interface PackMessageObj {
  text: string;
  weight?: number;
  platforms?: PlatformSkin[];
  order?: 1 | 2 | 3;
  echo?: [number, number];
}

export type PackMessageItem = string | PackMessageObj;

export interface PackUsernameObj {
  name: string;
  role?: ChatterRole;
}

export interface PackSuperChat {
  text: string;
  amount: number;
  currency: string;
  sticker?: string;
}

export interface PackBeefPair {
  a: string;
  b: string;
}

export interface ChatPack {
  schema_version: '1.0';
  pack: {
    id: string;
    name: string;
    author?: string;
    generated_with?: string;
    created?: string;
    trend_window?: string;
    lang?: string;
    niche?: string;
    license?: string;
  };
  enabled?: boolean;
  usernames?: Array<string | PackUsernameObj>;
  moods: Partial<Record<Mood, PackMessageItem[]>>;
  superchats?: PackSuperChat[];
  beefs?: PackBeefPair[];
}

export type MessageToken =
  | { type: 'text'; value: string }
  | { type: 'mention'; value: string }
  | { type: 'emote'; emote: EmoteRef; overlays?: EmoteRef[] };

export interface RenderedMessage {
  id: string;
  ts: number;
  kind:
    | 'chat'
    | 'superchat'
    | 'sub'
    | 'gift_sub'
    | 'raid'
    | 'system'
    | 'member'
    | 'joined';
  user: {
    name: string;
    color: string;
    paint?: string;
    badges: BadgeType[];
    role: ChatterRole;
    sourcePlatform?: 'youtube' | 'twitch';
    isFirstTime?: boolean;
  };
  platform: PlatformSkin;
  tokens: MessageToken[];
  rawText: string;
  replyTo?: { user: string; text: string };
  superchat?: {
    amount: number;
    currency: string;
    tier: 1 | 2 | 3 | 4 | 5;
    stickerUrl?: string;
  };
  eventMeta?: {
    count?: number;
    months?: number;
    from?: string;
  };
  deleted?: boolean;
}

export interface LivePoll {
  id: string;
  question: string;
  options: Array<{ label: string; votes: number }>;
  endsAt: number;
}

export interface TimelineEvent {
  atSec: number;
  action:
    | 'mood'
    | 'superchat'
    | 'gift_sub'
    | 'raid'
    | 'gaslight'
    | 'debate'
    | 'poll'
    | 'pause_reading'
    | 'qa_burst'
    | 'stage';
  value?: string;
  count?: number;
}

export interface EngineSettings {
  skin: PlatformSkin;
  running: boolean;
  viewers: number;
  targetViewers: number;
  subscribers: number;
  subGrowthPerMin: number;
  speed: number;
  mood: Mood;
  stage: number;
  stageFilter: StageFilterMode;
  aiMode: AiDirectorMode;
  aiSwarmLevel?: number;
  streamerName: string;
  streamerPersona?: string;
  streamTopic: string;
  nameMentionRate: number;
  questionRate: number;
  wearingHeadphones: boolean;
  hasCamera: boolean;
  blockOtherStreamers: boolean;
  blockedTerms: string;
  hideShortcutHints: boolean;
  globalHotkeysEnabled: boolean;
  showHud: boolean;
  showSubBox: boolean;
  showSimulatedBadge: boolean;
  multistreamBadges: boolean;
  compactNames: 'auto' | 'compact' | 'full';
  animation: SlideAnimation;
  fontSize: number;
  emoteScale: number;
  emoteOnlyRate: number;
  safeMode: boolean;
  seed: number;
  llmEndpoint: string;
  llmModel: string;
  llmApiKey: string;
  llmEnabled: boolean;
}

export interface AiDirectorStatus {
  mode: AiDirectorMode;
  phase: 'pack_warmup' | 'ai_live' | 'offline_rules';
  connected: boolean;
  warmed: boolean;
  model: string;
  generatedCount: number;
  aiPercent: number;
  aiMsgsPerSec: number;
  modelTps: number;
  queueDepth: number;
  lastError?: string;
}

export interface OverlayState {
  settings: EngineSettings;
  poll: LivePoll | null;
  pinnedMessage: { user: string; text: string } | null;
  hypeTrain: { level: number; percent: number; active: boolean } | null;
  burstState: 'lull' | 'normal' | 'burst' | 'hype';
  msgsPerSec: number;
  activeEmoteCount: number;
  activePackCount: number;
  aiStatus: AiDirectorStatus;
  recentQuestions: Array<{ id: string; user: string; text: string; ts: number }>;
}

export type ServerWsEvent =
  | { type: 'init'; state: OverlayState; history: RenderedMessage[] }
  | { type: 'state'; state: OverlayState }
  | { type: 'message'; message: RenderedMessage }
  | { type: 'delete_message'; id: string }
  | { type: 'clear' }
  | { type: 'heart'; color: string };
