import type { BadgeType, MessageToken, OverlayState, RenderedMessage, ServerWsEvent } from '../../shared/types.js';

const MAX_NODES = 110;

const feedEl = document.getElementById('chat-feed') as HTMLDivElement;
const hudEl = document.getElementById('hud') as HTMLDivElement;
const hudViewersEl = document.getElementById('hud-viewers') as HTMLSpanElement;
const hudSubsEl = document.getElementById('hud-subs') as HTMLSpanElement;
const hudSimEl = document.getElementById('hud-sim') as HTMLDivElement;
const pollBoxEl = document.getElementById('poll-box') as HTMLDivElement;
const pollQEl = document.getElementById('poll-question') as HTMLSpanElement;
const pollOptsEl = document.getElementById('poll-options') as HTMLDivElement;
const hypeTrainEl = document.getElementById('hype-train') as HTMLDivElement;
const htLabelEl = document.getElementById('ht-label') as HTMLSpanElement;
const htPctEl = document.getElementById('ht-pct') as HTMLSpanElement;
const htFillEl = document.getElementById('ht-bar-fill') as HTMLDivElement;
const pinnedBoxEl = document.getElementById('pinned-box') as HTMLDivElement;
const pinnedByEl = document.getElementById('pinned-by') as HTMLSpanElement;
const pinnedAvatarEl = document.getElementById('pinned-avatar') as HTMLSpanElement;
const pinnedUserEl = document.getElementById('pinned-user') as HTMLSpanElement;
const pinnedTextEl = document.getElementById('pinned-text') as HTMLSpanElement;
const speedSubBoxEl = document.getElementById('speed-sub-box') as HTMLDivElement;
const speedSubNumEl = document.getElementById('speed-sub-num') as HTMLDivElement;
const heartsLayerEl = document.getElementById('hearts-layer') as HTMLDivElement;

const urlParams = new URLSearchParams(window.location.search);
const bgParam = urlParams.get('bg');
if (bgParam === 'demo') document.body.classList.add('bg-demo');
else if (bgParam === 'dark') document.body.classList.add('bg-dark');

const nodeById = new Map<string, HTMLElement>();
let lastSubCount = 0;

