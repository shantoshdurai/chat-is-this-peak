import fs from 'fs';
import path from 'path';
import type { EmoteEntry, Mood } from '../shared/types.js';
import { getDataRoot } from './paths.js';

const DATA_DIR = path.join(getDataRoot(), 'emotes');
const CATALOG_FILE = path.join(DATA_DIR, 'catalog.json');
const CUSTOM_DIR = path.join(DATA_DIR, 'custom');

const SEVEN_TV_GQL = 'https://7tv.io/v3/gql';

interface SevenTvFile {
  name: string;
  width: number;
  height: number;
  format: string;
}

interface SevenTvEmoteItem {
  id: string;
  name: string;
  flags: number;
  animated: boolean;
  host?: {
    url: string;
    files?: SevenTvFile[];
  };
}

export function inferEmoteMoods(code: string): Mood[] {
  const lower = code.toLowerCase();
  const moods = new Set<Mood>();

  if (/(kek|lul|lmao|icant|xdd|laugh|pepelaugh|omegalul|hecrazy|elno|sob|cry|dead|funny|hilarious|speedlaugh)/.test(lower)) {
    moods.add('funny');
  }
  if (/(pog|gigachad|chad|letsgo|ez|jam|dance|hype|fire|goat|w_|king|clap|cinema|absolute|based|nodders|hyper|banger|cook)/.test(lower)) {
    moods.add('hype');
    moods.add('debate_yes');
  }
  if (/(sad|aware|caught|cringe|copium|despair|pain|fail|clown|troll|nooo|nopers|rip|cooked|l_|mad|rage|cry|fumble|dead|donowall)/.test(lower)) {
    moods.add('fail');
    moods.add('debate_no');
  }
  if (/(huh|what|wait|schizo|monka|stare|modcheck|meltdown|ayo|sus|wtf|scared|panic|crazy|speed|skull|classic|clueless|o7|pause)/.test(lower)) {
    moods.add('chaos');
    moods.add('gaslight');
  }
  if (/(hi|hey|wave|hello|comfy|cozy|cat|dog|vib|chill|tea|coffee|gm|love|heart|hug|smile|peepo|kiss|shy|ok|nod)/.test(lower)) {
    moods.add('ambient');
    moods.add('stream_start');
  }

  if (moods.size === 0) {
    // Distribute untagged emotes across ambient + chaos + funny so they show up naturally
    moods.add('ambient');
    moods.add('chaos');
  }

  return Array.from(moods);
}

function mapSevenTvItem(item: SevenTvEmoteItem): EmoteEntry | null {
  if (!item?.id || !item?.name || !item?.host?.url) return null;
  const files = item.host.files || [];
  const preferred =
    files.find((f) => f.name === '2x.webp') ||
    files.find((f) => f.name === '2x.gif') ||
    files.find((f) => f.name === '2x.png') ||
    files.find((f) => f.name === '1x.webp') ||
    files[0];

  const fileName = preferred?.name || '2x.webp';
  const baseUrl = item.host.url.startsWith('//') ? `https:${item.host.url}` : item.host.url;
  const width = preferred?.width || 64;
  const height = preferred?.height || 64;
  const wide = width / Math.max(1, height) >= 1.45;
  const zeroWidth = (item.flags & 256) !== 0;

  return {
    id: `7tv_${item.id}`,
    code: item.name,
    url: `${baseUrl}/${fileName}`,
    animated: Boolean(item.animated),
    wide,
    zeroWidth,
    moods: inferEmoteMoods(item.name),
    source: '7tv',
    enabled: true,
    width,
    height
  };
}

