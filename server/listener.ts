import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { EngineSettings, Mood, StageFilterMode } from '../shared/types.js';
import { isMessageSafe } from './packs.js';

let ollamaBootPromise: Promise<boolean> | null = null;
let spawnedOllama: ChildProcess | null = null;
let lastOllamaLaunchAt = 0;

export function stopSpawnedOllama(): void {
  if (spawnedOllama) {
    try {
      spawnedOllama.kill();
    } catch {
      // ignore
    }
    spawnedOllama = null;
  }
}

export async function ensureOllamaRunning(endpoint: string): Promise<boolean> {
  if (!isOllamaLike(endpoint)) return true;
  const baseUrl = getOllamaBaseUrl(endpoint);
  try {
    const r = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(1200) });
    if (r.ok) return true;
  } catch {
    // Not running yet — try auto-launching local Ollama silently
  }
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(baseUrl)) return false;
  if (ollamaBootPromise) return ollamaBootPromise;
  if (spawnedOllama && spawnedOllama.exitCode === null) return false;
  if (Date.now() - lastOllamaLaunchAt < 15000) return false;

  lastOllamaLaunchAt = Date.now();
  ollamaBootPromise = (async () => {
    const candidates = [
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe') : '',
      'ollama'
    ].filter(Boolean);
    const bin = candidates.find((c) => c === 'ollama' || fs.existsSync(c));
    if (!bin) return false;
    try {
      // IMPORTANT: keep detached: false so Windows honors windowsHide (CREATE_NO_WINDOW).
      // With detached: true, Node overrides windowsHide and Ollama's GPU probes flash ~20 cmd windows.
      const child = spawn(bin, ['serve'], {
        detached: false,
        stdio: 'ignore',
        windowsHide: true
      });
      spawnedOllama = child;
      child.on('exit', () => {
        if (spawnedOllama === child) spawnedOllama = null;
      });
      child.on('error', () => {
        if (spawnedOllama === child) spawnedOllama = null;
      });
    } catch {
      return false;
    }
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try {
        const r = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) return true;
      } catch {
        // wait
      }
    }
    return false;
  })().finally(() => {
    ollamaBootPromise = null;
  });

  return ollamaBootPromise;
}

export interface VoiceContext {
  recentChat?: string[];
  recentSpeech?: string[];
  seenKeys?: Set<string>;
  mode?: 'ambient' | 'focus';
}

export interface VoiceReactionResult {
  source: 'local-rules' | 'local-llm';
  detectedIntent: string;
  mood: Mood;
  debateSplit?: boolean;
  messages: string[];
  pollQuestion?: string;
  pollOptions?: string[];
  pinText?: string;
  correctedTranscript?: string;
  targetStage?: number;
  latencyMs: number;
}

export interface LocalAiProbeResult {
  ok: boolean;
  provider: 'ollama' | 'openai-compat';
  models: string[];
  activeModel: string;
  warmed: boolean;
  latencyMs: number;
  error?: string;
}

const OTHER_STREAMER_PATTERNS = [
  /\bishowspeed\b/i,
  /\biso\s*speed\b/i,
  /\bspeed\s*(raid|fan|react|clip|bark)/i,
  /\bxqc\b/i,
  /\bkai\s*cenat\b/i,
  /\badin\s*ross\b/i,
  /\bhasanabi\b/i,
  /\bcaseoh\b/i,
  /\bpokimane\b/i,
  /\bvalkyrae\b/i,
  /\bkaicenat\b/i
];

const HEADPHONE_PATTERN = /\b(headset|headphones|headphone|earphones|earbuds|airpods)\b/i;
const CAMERA_PATTERN = /\b(haircut|webcam|camera|cam\s*froze|room\s*looks|walked\s*behind|lighting)\b/i;
const AI_SLOP_PATTERN =
  /\b(as an ai|language model|great stream keep it up|youre doing amazing|wonderful content|keep up the good work|happy to help|here are some|certainly!|realistic unique short|short messages|lets debate)\b/i;

const WORD_NUMBERS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10
};

export function passesContextFilters(
  text: string,
  settings: Pick<
    EngineSettings,
    'wearingHeadphones' | 'hasCamera' | 'blockOtherStreamers' | 'blockedTerms' | 'streamTopic'
  >
): boolean {
  if (!text || !text.trim()) return false;
  if (!settings.wearingHeadphones && HEADPHONE_PATTERN.test(text)) return false;
  if (!settings.hasCamera && CAMERA_PATTERN.test(text)) return false;

  const topicLower = (settings.streamTopic || '').toLowerCase();
  if (settings.blockOtherStreamers) {
    for (const pat of OTHER_STREAMER_PATTERNS) {
      if (pat.test(text) && !pat.test(topicLower)) return false;
    }
  }

  if (settings.blockedTerms && settings.blockedTerms.trim()) {
    const terms = settings.blockedTerms
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 2);
    const lower = text.toLowerCase();
    for (const term of terms) {
      if (lower.includes(term)) return false;
    }
  }
  return true;
}