// 100% REAL official Twitch global badges, 7TV live animated badges, and FFZ badges (all verified HTTP 200)
const OFFICIAL_BADGE_URLS: Partial<Record<BadgeType, string>> = {
  mod: 'https://static-cdn.jtvnw.net/badges/v1/3267646d-33f0-4b17-b3df-f923a41db1d0/2',
  vip: 'https://static-cdn.jtvnw.net/badges/v1/b817aba4-fad8-49e2-b88a-7cc744dfa6ec/2',
  verified: 'https://static-cdn.jtvnw.net/badges/v1/d12a2e27-16f6-41d0-ab77-b780518f00a3/2',
  prime: 'https://static-cdn.jtvnw.net/badges/v1/bbbe0db0-a598-423e-86d0-f9fb98ca1933/2',
  turbo: 'https://static-cdn.jtvnw.net/badges/v1/bd444ec6-8f34-4bf9-91f4-af1e3428d80f/2',
  founder: 'https://static-cdn.jtvnw.net/badges/v1/511b78a9-ab37-472f-9569-457753bbe7d3/2',
  gifter_1: 'https://static-cdn.jtvnw.net/badges/v1/a5ef6c17-2e5b-4d8f-9b80-2779fd722414/2',
  gifter_25: 'https://static-cdn.jtvnw.net/badges/v1/f1d2aab6-b647-47af-965b-84909cf303aa/2',
  gifter_50: 'https://static-cdn.jtvnw.net/badges/v1/c4a29737-e8a5-4420-917a-314a447f083e/2',
  gifter_leader: 'https://static-cdn.jtvnw.net/badges/v1/21656088-7da2-4467-acd2-55220e1f45ad/2',
  bits_100: 'https://static-cdn.jtvnw.net/badges/v1/09d93036-e7ce-431c-9a9e-7044297133f2/2',
  bits_1k: 'https://static-cdn.jtvnw.net/badges/v1/0d85a29e-79ad-4c63-a285-3acd2c66f2ba/2',
  bits_5k: 'https://static-cdn.jtvnw.net/badges/v1/57cd97fc-3e9e-4c6d-9d41-60147137234e/2',
  bits_10k: 'https://static-cdn.jtvnw.net/badges/v1/68af213b-a771-4124-b6e3-9bb6d98aa732/2',
  predict_blue: 'https://static-cdn.jtvnw.net/badges/v1/e33d8b46-f63b-4e67-996d-4a7dcec0ad33/2',
  predict_pink: 'https://static-cdn.jtvnw.net/badges/v1/4b76d5f2-91cc-4400-adf2-908a1e6cfd1e/2',
  artist: 'https://static-cdn.jtvnw.net/badges/v1/4300a897-03dc-4e83-8c0e-c332fee7057f/2',
  glhf: 'https://static-cdn.jtvnw.net/badges/v1/3158e758-3cb4-43c5-94b3-7639810451c5/2',
  bot: 'https://cdn.frankerfacez.com/badge/2/2',
  ffz_supporter: 'https://cdn.frankerfacez.com/badge/3/2',
  // Real live animated 7TV badges from Twitch/Kick streamers
  stv_1: 'https://cdn.7tv.app/badge/01JJJ74CRHZBRMCM8F4Y2WBN6R/2x',
  stv_2: 'https://cdn.7tv.app/badge/01GXP5DNHR000CV9HPMT8GM9JZ/2x',
  stv_3: 'https://cdn.7tv.app/badge/01GAF994D8000E8VNG1S1RMTBC/2x',
  stv_4: 'https://cdn.7tv.app/badge/01GN112WSG000937HX60E55YM4/2x',
  stv_5: 'https://cdn.7tv.app/badge/01GAF8RWW8000E8VNG1S1RMTBA/2x',
  stv_6: 'https://cdn.7tv.app/badge/01GAFA46M0000E8VNG1S1RMTBG/2x',
  stv_7: 'https://cdn.7tv.app/badge/01JAT9B20KQK8DK8FT13XV83YC/2x',
  stv_8: 'https://cdn.7tv.app/badge/01H85EF8DR00020G66EN3RFP9G/2x'
};

// Exact official vector brand marks (only for multistream platform icons & official YouTube Live chat icons)
const OFFICIAL_VECTOR_SVG: Partial<Record<BadgeType, string>> = {
  twitch:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#9146FF" d="M4.3 2L2 5.9v14.2h5.2V23l3.1-2.9h4.6l7.1-7.1V2H4.3zm15.4 10.1l-3.4 3.4h-4.7l-2.9 2.7v-2.7H5.4V3.9h14.3v8.2z"/><path fill="#fff" d="M16.1 6.7h-1.9v5.2h1.9V6.7zm-5.2 0H9v5.2h1.9V6.7z"/></svg>',
  youtube:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#FF0033" d="M23.5 6.2a3 3 0 00-2.1-2.1C19.5 3.5 12 3.5 12 3.5s-7.5 0-9.4.6A3 3 0 00.5 6.2 31.4 31.4 0 000 12a31.4 31.4 0 00.5 5.8 3 3 0 002.1 2.1c1.9.6 9.4.6 9.4.6s7.5 0 9.4-.6a3 3 0 002.1-2.1c.4-1.9.5-3.8.5-5.8s-.1-3.9-.5-5.8z"/><path fill="#fff" d="M9.6 15.6V8.4l6.3 3.6-6.3 3.6z"/></svg>',
  kick:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="4" fill="#0B0E0F"/><path fill="#53FC18" d="M5 4h4.5v5.3L14.2 4H19v4.1l-4 3.9 4 3.9V20h-4.8l-4.7-5.3V20H5V4z"/></svg>',
  yt_mod:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#5E84F1" d="M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1.1.1-1.4z"/></svg>',
  yt_member:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#2BA640"/><path fill="#fff" d="M12 6.2l1.8 3.9 4.2.5-3.1 2.9.8 4.2L12 15.7l-3.7 2 .8-4.2L6 10.6l4.2-.5L12 6.2z"/></svg>',
  yt_verified:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#AAAAAA" d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2zm-2 15l-5-5 1.4-1.4L10 14.2l7.6-7.6L19 8l-9 9z"/></svg>'
};

