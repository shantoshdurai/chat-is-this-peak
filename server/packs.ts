import fs from 'fs';
import path from 'path';
import type { ChatPack, Mood, PackMessageItem, PackMessageObj, PackSuperChat } from '../shared/types.js';
import { getDataRoot, getSeaAssetBuffer } from './paths.js';

const PACKS_DIR = path.join(getDataRoot(), 'packs');

const VALID_MOODS: Mood[] = [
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

const UNSAFE_PATTERNS = [
  /\b(kys|kill yourself)\b/i,
  /\b(porn|hentai|nsfw|onlyfans|nudes|sex|fuck|bitch|slut|whore)\b/i,
  /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/, // phone numbers
  /https?:\/\/\S+/i // raw links
];

export function normalizeDedupeKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isMessageSafe(text: string): boolean {
  return !UNSAFE_PATTERNS.some((re) => re.test(text));
}

export function repairJsonText(raw: string): string {
  let cleaned = raw.trim();
  // Strip markdown code fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  // Extract first { ... last }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  // Fix smart quotes
  cleaned = cleaned.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
  // Remove trailing commas before ] or }
  cleaned = cleaned.replace(/,\s*([}\]])/g, '$1');
  return cleaned;
}

export interface ImportReport {
  packId: string;
  packName: string;
  imported: number;
  rejected: number;
  dupes: number;
  warnings: string[];
}

export class PackManager {
  private packs: Map<string, ChatPack> = new Map();

  constructor() {
    fs.mkdirSync(PACKS_DIR, { recursive: true });
    this.seedEmbeddedStarterPacks();
    this.loadAll();
  }

  private seedEmbeddedStarterPacks(): void {
    const existing = fs.existsSync(PACKS_DIR) ? fs.readdirSync(PACKS_DIR).filter((f) => f.endsWith('.json')) : [];
    if (existing.length > 0) return;

    for (const file of ['gaming-chaos.json', 'viral-stream-2026.json']) {
      const buf = getSeaAssetBuffer(`packs/${file}`);
      if (buf) {
        fs.writeFileSync(path.join(PACKS_DIR, file), buf);
      }
    }
  }