function cleanOptionPhrase(raw: string, side: 'left' | 'right'): string {
  let s = raw.trim().replace(/^[.,?!\s]+|[.,?!\s]+$/g, '');
  const leadRe =
    /^(?:guys|chat|wait|bro|so|ok|okay|like|should i|should we|do i|need to|pick|choose|go|take|use|wear|try|buy|between|either|want|in this|on this|for this|the|a|an|to|for)\s+/i;
  while (leadRe.test(s)) {
    s = s.replace(leadRe, '').trim();
  }
  const trailRe =
    /\s+(?:right here|right now|here|now|today|color|colour|option|one|chat|guys|bro|please|pls|which way|which one|for me|in this|rn)$/i;
  while (trailRe.test(s)) {
    s = s.replace(trailRe, '').trim();
  }
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length > 2) {
    s = side === 'left' ? words.slice(-2).join(' ') : words.slice(0, 2).join(' ');
  }
  return s.slice(0, 22);
}

export function extractChoiceOptions(transcript: string): string[] | null {
  if (/\b(?:or\s+not|or\s+nah|yes\s+or\s+no)\b/i.test(transcript)) return null;

  const cleaned = transcript
    .replace(/\b(?:vote for|pick|choose|play|do you guys|should i|would you|which one)\b/gi, ' ')
    .replace(/[?!.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Comma + "or" multi-option list: "valo, minecraft, or cs2" -> ["valo", "minecraft", "cs2"]
  if (cleaned.includes(',') && /\bor\b/i.test(cleaned)) {
    const parts = cleaned
      .split(/,|\bor\b/i)
      .map((p, idx) => cleanOptionPhrase(p, idx === 0 ? 'left' : 'right'))
      .filter((p) => p.length >= 2);
    const unique = Array.from(new Set(parts.map((p) => p.toLowerCase()))).map(
      (lo) => parts.find((p) => p.toLowerCase() === lo)!
    );
    if (unique.length >= 2 && unique.length <= 4) {
      return unique;
    }
  }

  const normalized = cleaned.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  const m = normalized.match(/\b([a-z0-9][a-z0-9\s'-]{1,28})\s+or\s+([a-z0-9][a-z0-9\s'-]{1,28})\b/i);
  if (!m) return null;
  const rawA = m[1].trim().toLowerCase();
  const rawB = m[2].trim().toLowerCase();
  if (rawB === 'not' || rawB === 'nah' || (rawA === 'yes' && rawB === 'no')) return null;

  const optA = cleanOptionPhrase(m[1], 'left');
  const optB = cleanOptionPhrase(m[2], 'right');
  if (!optA || !optB || optA.toLowerCase() === optB.toLowerCase()) return null;
  return [optA, optB];
}

export function extractChoicePair(transcript: string): [string, string] | null {
  const opts = extractChoiceOptions(transcript);
  if (!opts || opts.length < 2) return null;
  return [opts[0], opts[1]];
}

export function extractStageCommand(transcript: string): number | null {
  const t = transcript.trim().toLowerCase();
  const digitMatch = t.match(/\b(?:stage|level)\s*(10|[0-9])\b/);
  if (digitMatch) return Number(digitMatch[1]);
  const wordMatch = t.match(/\b(?:stage|level)\s+(zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/);
  if (wordMatch) return WORD_NUMBERS[wordMatch[1]] ?? null;
  return null;
}

function buildChoiceMessages(optA: string, optB: string): string[] {
  const aUp = optA.toUpperCase();
  const bUp = optB.toUpperCase();
  const aLo = optA.toLowerCase();
  const bLo = optB.toLowerCase();
  return [
    `${aUp} CLEARLY`,
    `${bLo} 100%`,
    `go ${aLo} trust me`,
    `DO NOT PICK ${bUp} 💀`,
    `${bUp} IS PEAK`,
    `nah ${aLo} clears ngl`,
    `${bLo} looks safer bro`,
    `TRUST ${aUp}`,
    `why is chat split 😭`,
    `${bUp} ${bUp} ${bUp}`,
    `${aLo} lowkey better tbh`,
    `pick ${bLo} or ur cooked`
  ];
}

const QA_QUESTION_POOL = [
  'if you had 24 hours with zero internet what would u even do',
  'whats the wildest thing u did this week without telling chat',
  'honest take: whats the most overrated game right now',
  'wait why did u actually choose this over sleeping rn',
  'if chat gave u 1000 bucks right now what are u buying first',
  'whats one skill u wish you learned 3 years ago',
  'be honest how many tabs do you have open right now 💀',
  'what food can you eat 5 days in a row without getting tired of it',
  'whats the biggest fail you ever had that turned into a W later',
  'do you actually read chat while focused or are u pretending 😭',
  'if you could delete one annoying bug in real life what is it',
  'night owl mode or forced to wake up early?',
  'whats a hobby u want to try this year that nobody expects',
  'chat wants to know: worst impulse purchase u ever made?',
  'what song has been stuck in your head all week',
  'if this stream hits 10x viewers tomorrow whats the first change u make'
];

export function detectVoiceIntentLocal(
  transcript: string,
  streamerName = 'Streamer',
  settingsPatch?: Partial<EngineSettings>
): VoiceReactionResult {
  const start = Date.now();
  const clean = transcript.trim();
  const t = clean.toLowerCase();

  // 0. Stage trigger via voice ("stage 7", "stage zero", "stage ten")
  const stageNum = extractStageCommand(t);
  if (stageNum !== null) {
    return {
      source: 'local-rules',
      detectedIntent: `set_stage_${stageNum}`,
      mood: stageNum >= 8 ? 'chaos' : stageNum >= 6 ? 'hype' : stageNum <= 2 ? 'ambient' : 'questions',
      targetStage: stageNum,
      messages:
        stageNum >= 7
          ? ['STAGE ' + stageNum + ' UNLOCKED', 'CHAT LOCK IN', 'IT IS HEATING UP', 'LETS GOOO']
          : ['stage ' + stageNum + ' vibes', 'alright chill chat', 'valid reset'],
      latencyMs: Date.now() - start
    };
  }

  // 1. Q&A Mode ("I'm listening to chat", "answer some questions", "ask me anything")
  if (
    /\b(answer (some|a few|the )?questions|listening to (the )?chat|ask me anything|any questions|got questions|ask chat|read(ing)? chat)\b/.test(
      t
    )
  ) {
    const shuffled = [...QA_QUESTION_POOL].sort(() => Math.random() - 0.5).slice(0, 9);
    const filtered = settingsPatch
      ? shuffled.filter((line) => passesContextFilters(line, settingsPatch as EngineSettings))
      : shuffled;
    return {
      source: 'local-rules',
      detectedIntent: 'qa_burst',
      mood: 'questions',
      messages: filtered.length > 0 ? filtered : shuffled,
      latencyMs: Date.now() - start
    };
  }

  // 2. Concrete A vs B Choice ("yellow or pink", "left path or right path")
  const choicePair = extractChoicePair(clean);
  if (choicePair) {
    return {
      source: 'local-rules',
      detectedIntent: `choice_ab (${choicePair[0]} vs ${choicePair[1]})`,
      mood: 'debate_yes',
      debateSplit: true,
      messages: buildChoiceMessages(choicePair[0], choicePair[1]),
      pollQuestion: clean.slice(0, 58) || `${choicePair[0]} or ${choicePair[1]}?`,
      pollOptions: [choicePair[0].toUpperCase(), choicePair[1].toUpperCase()],
      latencyMs: Date.now() - start
    };
  }

  // 3. Dilemma / Yes-or-No ("should I do it", "should I need to do it", "yes or no", "or not")
  if (
    /\b(should i|should we|do i need to|do i|need to do it|yes or no|or not|worth it|buy it|press it|click it|send it|try it|skip it|do you guys think)\b/.test(
      t
    )
  ) {
    return {
      source: 'local-rules',
      detectedIntent: 'split_debate',
      mood: 'debate_yes',
      debateSplit: true,
      messages: [
        'NOOOO DONT DO IT',
        'DO IT NO BALLS',
        'YESSSSS FULL SEND',
        'bro STOP dont do it 💀',
        'DO IT FOR THE CONTENT',
        'nah ur cooked if u do that',
        'chat say yes',
        'NO NO NO',
        'send it right now',
        'bro u will regret it 😭',
        '100% DO IT',
        'DONT LISTEN TO CHAT'
      ],
      pollQuestion: clean.slice(0, 58) || 'Should he do it?',
      pollOptions: ['YES DO IT', 'NOOO DONT'],
      latencyMs: Date.now() - start
    };
  }

  // 4. Rating request ("rate this", "1 to 10", "out of 10")
  if (/\b(rate|1 to 10|out of 10|how good|looks good)\b/.test(t)) {
    return {
      source: 'local-rules',
      detectedIntent: 'rating',
      mood: 'funny',
      messages: [
        '6 7',
        '10/10 peak',
        'solid 8 ngl',
        '2/10 💀',
        '9.5/10 clean',
        '0/10 cooked',
        '6.7/10',
        'W 10/10',
        'lowkey 7/10',
        '11/10 aura'
      ],
      latencyMs: Date.now() - start
    };
  }

  // 5. Audio / Mic / Camera check -> Gaslight wave!
  if (/\b(can you hear|hear me|mic|audio|sound|lagging|freeze|frozen|camera|cam)\b/.test(t)) {
    const gas = [
      'NO AUDIO',
      'MIC MUTED',
      'AUDIO??',
      'bro ur muted 💀',
      'nah audio is fine chat is lying',
      'CANT HEAR ANYTHING',
      'sounds crisp actually',
      'FIX MIC BRO',
      ...(settingsPatch?.hasCamera === false ? [] : ['CAM FROZE'])
    ];
    return {
      source: 'local-rules',
      detectedIntent: 'gaslight_audio',
      mood: 'gaslight',
      messages: gas,
      latencyMs: Date.now() - start
    };
  }

  // 6. Hype / Peak / Flex
  if (/\b(peak|did you see|lets go|let's go|worked|compiled|crazy|insane|cooking|goat|win|won|fire)\b/.test(t)) {
    const useName = (settingsPatch?.nameMentionRate ?? 0.08) > 0.12 && streamerName;
    return {
      source: 'local-rules',
      detectedIntent: 'hype',
      mood: 'hype',
      messages: [
        'CHAT IS THIS PEAK',
        'YESSSSS PEAK',
        useName ? `W ${streamerName.toUpperCase()}` : 'W STREAMER',
        'HE IS ACTUALLY COOKING',
        'CLIP THAT',
        'LETS GOOOOO',
        'ABSOLUTE CINEMA',
        'aura +1000',
        'CLEAN AS HELL'
      ],
      latencyMs: Date.now() - start
    };
  }

  // 7. Fail / Bug / Crash / Unemployed jokes
  if (/\b(error|bug|crash|broke|failed|fail|stuck|dead|unemployed|no money|tokens|slow|lag)\b/.test(t)) {
    return {
      source: 'local-rules',
      detectedIntent: 'fail_roast',
      mood: 'fail',
      messages: [
        'COOKED 💀',
        'unemployed arc going crazy 😭',
        'L',
        'bro is actually cooked',
        'NAH BRO',
        '-1000 aura',
        'skill issue tbh',
        'pc fans screaming rn',
        'CLIP THAT FAIL',
        'ICANT 😭😭'
      ],
      latencyMs: Date.now() - start
    };
  }

  // 8. Ws / Ls in chat ("say w's in chat", "ws in chat", "ls in chat")
  if (/\b(w'?s?\s+in\s+(?:the\s+)?chat|drop\s+(?:a\s+)?w|say\s+w)\b/i.test(t)) {
    const wPool = ['W', 'WWWW', 'W STREAMER', 'BIG W', 'dub', 'W CHAT', 'LETS GOOO', 'massive W', 'W aura', 'w in the chat'];
    return {
      source: 'local-rules',
      detectedIntent: 'ws_in_chat',
      mood: 'hype',
      messages: [...wPool].sort(() => Math.random() - 0.5).slice(0, 7),
      latencyMs: Date.now() - start
    };
  }
  if (/\b(l'?s?\s+in\s+(?:the\s+)?chat|drop\s+(?:a\s+)?l|say\s+l)\b/i.test(t)) {
    const lPool = ['L', 'LLLL', 'L STREAMER', 'massive L', 'bro cooked', 'L take', 'nahhh L'];
    return {
      source: 'local-rules',
      detectedIntent: 'ls_in_chat',
      mood: 'fail',
      messages: [...lPool].sort(() => Math.random() - 0.5).slice(0, 6),
      latencyMs: Date.now() - start
    };
  }

  // 8.5 Say my name / identity check
  if (/\b(say my name|what'?s my name|who am i|do you know me)\b/i.test(t)) {
    const sName = (streamerName || 'Streamer').trim();
    const sUp = sName.toUpperCase();
    const namePool = [
      `W ${sUp}`,
      `${sName.toLowerCase()} lock in`,
      `ITS ${sUp} 💀`,
      `bro thinks hes heisenberg`,
      `YO ${sUp}`,
      `${sName} is live`,
      `we know u ${sName.toLowerCase()}`,
      `${sUp} GANG`
    ];
    return {
      source: 'local-rules',
      detectedIntent: 'say_name',
      mood: 'hype',
      messages: [...namePool].sort(() => Math.random() - 0.5).slice(0, 7),
      latencyMs: Date.now() - start
    };
  }

  // 9. Direct question to chat ("chat", "guys", "what do you", "who", "why", "how")
  if (/\b(chat|guys|what|why|how|who|tell me|help)\b/.test(t) || t.endsWith('?')) {
    const pool = [
      'WAIT WHAT',
      'actually true ngl',
      'nahhh bro',
      'say less',
      'locked in rn',
      'real',
      'no shot',
      'wait explain',
      'lowkey valid',
      'frfr',
      'im listening',
      'hold on let him cook',
      'wild question tbh',
      'chat locked in'
    ];
    return {
      source: 'local-rules',
      detectedIntent: 'chat_reply',
      mood: 'funny',
      messages: [...pool].sort(() => Math.random() - 0.5).slice(0, 7),
      latencyMs: Date.now() - start
    };
  }

  const genPool = ['real', 'WAIT WHAT', 'bro is yapping 💀', 'TRUEEE', 'AYYYYOOOOO', 'facts', 'no shot', 'let him cook', 'nahhh'];
  return {
    source: 'local-rules',
    detectedIntent: 'general_react',
    mood: 'funny',
    messages: [...genPool].sort(() => Math.random() - 0.5).slice(0, 7),
    latencyMs: Date.now() - start
  };
}

function isOllamaLike(endpoint: string): boolean {
  return endpoint.includes('11434') || endpoint.toLowerCase().includes('ollama');
}

function getOllamaBaseUrl(endpoint: string): string {
  try {
    const u = new URL(endpoint);
    return `${u.protocol}//${u.host}`;
  } catch {
    return 'http://127.0.0.1:11434';
  }
}

const PLACEHOLDER_LINE_RE = /^(?:line|msg|message|comment|item|text|example)\s*#?\d*$|^streamer(?:\s+name)?$/i;
const REPEATED_WORD_SPAM_RE = /\b([a-z]{3,})\b(?:[\s,!?]+\1\b){2,}/i;

export function normalizeSpeechTranscript(raw: string): string {
  return raw
    .trim()
    .replace(/\bchads?\b/gi, 'chat')
    .replace(/\bw\s+is\s+in\s+(?:the\s+)?chat\b/gi, 'Ws in chat')
    .replace(/\bdouble\s*u'?s?\s+(?:is\s+)?in\s+(?:the\s+)?chat\b/gi, 'Ws in chat')
    .replace(/\bl\s+is\s+in\s+(?:the\s+)?chat\b/gi, 'Ls in chat')
    .replace(/\bstage\s+tree\b/gi, 'stage 3')
    .replace(/\bstage\s+won\b/gi, 'stage 1')
    .replace(/\bstage\s+for\b/gi, 'stage 4')
    .replace(/\bstage\s+ate\b/gi, 'stage 8')
    .replace(/\s+/g, ' ');
}

function wordSet(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2)
  );
}

function isTooSimilarToBatch(candidate: string, existing: Set<string>[]): boolean {
  const candSet = wordSet(candidate);
  if (candSet.size < 2) return false;
  for (const prev of existing) {
    if (prev.size < 2) continue;
    let overlap = 0;
    for (const w of candSet) {
      if (prev.has(w)) overlap++;
    }
    const jaccard = overlap / (candSet.size + prev.size - overlap);
    if (jaccard >= 0.62) return true;
  }
  return false;
}

export function sanitizeAiLines(
  lines: unknown[],
  settings: EngineSettings,
  seenKeys?: Set<string>,
  maxLines = 12,
  allowAllNameMentions = false
): string[] {
  const out: string[] = [];
  const localSeen = new Set<string>();
  const batchWordSets: Set<string>[] = [];
  const openerCounts = new Map<string, number>();
  const phraseCounts = new Map<string, number>();
  let nameMentions = 0;
  const maxNameMentions = allowAllNameMentions ? maxLines : Math.max(0, Math.round(maxLines * (settings.nameMentionRate ?? 0.08)));
  const sNameLower = (settings.streamerName || '').trim().toLowerCase();

  for (const rawItem of lines) {
    let text = String(rawItem || '')
      .replace(/^["'\-\d.)\s]+/, '')
      .replace(/^@user\b[,:\s]*/i, '')
      .replace(/["']$/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);

    if (!text || text.length < 2) continue;
    if (PLACEHOLDER_LINE_RE.test(text)) continue;
    if (REPEATED_WORD_SPAM_RE.test(text)) continue;
    if (AI_SLOP_PATTERN.test(text)) continue;
    if (settings.safeMode !== false && !isMessageSafe(text)) continue;
    if (!passesContextFilters(text, settings)) continue;

    // Respect nameMentionRate filter so chat doesn't overuse the streamer's name unnaturally
    if (sNameLower && sNameLower !== 'streamer' && text.toLowerCase().includes(sNameLower)) {
      if (nameMentions >= maxNameMentions) {
        const nameRe = new RegExp(`\\b${settings.streamerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b,?\\s*`, 'ig');
        text = text.replace(nameRe, '').replace(/\s+/g, ' ').trim();
        if (!text || text.length < 2) continue;
      } else {
        nameMentions++;
      }
    }

    const norm = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!norm || localSeen.has(norm) || seenKeys?.has(norm)) continue;

    // Anti-spam: cap identical 2-word openers, repeated 2-word buzzphrases ("locked in"), & near-duplicates
    const words = norm.split(' ');
    if (words.length >= 3) {
      const opener = `${words[0]} ${words[1]}`;
      const count = openerCounts.get(opener) || 0;
      if (count >= 1) continue;
      openerCounts.set(opener, count + 1);
    }
    let repeatedPhrase = false;
    for (let i = 0; i < words.length - 1; i++) {
      const bg = `${words[i]} ${words[i + 1]}`;
      if ((phraseCounts.get(bg) || 0) >= 2) {
        repeatedPhrase = true;
        break;
      }
    }
    if (repeatedPhrase) continue;
    for (let i = 0; i < words.length - 1; i++) {
      const bg = `${words[i]} ${words[i + 1]}`;
      phraseCounts.set(bg, (phraseCounts.get(bg) || 0) + 1);
    }
    if (isTooSimilarToBatch(text, batchWordSets)) continue;

    localSeen.add(norm);
    batchWordSets.push(wordSet(text));
    out.push(text);
    if (out.length >= maxLines) break;
  }
  return out;
}

let lastMeasuredTps = 0;

export function getLastModelTps(): number {
  return lastMeasuredTps;
}

async function callLocalChatJson(
  settings: EngineSettings,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs = 10000,
  maxTokens = 320
): Promise<Record<string, unknown> | null> {
  const reqStart = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (settings.llmApiKey) {
      headers['Authorization'] = `Bearer ${settings.llmApiKey}`;
    }

    const payload: Record<string, unknown> = {
      model: settings.llmModel,
      temperature: 0.92,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    };
    if (isOllamaLike(settings.llmEndpoint)) {
      // Keep model resident in VRAM with zero cold-load stall mid-stream
      payload.keep_alive = -1;
    }

    const res = await fetch(settings.llmEndpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify(payload)
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { completion_tokens?: number };
    };
    const content = data?.choices?.[0]?.message?.content || '';
    const elapsedSec = Math.max(0.05, (Date.now() - reqStart) / 1000);
    const estTokens = data?.usage?.completion_tokens || Math.max(1, Math.round(content.length / 4));
    lastMeasuredTps = Number((estTokens / elapsedSec).toFixed(1));
    const first = content.indexOf('{');
    const last = content.lastIndexOf('}');
    if (first === -1 || last <= first) return null;
    return JSON.parse(content.slice(first, last + 1)) as Record<string, unknown>;
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateVoiceReaction(
  transcript: string,
  settings: EngineSettings,
  context?: VoiceContext
): Promise<VoiceReactionResult> {
  const start = Date.now();
  const clean = normalizeSpeechTranscript(transcript);
  if (!clean) {
    return detectVoiceIntentLocal('', settings.streamerName, settings);
  }

  // Instant voice commands (stage switches, exact A/B choice extraction fallback metadata)
  const localCheck = detectVoiceIntentLocal(clean, settings.streamerName, settings);
  if (localCheck.targetStage !== undefined) {
    return localCheck;
  }

  const aiActive = settings.llmEnabled || settings.aiMode === 'hybrid' || settings.aiMode === 'autonomous' || settings.aiMode === 'reactive';
  if (settings.llmEnabled && aiActive && settings.llmEndpoint && settings.llmModel) {
    try {
      const choiceOptions = extractChoiceOptions(clean);
      const isQuestionOrOpinion =
        Boolean(choiceOptions) ||
        clean.includes('?') ||
        /\b(vote|pick|choose|opinion|think|should i|which|rate|who wins|prefer)\b/i.test(clean);
      const asksName = /\b(say my name|what'?s my name|who am i|do you know me)\b/i.test(clean);
      const personaNote = (settings.streamerPersona || '').trim()
        ? `About ${settings.streamerName} (know them casually like longtime regulars — vibe/slang/personal inside jokes, do NOT recite bio or spam project/GitHub names): ${settings.streamerPersona!.trim().slice(0, 500)}`
        : '';
      const gearNotes = [
        !settings.wearingHeadphones ? 'Do NOT mention headphones, headsets, or earphones.' : '',
        !settings.hasCamera ? 'Do NOT mention webcam, haircut, room, or lighting.' : '',
        settings.blockOtherStreamers ? 'NEVER mention IShowSpeed, xQc, Kai Cenat, or other streamers.' : ''
      ]
        .filter(Boolean)
        .join(' ');

      const recentLinesBlock =
        context?.recentChat && context.recentChat.length > 0
          ? `Recent chat:\n${context.recentChat.slice(-10).join('\n')}`
          : '';

      const isAmbient = context?.mode === 'ambient';
      const targetCount = isAmbient ? 3 : 7;
      const prompt = `Creator "${settings.streamerName}" (${settings.streamTopic || 'Live Stream'}, Stage ${settings.stage ?? 5}/10) JUST said: "${clean}"
${personaNote ? `${personaNote}\n` : ''}${choiceOptions ? `Options detected: ${choiceOptions.map((o) => `"${o}"`).join(', ')} — viewers MUST argue/vote for ALL options!\n` : ''}${asksName ? `IMPORTANT: "${settings.streamerName}" asked chat to say their name — chat MUST hype up "${settings.streamerName}" (like "W ${settings.streamerName}", "${settings.streamerName.toLowerCase()} lock in", "yo ${settings.streamerName.toLowerCase()}")!\n` : ''}${recentLinesBlock ? `${recentLinesBlock}\n` : ''}${isAmbient ? 'Mode: AMBIENT (drop only 3 subtle, natural viewer comments that blend into normal chat — do NOT spam or repeat).' : `Mode: FOCUS (drop ${targetCount} varied, authentic viewer reactions directly answering "${settings.streamerName}").`}
Return ONLY valid JSON with ${targetCount} varied viewer messages:
{
  "corrected": "${clean.replace(/"/g, "'")}",
  "mood": "hype|fail|funny|chaos|questions|debate_yes|debate_no|gaslight|ambient",
  "debateSplit": ${Boolean(choiceOptions)},
  "pinText": "",
  "pollOptions": ${choiceOptions ? JSON.stringify(choiceOptions.map((o) => o.toUpperCase())) : '[]'},
  "messages": []
}
Rules: 1-7 words each, lowercase/ALL CAPS mix, NO periods, NEVER write placeholders like "Streamer" or "Ws, not Ws", every message must start differently${asksName ? '' : `, max ${Math.round((settings.nameMentionRate ?? 0.08) * 100)}% name drops`}. ${isQuestionOrOpinion ? 'Set "pinText" to a short <=50 char banner for the question/vote, and "pollOptions" to 2-4 choices if asking a choice.' : ''} ${gearNotes}`;

      const parsed = await callLocalChatJson(
        settings,
        'Output ONLY valid compact JSON. Fix STT typos in "corrected", set smart "pinText" + 2-4 "pollOptions" when streamer asks opinions, and never output placeholders.',
        prompt,
        12000,
        isAmbient ? 210 : 380
      );

      if (parsed && Array.isArray(parsed.messages)) {
        const cleanedMsgs = sanitizeAiLines(parsed.messages, settings, context?.seenKeys, isAmbient ? 3 : 8, asksName);
        if (cleanedMsgs.length >= (isAmbient ? 1 : 3)) {
          const validMoods: Mood[] = [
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
          const mood = validMoods.includes(parsed.mood as Mood) ? (parsed.mood as Mood) : localCheck.mood;
          const aiPollOpts = Array.isArray(parsed.pollOptions)
            ? parsed.pollOptions
                .map((x) => String(x || '').trim().slice(0, 24))
                .filter((x) => x.length >= 1 && !/^opt\d+$/i.test(x))
                .slice(0, 4)
            : [];
          const pollOptions =
            aiPollOpts.length >= 2
              ? aiPollOpts
              : choiceOptions
                ? choiceOptions.map((o) => o.toUpperCase().slice(0, 24))
                : localCheck.pollOptions;
          const correctedTranscript =
            typeof parsed.corrected === 'string' && parsed.corrected.trim().length >= 2
              ? parsed.corrected.trim().slice(0, 140)
              : clean;
          const rawPin = typeof parsed.pinText === 'string' ? parsed.pinText.trim().slice(0, 72) : '';
          const validPin =
            rawPin && !/short clean|pinned prompt|max \d+ chars|or empty|placeholder/i.test(rawPin) ? rawPin : '';
          const pinText =
            validPin ||
            (pollOptions && pollOptions.length >= 2
              ? `VOTE: ${pollOptions.join(' vs ')}`.slice(0, 72)
              : isQuestionOrOpinion && !isAmbient
                ? correctedTranscript.slice(0, 72)
                : undefined);

          return {
            source: 'local-llm',
            detectedIntent: pollOptions ? `ai_poll (${pollOptions.join(' / ')})` : 'llm_live_react',
            mood,
            debateSplit: Boolean(parsed.debateSplit ?? pollOptions),
            messages: cleanedMsgs,
            pollQuestion: pollOptions ? correctedTranscript.slice(0, 80) : localCheck.pollQuestion,
            pollOptions,
            pinText,
            correctedTranscript,
            latencyMs: Date.now() - start
          };
        }
      }
    } catch (err) {
      console.warn('[VoiceListener] Local LLM unavailable, falling back to instant rules:', (err as Error).message);
    }
  }

  return localCheck;
}

export async function generateAutonomousBatch(
  context: {
    recentChat: string[];
    recentSpeech: string[];
    seenKeys: Set<string>;
    focus?: 'conversation' | 'qa_spotlight' | 'hype_wave';
    stageFilter?: StageFilterMode;
    topicFocus?: string;
  },
  settings: EngineSettings
): Promise<{ messages: string[]; mood: Mood } | null> {
  if (!settings.llmEnabled || !settings.llmEndpoint || !settings.llmModel) return null;

  const focusHint = context.topicFocus
    ? `SUSTAINED TOPIC FOCUS: The streamer just talked about "${context.topicFocus}". Every viewer message MUST react to, joke about, debate, or reply to other chatters specifically about "${context.topicFocus}" with fresh angles!`
    : context.focus === 'qa_spotlight' || context.stageFilter === 'questions_only'
      ? 'At least 80% of lines MUST be fresh, varied, quirky or intriguing QUESTIONS directed at the streamer (without using their name on every line).'
      : context.focus === 'hype_wave' || settings.stage >= 8
        ? 'High-energy pop-off/chaos reactions continuing the current chat hype.'
        : 'Continue the ongoing conversation organically: have chatters reply with @username to recent messages, ask 2-3 weird/curious questions, drop callbacks to what the streamer said, and never repeat phrasing.';

  const personaNote = (settings.streamerPersona || '').trim()
    ? `About ${settings.streamerName} (know them casually like longtime regulars — personal vibe, humor & background, do NOT recite facts verbatim or spam project/GitHub names): ${settings.streamerPersona!.trim().slice(0, 500)}`
    : '';
  const gearNotes = [
    !settings.wearingHeadphones ? 'Do NOT mention headphones, headsets, or earbuds.' : '',
    !settings.hasCamera ? 'Do NOT mention webcam, haircut, or camera.' : '',
    settings.blockOtherStreamers ? 'NEVER mention other famous streamers like IShowSpeed, xQc, or Kai Cenat.' : ''
  ]
    .filter(Boolean)
    .join(' ');

  const prompt = `You simulate a realistic live Twitch/YouTube chatroom (Stage ${settings.stage}/10 energy, Topic: "${settings.streamTopic || 'Live Stream'}", Streamer: "${settings.streamerName}").
${personaNote ? `${personaNote}\n` : ''}Streamer recently said: ${context.recentSpeech.length ? context.recentSpeech.slice(-3).join(' | ') : '(vibing / silent focus)'}
Recent chat:
${context.recentChat.slice(-14).join('\n') || '(stream starting)'}

Task: ${focusHint}
Rules:
- Return ONLY JSON like {"mood":"ambient","messages":["wait what is he building","how long has stream been live","nahhh thats crazy 💀","what song is playing","bro actually did it"]} with 5-7 completely different messages.
- NEVER write "@user", NEVER repeat buzzwords like "locked in" across multiple lines, and keep every message unique and PG-13.
- Keep messages 2-8 words, casual messy lowercase/caps mix, zero AI corporate tone, every message starts differently.
- Mostly avoid using "${settings.streamerName}" by name (max ${Math.round((settings.nameMentionRate ?? 0.08) * 100)}%).
- ZERO near-duplicates of the recent chat lines. ${gearNotes}`;

  try {
    const parsed = await callLocalChatJson(
      settings,
      'Output ONLY compact JSON matching {"mood": "...", "messages": [...]}.',
      prompt,
      5500,
      360
    );
    if (!parsed || !Array.isArray(parsed.messages)) return null;
    const msgs = sanitizeAiLines(parsed.messages, settings, context.seenKeys, 10);
    if (msgs.length < 2) return null;
    const validMoods: Mood[] = ['ambient', 'questions', 'hype', 'funny', 'chaos', 'fail'];
    const mood = validMoods.includes(parsed.mood as Mood) ? (parsed.mood as Mood) : 'ambient';
    return { messages: msgs, mood };
  } catch {
    return null;
  }
}

export async function pingLocalAi(settings: EngineSettings, warmModel = false): Promise<LocalAiProbeResult> {
  const start = Date.now();
  const isOllama = isOllamaLike(settings.llmEndpoint);
  const models: string[] = [];

  try {
    if (isOllama) {
      await ensureOllamaRunning(settings.llmEndpoint);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      if (isOllama) {
        const res = await fetch(`${getOllamaBaseUrl(settings.llmEndpoint)}/api/tags`, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { models?: Array<{ name: string }> };
        for (const m of data.models || []) models.push(m.name);
      } else {
        const base = settings.llmEndpoint.replace(/\/chat\/completions\/?$/i, '');
        const headers: Record<string, string> = {};
        if (settings.llmApiKey) headers['Authorization'] = `Bearer ${settings.llmApiKey}`;
        const res = await fetch(`${base}/models`, { headers, signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { data?: Array<{ id: string }> };
        for (const m of data.data || []) models.push(m.id);
      }
    } finally {
      clearTimeout(timer);
    }

    let warmed = false;
    if (warmModel && settings.llmModel) {
      const warmCtrl = new AbortController();
      const warmTimer = setTimeout(() => warmCtrl.abort(), 45000);
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (settings.llmApiKey) headers['Authorization'] = `Bearer ${settings.llmApiKey}`;
        const body: Record<string, unknown> = {
          model: settings.llmModel,
          max_tokens: 4,
          messages: [{ role: 'user', content: 'hi' }]
        };
        if (isOllama) body.keep_alive = -1;
        const wRes = await fetch(settings.llmEndpoint, {
          method: 'POST',
          headers,
          signal: warmCtrl.signal,
          body: JSON.stringify(body)
        });
        warmed = wRes.ok;
      } finally {
        clearTimeout(warmTimer);
      }
    }

    return {
      ok: true,
      provider: isOllama ? 'ollama' : 'openai-compat',
      models,
      activeModel: settings.llmModel,
      warmed,
      latencyMs: Date.now() - start
    };
  } catch (err) {
    return {
      ok: false,
      provider: isOllama ? 'ollama' : 'openai-compat',
      models,
      activeModel: settings.llmModel,
      warmed: false,
      latencyMs: Date.now() - start,
      error: (err as Error).message
    };
  }
}