const vectorUriCache = new Map<string, string>();

function createBadgeElement(b: BadgeType): HTMLElement | null {
  const realUrl = OFFICIAL_BADGE_URLS[b];
  let src = realUrl;

  if (!src) {
    const svg = OFFICIAL_VECTOR_SVG[b];
    if (!svg) return null;
    src = vectorUriCache.get(b);
    if (!src) {
      src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      vectorUriCache.set(b, src);
    }
  }

  const wrap = document.createElement('span');
  wrap.className = 'badge-real';
  const img = document.createElement('img');
  img.src = src;
  img.alt = b;
  img.decoding = 'async';
  img.onerror = () => wrap.remove();
  wrap.appendChild(img);
  return wrap;
}

function formatCount(n: number): string {
  return n.toLocaleString('en-US');
}

function hashName(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function avatarColorFor(name: string): string {
  const h = hashName(name);
  const palette = ['#E11D48', '#2563EB', '#059669', '#D97706', '#7C3AED', '#0891B2', '#DB2777', '#65A30D'];
  return palette[h % palette.length];
}

const ytAvatarCache = new Map<string, string | null>();

// Generates realistic varied YouTube profile pictures (character portraits, pixel sprites,
// neon silhouettes, gaming emblems) with ~18% authentic default letter-circle fallback.
function getYoutubeAvatarUri(name: string): string | null {
  if (ytAvatarCache.has(name)) return ytAvatarCache.get(name)!;

  const h = hashName(name);
  // ~18% of YouTube chatters keep default Google initial circles
  if (h % 11 === 0 || h % 11 === 1) {
    ytAvatarCache.set(name, null);
    return null;
  }

  const bgs: Array<[string, string]> = [
    ['#1e1b4b', '#4f46e5'],
    ['#3b0764', '#db2777'],
    ['#064e3b', '#10b981'],
    ['#451a03', '#f59e0b'],
    ['#0c4a6e', '#06b6d4'],
    ['#4c0519', '#f43f5e'],
    ['#18181b', '#52525b'],
    ['#172554', '#3b82f6'],
    ['#365314', '#84cc16'],
    ['#431407', '#ea580c']
  ];
  const skins = ['#f8d5c2', '#e8b496', '#d2996c', '#a86b4c', '#f3c6a5', '#c68652'];
  const accents = ['#f43f5e', '#38bdf8', '#a855f7', '#facc15', '#4ade80', '#fb923c', '#ffffff'];

  const [bg1, bg2] = bgs[h % bgs.length];
  const skin = skins[(h >>> 4) % skins.length];
  const acc = accents[(h >>> 8) % accents.length];
  const style = (h >>> 12) % 5;

  let inner = '';
  if (style === 0) {
    // Stylized gamer portrait with headphones & hoodie
    inner = `
      <path d="M12 64c4-14 14-20 20-20s16 6 20 20" fill="${acc}" opacity="0.92"/>
      <circle cx="32" cy="29" r="13" fill="${skin}"/>
      <path d="M18 28c0-9 6-15 14-15s14 6 14 15" fill="none" stroke="#111827" stroke-width="4.5" stroke-linecap="round"/>
      <rect x="14" y="24" width="5" height="11" rx="2.5" fill="${acc}"/>
      <rect x="45" y="24" width="5" height="11" rx="2.5" fill="${acc}"/>
      <circle cx="27" cy="29" r="1.8" fill="#111827"/>
      <circle cx="37" cy="29" r="1.8" fill="#111827"/>
      <path d="M28 35c2.2 1.8 5.8 1.8 8 0" fill="none" stroke="#111827" stroke-width="1.8" stroke-linecap="round"/>`;
  } else if (style === 1) {
    // 8-bit pixel art avatar (symmetric 5x5 face/creature)
    const cells: string[] = [];
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 3; x++) {
        if (((h >>> (y * 3 + x)) & 1) === 1 || (y === 2 && x === 1)) {
          const px = 14 + x * 7.2;
          const mx = 14 + (4 - x) * 7.2;
          const py = 14 + y * 7.2;
          cells.push(`<rect x="${px}" y="${py}" width="6.8" height="6.8" rx="1" fill="${acc}"/>`);
          if (x < 2) cells.push(`<rect x="${mx}" y="${py}" width="6.8" height="6.8" rx="1" fill="${acc}"/>`);
        }
      }
    }
    inner = cells.join('');
  } else if (style === 2) {
    // Anime/cyber silhouette with glowing visor sunglasses
    inner = `
      <circle cx="32" cy="28" r="18" fill="${acc}" opacity="0.22"/>
      <path d="M10 64c4-15 14-21 22-21s18 6 22 21" fill="#09090b"/>
      <circle cx="32" cy="28" r="12.5" fill="#111827"/>
      <path d="M19 25c2-9 9-13 15-12 6 1 11 5 11 13l-3-3-4 2-6-3-6 3-4-2z" fill="#09090b"/>
      <rect x="22" y="25" width="20" height="5.5" rx="2.5" fill="${acc}"/>
      <line x1="25" y1="27.7" x2="34" y2="27.7" stroke="#ffffff" stroke-width="1.3" stroke-linecap="round" opacity="0.85"/>`;
  } else if (style === 3) {
    // Minimal cat / mascot PFP (classic YouTube viewer avatar)
    inner = `
      <polygon points="17,27 21,13 30,22" fill="${acc}"/>
      <polygon points="47,27 43,13 34,22" fill="${acc}"/>
      <circle cx="32" cy="35" r="16" fill="${acc}"/>
      <circle cx="26" cy="33" r="2.4" fill="#09090b"/>
      <circle cx="38" cy="33" r="2.4" fill="#09090b"/>
      <circle cx="26.8" cy="32.2" r="0.8" fill="#ffffff"/>
      <circle cx="38.8" cy="32.2" r="0.8" fill="#ffffff"/>
      <path d="M29 39l3 2.5 3-2.5" fill="none" stroke="#09090b" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else {
    // Neon creator badge / vaporwave sun & mountain landscape PFP
    inner = `
      <circle cx="32" cy="26" r="11" fill="${acc}"/>
      <line x1="18" y1="27" x2="46" y2="27" stroke="${bg1}" stroke-width="1.8"/>
      <line x1="20" y1="31" x2="44" y2="31" stroke="${bg1}" stroke-width="2"/>
      <polygon points="4,58 24,33 42,58" fill="#09090b" opacity="0.88"/>
      <polygon points="24,58 42,37 60,58" fill="#18181b" opacity="0.92"/>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/>${inner}</svg>`;
  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  ytAvatarCache.set(name, uri);
  return uri;
}

function renderTokens(container: HTMLElement, tokens: MessageToken[]): void {
  for (const tok of tokens) {
    if (tok.type === 'text') {
      const parts = tok.value.split(/(:loading:)/gi);
      for (const p of parts) {
        if (!p) continue;
        if (p.toLowerCase() === ':loading:') {
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('viewBox', '0 0 24 24');
          svg.setAttribute('class', 'yt-loading-emoji');
          svg.setAttribute('aria-label', 'Loading');
          const track = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          track.setAttribute('cx', '12');
          track.setAttribute('cy', '12');
          track.setAttribute('r', '9');
          track.setAttribute('fill', 'none');
          track.setAttribute('stroke', 'rgba(255,255,255,0.25)');
          track.setAttribute('stroke-width', '3');
          const arc = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          arc.setAttribute('d', 'M12 3a9 9 0 0 1 9 9');
          arc.setAttribute('fill', 'none');
          arc.setAttribute('stroke', '#ffffff');
          arc.setAttribute('stroke-width', '3');
          arc.setAttribute('stroke-linecap', 'round');
          svg.append(track, arc);
          container.appendChild(svg);
        } else {
          const span = document.createElement('span');
          span.className = 'msg-text';
          span.textContent = p;
          container.appendChild(span);
        }
      }
    } else if (tok.type === 'mention') {
      const span = document.createElement('span');
      span.className = 'mention';
      span.textContent = tok.value;
      container.appendChild(span);
    } else if (tok.type === 'emote') {
      const wrap = document.createElement('span');
      wrap.className = 'emote-wrap';

      const img = document.createElement('img');
      img.className = 'emote-img';
      if (tok.emote.wide) img.classList.add('emote-wide');
      if (tok.emote.sticker) img.classList.add('emote-sticker');
      img.src = tok.emote.url;
      img.alt = tok.emote.code;
      img.title = tok.emote.code;
      img.decoding = 'async';
      img.onerror = () => {
        if (!img.dataset.retried && tok.emote.url.endsWith('/2x.webp')) {
          img.dataset.retried = '1';
          img.src = tok.emote.url.replace('/2x.webp', '/1x.webp');
          return;
        }
        const fallback = document.createElement('span');
        fallback.className = 'msg-text';
        fallback.textContent = tok.emote.code;
        wrap.replaceWith(fallback);
      };
      wrap.appendChild(img);

      if (tok.overlays) {
        for (const ov of tok.overlays) {
          const ovImg = document.createElement('img');
          ovImg.className = 'emote-overlay';
          ovImg.src = ov.url;
          ovImg.alt = ov.code;
          wrap.appendChild(ovImg);
        }
      }
      container.appendChild(wrap);
    }
  }
}

function createMessageElement(msg: RenderedMessage): HTMLElement {
  // Super Chat Card (Authentic YouTube tiered style)
  if (msg.kind === 'superchat' && msg.superchat) {
    const card = document.createElement('div');
    card.className = `sc-card sc-tier-${msg.superchat.tier}`;

    const header = document.createElement('div');
    header.className = 'sc-header';
    const userSpan = document.createElement('span');
    userSpan.textContent = msg.user.name;
    const amtSpan = document.createElement('span');
    const sym = msg.superchat.currency.toUpperCase() === 'INR' ? '₹' : '$';
    amtSpan.textContent = `${sym}${msg.superchat.amount}`;
    header.appendChild(userSpan);
    header.appendChild(amtSpan);

    const body = document.createElement('div');
    body.className = 'sc-body';
    const textSpan = document.createElement('span');
    textSpan.textContent = msg.rawText;
    body.appendChild(textSpan);

    if (msg.superchat.stickerUrl) {
      const img = document.createElement('img');
      img.className = 'sc-sticker';
      img.src = msg.superchat.stickerUrl;
      img.alt = 'sticker';
      body.appendChild(img);
    }

    card.appendChild(header);
    card.appendChild(body);
    return card;
  }

  // Gift Sub / Raid Banner
  if (msg.kind === 'gift_sub' || msg.kind === 'raid') {
    const card = document.createElement('div');
    card.className = `event-card ${msg.kind === 'raid' ? 'event-raid' : 'event-gift-sub'}`;
    card.textContent =
      msg.kind === 'raid' ? `RAID · ${msg.rawText}` : `${msg.user.name} ${msg.rawText}`;
    return card;
  }

  // --- IShowSpeed 1:1 Multistream 2-Column Layout (YouTube + Twitch) ---
  if (msg.platform === 'speed' && msg.kind === 'chat') {
    const row = document.createElement('div');
    row.className = 'msg-row speed-row';

    const meta = document.createElement('div');
    meta.className = 'speed-meta';

    if (msg.user.badges.length > 0) {
      const badgesWrap = document.createElement('span');
      badgesWrap.className = 'badges';
      for (const b of msg.user.badges) {
        const bEl = createBadgeElement(b);
        if (bEl) badgesWrap.appendChild(bEl);
      }
      if (badgesWrap.children.length > 0) meta.appendChild(badgesWrap);
    }

    const nameSpan = document.createElement('span');
    nameSpan.className = 'speed-username';
    const isYt = msg.user.sourcePlatform !== 'twitch';
    nameSpan.textContent = isYt ? `@${msg.user.name}` : msg.user.name;
    nameSpan.style.color = msg.user.color;
    meta.appendChild(nameSpan);

    const bodyCol = document.createElement('div');
    bodyCol.className = 'msg-body speed-body';
    if (msg.deleted) {
      const del = document.createElement('span');
      del.className = 'msg-deleted';
      del.textContent = '<message deleted>';
      bodyCol.appendChild(del);
    } else {
      renderTokens(bodyCol, msg.tokens);
    }

    row.appendChild(meta);
    row.appendChild(bodyCol);
    return row;
  }

  // Standard Chat or Instagram "joined"
  const row = document.createElement('div');
  row.className = 'msg-row';
  if (msg.kind === 'joined') row.classList.add('msg-joined');
  if (msg.user.isFirstTime && msg.kind === 'chat') row.classList.add('first-time');

  if (msg.replyTo) {
    const rep = document.createElement('div');
    rep.className = 'reply-preview';
    rep.textContent = `↪ Replying to @${msg.replyTo.user}: ${msg.replyTo.text.slice(0, 42)}`;
    row.appendChild(rep);
  }

  // Real YouTube Live circular user avatar (varied illustrated/pixel/mascot/creator PFPs + ~18% letter fallback)
  if (msg.platform === 'youtube' && msg.kind === 'chat') {
    const av = document.createElement('span');
    av.className = 'yt-avatar';
    const uri = getYoutubeAvatarUri(msg.user.name);
    if (uri) {
      const img = document.createElement('img');
      img.src = uri;
      img.alt = '';
      img.decoding = 'async';
      av.appendChild(img);
    } else {
      av.style.background = avatarColorFor(msg.user.name);
      av.textContent = msg.user.name.charAt(0).toUpperCase();
    }
    row.appendChild(av);
  }

  if (msg.user.isFirstTime && msg.kind === 'chat') {
    const pill = document.createElement('span');
    pill.className = 'first-time-pill';
    pill.textContent = '1st';
    row.appendChild(pill);
  }

  if (msg.kind !== 'joined' && msg.user.badges.length > 0) {
    const badgesWrap = document.createElement('span');
    badgesWrap.className = 'badges';
    for (const b of msg.user.badges) {
      const bEl = createBadgeElement(b);
      if (bEl) badgesWrap.appendChild(bEl);
    }
    if (badgesWrap.children.length > 0) row.appendChild(badgesWrap);
  }

  const nameSpan = document.createElement('span');
  nameSpan.className = 'username';
  nameSpan.textContent = msg.user.name;
  if (msg.platform === 'twitch') {
    if (msg.user.paint) {
      nameSpan.classList.add(msg.user.paint);
    } else {
      nameSpan.style.color = msg.user.color;
    }
  } else if (msg.platform === 'youtube') {
    if (msg.user.role === 'mod') nameSpan.classList.add('yt-name-mod');
    else if (msg.user.badges.includes('yt_member')) nameSpan.classList.add('yt-name-member');
  }
  row.appendChild(nameSpan);

  const colon = document.createElement('span');
  colon.className = 'colon';
  colon.textContent = msg.kind === 'joined' || msg.platform === 'youtube' ? ' ' : ':';
  if (msg.platform === 'twitch') colon.style.color = msg.user.color;
  row.appendChild(colon);

  const bodySpan = document.createElement('span');
  bodySpan.className = 'msg-body';
  if (msg.deleted) {
    const del = document.createElement('span');
    del.className = 'msg-deleted';
    del.textContent = '<message deleted>';
    bodySpan.appendChild(del);
  } else {
    renderTokens(bodySpan, msg.tokens);
  }
  row.appendChild(bodySpan);

  return row;
}

// Smooth GPU upward push + Speed/StreamElements slide-in animation!
let pendingShift = 0;
let shiftRaf = 0;

function smoothPushUp(addedHeight: number): void {
  pendingShift = Math.min(260, pendingShift + addedHeight);
  feedEl.style.transition = 'none';
  feedEl.style.transform = `translate3d(0, ${pendingShift}px, 0)`;

  if (shiftRaf) cancelAnimationFrame(shiftRaf);
  shiftRaf = requestAnimationFrame(() => {
    shiftRaf = requestAnimationFrame(() => {
      pendingShift = 0;
      feedEl.style.transition = 'transform 145ms cubic-bezier(0.16, 1, 0.3, 1)';
      feedEl.style.transform = 'translate3d(0, 0, 0)';
    });
  });
}

function appendMessage(msg: RenderedMessage, animate = true): void {
  const el = createMessageElement(msg);
  el.dataset.id = msg.id;
  if (!animate) el.classList.add('no-anim');

  feedEl.appendChild(el);
  nodeById.set(msg.id, el);

  if (animate) {
    const h = el.offsetHeight + 4;
    if (h > 0) smoothPushUp(h);
  }

  while (feedEl.children.length > MAX_NODES) {
    const first = feedEl.firstElementChild as HTMLElement | null;
    if (!first) break;
    if (first.dataset.id) nodeById.delete(first.dataset.id);
    first.remove();
  }
}

function markDeleted(id: string): void {
  const row = nodeById.get(id);
  if (!row) return;
  const body = row.querySelector('.msg-body');
  if (body) {
    body.textContent = '';
    const del = document.createElement('span');
    del.className = 'msg-deleted';
    del.textContent = '<message deleted>';
    body.appendChild(del);
  }
}

function spawnHeart(color: string): void {
  const h = document.createElement('div');
  h.className = 'ig-heart';
  h.textContent = '❤';
  h.style.color = color;
  h.style.right = `${4 + Math.floor(Math.random() * 24)}px`;
  heartsLayerEl.appendChild(h);
  setTimeout(() => h.remove(), 2500);
}

function renderRollingSubCount(formatted: string): void {
  const prevLen = Number(speedSubNumEl.dataset.len || 0);
  const chars = formatted.split('');
  if (prevLen !== chars.length || speedSubNumEl.dataset.rendered !== '1') {
    speedSubNumEl.textContent = '';
    speedSubNumEl.dataset.len = String(chars.length);
    speedSubNumEl.dataset.rendered = '1';
    for (const ch of chars) {
      if (/\d/.test(ch)) {
        const col = document.createElement('span');
        col.className = 'sub-digit-col';
        const strip = document.createElement('span');
        strip.className = 'sub-digit-strip';
        for (let d = 0; d <= 9; d++) {
          const s = document.createElement('span');
          s.textContent = String(d);
          strip.appendChild(s);
        }
        strip.style.transform = `translate3d(0, -${Number(ch) * 1.08}em, 0)`;
        col.appendChild(strip);
        speedSubNumEl.appendChild(col);
      } else {
        const comma = document.createElement('span');
        comma.className = 'sub-comma';
        comma.textContent = ch;
        speedSubNumEl.appendChild(comma);
      }
    }
    return;
  }

  const children = Array.from(speedSubNumEl.children) as HTMLElement[];
  chars.forEach((ch, idx) => {
    const node = children[idx];
    if (!node) return;
    if (/\d/.test(ch)) {
      const strip = node.firstElementChild as HTMLElement | null;
      if (strip) {
        strip.style.transform = `translate3d(0, -${Number(ch) * 1.08}em, 0)`;
      }
    } else {
      node.textContent = ch;
    }
  });
}

function applyState(state: OverlayState): void {
  const s = state.settings;
  document.body.classList.remove(
    'skin-speed',
    'skin-twitch',
    'skin-youtube',
    'skin-instagram',
    'names-auto',
    'names-compact',
    'names-full',
    'anim-slide-right',
    'anim-slide-left',
    'anim-slide-up'
  );
  document.body.classList.add(
    `skin-${s.skin}`,
    `names-${s.compactNames || 'auto'}`,
    `anim-${s.animation || 'slide-right'}`
  );

  document.documentElement.style.setProperty('--chat-font-size', `${s.fontSize}px`);
  document.documentElement.style.setProperty('--emote-scale', String(s.emoteScale));

  hudEl.classList.toggle('hidden', !s.showHud);
  hudViewersEl.textContent = formatCount(s.viewers);

  const showSubBox = Boolean(s.showSubBox);
  speedSubBoxEl.classList.toggle('hidden', !showSubBox);

  if (s.subscribers !== lastSubCount || speedSubNumEl.dataset.rendered !== '1') {
    const formatted = formatCount(s.subscribers);
    hudSubsEl.textContent = `${formatted} subs`;
    renderRollingSubCount(formatted);
    if (lastSubCount > 0 && s.subscribers > lastSubCount) {
      hudSubsEl.classList.remove('sub-tick');
      void hudSubsEl.offsetWidth;
      hudSubsEl.classList.add('sub-tick');
    }
    lastSubCount = s.subscribers;
  }

  hudSimEl.classList.toggle('hidden', !s.showSimulatedBadge);

  // Hype train
  if (state.hypeTrain?.active) {
    hypeTrainEl.classList.remove('hidden');
    htLabelEl.textContent = `HYPE TRAIN LVL ${state.hypeTrain.level}`;
    htPctEl.textContent = `${state.hypeTrain.percent}%`;
    htFillEl.style.width = `${state.hypeTrain.percent}%`;
  } else {
    hypeTrainEl.classList.add('hidden');
  }

  // Live Poll
  if (state.poll) {
    pollBoxEl.classList.remove('hidden');
    pollQEl.textContent = state.poll.question;
    const totalVotes = Math.max(
      1,
      state.poll.options.reduce((sum, o) => sum + o.votes, 0)
    );
    pollOptsEl.textContent = '';
    for (const opt of state.poll.options) {
      const pct = Math.round((opt.votes / totalVotes) * 100);
      const row = document.createElement('div');
      row.className = 'poll-opt';
      const fill = document.createElement('div');
      fill.className = 'poll-opt-fill';
      fill.style.width = `${pct}%`;
      const lbl = document.createElement('span');
      lbl.textContent = opt.label;
      const pctEl = document.createElement('span');
      pctEl.textContent = `${pct}%`;
      row.appendChild(fill);
      row.appendChild(lbl);
      row.appendChild(pctEl);
      pollOptsEl.appendChild(row);
    }
  } else {
    pollBoxEl.classList.add('hidden');
  }

  // Pinned message (YouTube Live style)
  if (state.pinnedMessage) {
    const cleanUser = state.pinnedMessage.user.replace(/^@/, '') || 'Streamer';
    pinnedBoxEl.classList.remove('hidden');
    pinnedByEl.textContent = `Pinned by ${cleanUser}`;
    pinnedAvatarEl.textContent = cleanUser.charAt(0).toUpperCase();
    pinnedUserEl.textContent = `@${cleanUser}`;
    pinnedTextEl.textContent = state.pinnedMessage.text;
  } else {
    pinnedBoxEl.classList.add('hidden');
  }
}

function connect(): void {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${window.location.host}/ws`);

  ws.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data) as ServerWsEvent;
      if (data.type === 'init') {
        applyState(data.state);
        feedEl.textContent = '';
        nodeById.clear();
        for (const m of data.history) appendMessage(m, false);
      } else if (data.type === 'state') {
        applyState(data.state);
      } else if (data.type === 'message') {
        appendMessage(data.message, true);
      } else if (data.type === 'delete_message') {
        markDeleted(data.id);
      } else if (data.type === 'clear') {
        feedEl.textContent = '';
        nodeById.clear();
      } else if (data.type === 'heart') {
        spawnHeart(data.color);
      }
    } catch {
      // ignore malformed frame
    }
  };

  ws.onclose = () => {
    setTimeout(connect, 1500);
  };
}

connect();