  loadAll(): void {
    this.packs.clear();
    if (!fs.existsSync(PACKS_DIR)) return;
    const files = fs.readdirSync(PACKS_DIR).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(PACKS_DIR, file), 'utf8')) as ChatPack;
        if (raw?.pack?.id && raw?.moods) {
          if (raw.enabled === undefined) raw.enabled = true;
          this.packs.set(raw.pack.id, raw);
        }
      } catch (err) {
        console.error(`[PackManager] Failed loading ${file}:`, err);
      }
    }
  }

  list(): ChatPack[] {
    return Array.from(this.packs.values());
  }

  listEnabled(): ChatPack[] {
    return Array.from(this.packs.values()).filter((p) => p.enabled !== false);
  }

  togglePack(id: string, enabled: boolean): ChatPack | null {
    const pack = this.packs.get(id);
    if (!pack) return null;
    pack.enabled = enabled;
    this.savePack(pack);
    return pack;
  }

  deletePack(id: string): boolean {
    if (!this.packs.has(id)) return false;
    this.packs.delete(id);
    const filePath = path.join(PACKS_DIR, `${id}.json`);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return true;
  }

  private savePack(pack: ChatPack): void {
    const safeId = pack.pack.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    pack.pack.id = safeId;
    fs.mkdirSync(PACKS_DIR, { recursive: true });
    fs.writeFileSync(path.join(PACKS_DIR, `${safeId}.json`), JSON.stringify(pack, null, 2), 'utf8');
  }

  importRawJson(rawText: string, safeMode = true): ImportReport {
    const repaired = repairJsonText(rawText);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(repaired);
    } catch (err) {
      throw new Error(`Could not parse JSON even after auto-repair: ${(err as Error).message}`);
    }

    const rawPackMeta = (parsed.pack as Record<string, unknown>) || {};
    const packName = String(rawPackMeta.name || `Imported Pack ${new Date().toISOString().slice(0, 10)}`);
    const packId = String(
      rawPackMeta.id ||
        packName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') +
          '-' +
          Date.now().toString(36)
    );

    const rawMoods = (parsed.moods as Record<string, unknown>) || {};
    const moods: Partial<Record<Mood, PackMessageItem[]>> = {};
    let imported = 0;
    let rejected = 0;
    let dupes = 0;
    const warnings: string[] = [];

    for (const mood of VALID_MOODS) {
      const list = rawMoods[mood];
      if (!Array.isArray(list)) continue;
      const seen = new Map<string, PackMessageObj>();

      for (const item of list) {
        let obj: PackMessageObj | null = null;
        if (typeof item === 'string') {
          obj = { text: item.trim() };
        } else if (item && typeof item === 'object' && typeof (item as PackMessageObj).text === 'string') {
          const cast = item as PackMessageObj;
          obj = {
            text: cast.text.trim(),
            weight: typeof cast.weight === 'number' && cast.weight > 0 ? cast.weight : 1,
            platforms: Array.isArray(cast.platforms) ? cast.platforms : undefined,
            order: cast.order === 1 || cast.order === 2 || cast.order === 3 ? cast.order : undefined,
            echo:
              Array.isArray(cast.echo) && cast.echo.length === 2
                ? [Math.max(0, Number(cast.echo[0]) || 0), Math.max(0, Number(cast.echo[1]) || 0)]
                : undefined
          };
        }

        if (!obj || !obj.text || obj.text.length > 200) {
          rejected++;
          continue;
        }
        if (safeMode && !isMessageSafe(obj.text)) {
          rejected++;
          continue;
        }

        const key = normalizeDedupeKey(obj.text);
        if (!key) {
          rejected++;
          continue;
        }
        const prev = seen.get(key);
        if (prev) {
          dupes++;
          prev.weight = Math.max(prev.weight ?? 1, obj.weight ?? 1);
          continue;
        }
        seen.set(key, obj);
        imported++;
      }

      moods[mood] = Array.from(seen.values());
    }

    const superchats: PackSuperChat[] = [];
    if (Array.isArray(parsed.superchats)) {
      for (const sc of parsed.superchats) {
        if (sc && typeof sc === 'object' && typeof (sc as PackSuperChat).text === 'string') {
          const cast = sc as PackSuperChat;
          const text = cast.text.trim().slice(0, 200);
          if (text && (!safeMode || isMessageSafe(text))) {
            superchats.push({
              text,
              amount: Number(cast.amount) || 100,
              currency: String(cast.currency || 'INR'),
              sticker: cast.sticker ? String(cast.sticker) : undefined
            });
            imported++;
          } else {
            rejected++;
          }
        }
      }
    }

    const usernames = Array.isArray(parsed.usernames)
      ? parsed.usernames.filter((u) => typeof u === 'string' || (u && typeof (u as { name?: string }).name === 'string'))
      : [];

    for (const coreMood of ['ambient', 'hype', 'fail', 'funny', 'chaos'] as Mood[]) {
      const len = moods[coreMood]?.length || 0;
      if (len > 0 && len < 15) {
        warnings.push(`Mood "${coreMood}" only has ${len} unique lines (merge more packs for 30+ min zero-repeat).`);
      }
    }

    const pack: ChatPack = {
      schema_version: '1.0',
      pack: {
        id: packId,
        name: packName,
        author: String(rawPackMeta.author || 'user'),
        generated_with: String(rawPackMeta.generated_with || 'byo-ai'),
        created: String(rawPackMeta.created || new Date().toISOString().slice(0, 10)),
        trend_window: String(rawPackMeta.trend_window || '2026'),
        lang: String(rawPackMeta.lang || 'en'),
        niche: String(rawPackMeta.niche || 'variety'),
        license: String(rawPackMeta.license || 'CC0-1.0')
      },
      enabled: true,
      usernames,
      moods,
      superchats
    };

    this.packs.set(pack.pack.id, pack);
    this.savePack(pack);

    return {
      packId: pack.pack.id,
      packName: pack.pack.name,
      imported,
      rejected,
      dupes,
      warnings
    };
  }

  getMergedMoodPool(mood: Mood, safeMode = true): Array<PackMessageObj & { packId: string }> {
    const seen = new Map<string, PackMessageObj & { packId: string }>();
    for (const pack of this.listEnabled()) {
      const items = pack.moods[mood] || [];
      for (const item of items) {
        const obj: PackMessageObj = typeof item === 'string' ? { text: item } : item;
        if (!obj.text || (safeMode && !isMessageSafe(obj.text))) continue;
        const key = normalizeDedupeKey(obj.text);
        if (!key) continue;
        const prev = seen.get(key);
        if (prev) {
          prev.weight = Math.max(prev.weight ?? 1, obj.weight ?? 1);
        } else {
          seen.set(key, { ...obj, packId: pack.pack.id });
        }
      }
    }
    return Array.from(seen.values());
  }

  getMergedSuperchats(safeMode = true): PackSuperChat[] {
    const res: PackSuperChat[] = [];
    for (const pack of this.listEnabled()) {
      for (const sc of pack.superchats || []) {
        if (!safeMode || isMessageSafe(sc.text)) res.push(sc);
      }
    }
    return res;
  }

  getMergedBeefs(): Array<{ a: string; b: string }> {
    const res: Array<{ a: string; b: string }> = [];
    for (const pack of this.listEnabled()) {
      for (const b of pack.beefs || []) {
        if (b?.a && b?.b) res.push(b);
      }
    }
    return res;
  }

  getMergedUsernames(): Array<{ name: string; role?: string }> {
    const seen = new Set<string>();
    const res: Array<{ name: string; role?: string }> = [];
    for (const pack of this.listEnabled()) {
      for (const u of pack.usernames || []) {
        const entry = typeof u === 'string' ? { name: u } : u;
        if (!entry?.name || seen.has(entry.name.toLowerCase())) continue;
        seen.add(entry.name.toLowerCase());
        res.push(entry);
      }
    }
    return res;
  }
}