export class EmoteManager {
  private emotes: Map<string, EmoteEntry> = new Map();

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(CUSTOM_DIR, { recursive: true });
    this.load();
  }

  load(): void {
    if (fs.existsSync(CATALOG_FILE)) {
      try {
        const raw = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
        if (Array.isArray(raw)) {
          this.emotes.clear();
          for (const item of raw) {
            if (item?.id && item?.code && item?.url) {
              this.emotes.set(item.id, item);
            }
          }
        }
      } catch (err) {
        console.error('[EmoteManager] Failed to load catalog:', err);
      }
    }
  }

  save(): void {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CATALOG_FILE, JSON.stringify(Array.from(this.emotes.values()), null, 2), 'utf8');
  }

  list(): EmoteEntry[] {
    return Array.from(this.emotes.values());
  }

  listEnabled(): EmoteEntry[] {
    return Array.from(this.emotes.values()).filter((e) => e.enabled);
  }

  count(): number {
    return this.emotes.size;
  }

  getByCode(code: string): EmoteEntry | undefined {
    // Match 7TV / Twitch emotes case-sensitively so normal English words like "what" or "yo" aren't accidentally replaced
    for (const e of this.emotes.values()) {
      if (e.enabled && e.code === code) return e;
    }
    return undefined;
  }

  getForMood(mood: Mood): EmoteEntry[] {
    const enabled = this.listEnabled().filter((e) => !e.zeroWidth);
    const matching = enabled.filter((e) => e.moods.includes(mood));
    return matching.length > 0 ? matching : enabled;
  }

  getZeroWidthOverlays(): EmoteEntry[] {
    return this.listEnabled().filter((e) => e.zeroWidth);
  }

  async fetchSevenTvPage(query: string, page: number, limit: number, animatedOnly = true): Promise<EmoteEntry[]> {
    const filterPart = animatedOnly ? ', filter: { animated: true }' : '';
    const gql = {
      query: `query($q: String!, $limit: Int!, $page: Int!) {
        emotes(query: $q, limit: $limit, page: $page${filterPart}, sort: { value: "popularity", order: DESCENDING }) {
          items {
            id
            name
            flags
            animated
            host {
              url
              files { name width height format }
            }
          }
        }
      }`,
      variables: { q: query, limit, page }
    };

    const res = await fetch(SEVEN_TV_GQL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(gql)
    });
    if (!res.ok) {
      throw new Error(`7TV API returned ${res.status}`);
    }
    const json = (await res.json()) as {
      data?: { emotes?: { items?: SevenTvEmoteItem[] } };
    };
    const items = json?.data?.emotes?.items || [];
    return items.map(mapSevenTvItem).filter((x): x is EmoteEntry => x !== null);
  }

  async search7TV(query: string, limit = 30, animatedOnly = false): Promise<EmoteEntry[]> {
    return this.fetchSevenTvPage(query, 1, Math.min(100, Math.max(1, limit)), animatedOnly);
  }

  async importPreset(
    preset: 'starter' | 'xqc_speed' | 'top500' | 'top1000'
  ): Promise<{ added: number; total: number }> {
    const before = this.emotes.size;
    const fetched: EmoteEntry[] = [];

    if (preset === 'starter' || preset === 'xqc_speed') {
      // Pull iconic Twitch / xQc / IShowSpeed / ohnePixel emotes + top 120 animated
      const iconicQueries = [
        'KEKW',
        'ICANT',
        'OMEGALUL',
        'HUH',
        'CAUGHT',
        'Aware',
        'xdd',
        'PogU',
        'Sadge',
        'SCHIZO',
        'pepeMeltdown',
        'Stare',
        'Clueless',
        'Speed',
        'Cinema',
        'LETSGO',
        'monkaW',
        'AYO'
      ];
      const topPages = await Promise.all([
        this.fetchSevenTvPage('', 1, 100, true),
        this.fetchSevenTvPage('', 2, 100, true)
      ]);
      for (const page of topPages) fetched.push(...page);

      // Search iconic queries in small parallel batches
      for (let i = 0; i < iconicQueries.length; i += 6) {
        const batch = iconicQueries.slice(i, i + 6);
        const results = await Promise.all(
          batch.map((q) => this.fetchSevenTvPage(q, 1, 4, false).catch(() => []))
        );
        for (const r of results) fetched.push(...r);
      }
    } else if (preset === 'top500' || preset === 'top1000') {
      const pages = preset === 'top1000' ? 10 : 5;
      for (let p = 1; p <= pages; p += 2) {
        const batch = [this.fetchSevenTvPage('', p, 100, true)];
        if (p + 1 <= pages) batch.push(this.fetchSevenTvPage('', p + 1, 100, true));
        const results = await Promise.all(batch);
        for (const r of results) fetched.push(...r);
      }
    }

    for (const em of fetched) {
      if (!this.emotes.has(em.id)) {
        this.emotes.set(em.id, em);
      }
    }
    this.save();
    return { added: this.emotes.size - before, total: this.emotes.size };
  }

  addEmote(entry: EmoteEntry): EmoteEntry {
    this.emotes.set(entry.id, entry);
    this.save();
    return entry;
  }

  addCustomUpload(opts: {
    code: string;
    dataUrl: string;
    moods: Mood[];
    wide: boolean;
    sticker: boolean;
    zeroWidth?: boolean;
  }): EmoteEntry {
    const match = opts.dataUrl.match(/^data:image\/(png|jpeg|jpg|gif|webp);base64,(.+)$/i);
    if (!match) {
      throw new Error('Unsupported image format. Upload PNG, JPG, GIF, or WebP.');
    }
    const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length > 6 * 1024 * 1024) {
      throw new Error('File too large (max 6 MB).');
    }

    const safeCode = opts.code.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || `sticker_${Date.now()}`;
    const id = `custom_${safeCode}_${Date.now().toString(36)}`;
    const fileName = `${id}.${ext}`;
    fs.mkdirSync(CUSTOM_DIR, { recursive: true });
    fs.writeFileSync(path.join(CUSTOM_DIR, fileName), buf);

    const entry: EmoteEntry = {
      id,
      code: safeCode,
      url: `/custom-emotes/${fileName}`,
      animated: ext === 'gif' || ext === 'webp',
      wide: Boolean(opts.wide),
      zeroWidth: Boolean(opts.zeroWidth),
      sticker: Boolean(opts.sticker),
      moods: opts.moods.length > 0 ? opts.moods : ['funny', 'hype', 'chaos'],
      source: 'custom',
      enabled: true
    };
    this.emotes.set(entry.id, entry);
    this.save();
    return entry;
  }

  updateEmote(
    id: string,
    patch: Partial<Pick<EmoteEntry, 'code' | 'moods' | 'wide' | 'zeroWidth' | 'sticker' | 'enabled'>>
  ): EmoteEntry | null {
    const existing = this.emotes.get(id);
    if (!existing) return null;
    const updated: EmoteEntry = { ...existing, ...patch };
    this.emotes.set(id, updated);
    this.save();
    return updated;
  }

  deleteEmote(id: string): boolean {
    const existing = this.emotes.get(id);
    if (!existing) return false;
    if (existing.source === 'custom' && existing.url.startsWith('/custom-emotes/')) {
      const filePath = path.join(CUSTOM_DIR, path.basename(existing.url));
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // ignore
        }
      }
    }
    this.emotes.delete(id);
    this.save();
    return true;
  }

  getCustomFilePath(fileName: string): string | null {
    const safe = path.basename(fileName);
    const full = path.join(CUSTOM_DIR, safe);
    return fs.existsSync(full) ? full : null;
  }
}