export function buildByoAiPrompt(opts: {
  streamerName: string;
  niche: string;
  topic: string;
  platform: string;
  language: string;
}): string {
  return `You are generating a "Chat Pack" for "Chat, Is This Peak?" — hyper-realistic live-stream chat messages as JSON.
Streamer: ${opts.streamerName || 'Streamer'}
Niche: ${opts.niche || 'gaming + variety + chaos'}
Topic / Context: ${opts.topic || 'live stream'}
Platform focus: ${opts.platform || 'twitch'}
Language mix: ${opts.language || 'English'}
Optional Creator Bio / Inside Jokes: [Paste anything about you, your setup, or your games here so chat roasts & hypes you accurately]

Rules:
- Output ONLY valid JSON (no commentary, no markdown fences).
- Match this exact schema:
  {
    "schema_version": "1.0",
    "pack": { "id": "unique-id", "name": "Pack Name", "author": "you", "generated_with": "model-name", "created": "${new Date().toISOString().slice(0, 10)}", "trend_window": "2026-H2", "lang": "${opts.language || 'en'}", "niche": "${opts.niche || 'variety'}", "license": "CC0-1.0" },
    "usernames": ["name1", { "name": "mod_name", "role": "mod" }],
    "moods": {
      "stream_start": [],
      "ambient": [],
      "hype": [],
      "fail": [],
      "funny": [],
      "chaos": [],
      "questions": [],
      "debate_yes": [],
      "debate_no": [],
      "gaslight": []
    },
    "superchats": [{ "text": "...", "amount": 200, "currency": "INR" }]
  }
- Message items can be plain strings OR objects: { "text": "...", "weight": 1, "order": 1, "echo": [2, 8] }.
- Counts: stream_start 12 (4 each for order 1/2/3), ambient 50, hype 35, fail 35, funny 30, chaos 30, questions 25, debate_yes 15, debate_no 15, gaslight 12, superchats 15, usernames 40.
- Style: mostly lowercase, casual typos, 1-10 words, ~18% ALL CAPS, ~15% single-word spam. Use CURRENT memes and slang (6 7, doomsday, chat is this real, cooked, aura, side quest, canon event, mogging, etc.). Add "echo": [3, 10] to spammable lines.
- Sound like real messy chatters, NEVER like a polite AI ("Great stream keep it up!" is BANNED).
- Platform-safe: no slurs, hate speech, sexual content, doxxing, or links.
- No near-duplicates.`;
}
