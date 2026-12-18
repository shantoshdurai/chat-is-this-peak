import { describe, it, expect } from 'vitest';
import { normalizeDedupeKey, repairJsonText, isMessageSafe, PackManager } from '../server/packs.js';
import { inferEmoteMoods, EmoteManager } from '../server/emotes.js';
import { detectVoiceIntentLocal } from '../server/listener.js';
import { ChatEngine } from '../server/engine.js';

describe('Pack Importer & Safety', () => {
  it('strips markdown fences and repairs trailing commas', () => {
    const raw = '```json\n{"pack": {"name": "Test",}, "moods": {"hype": ["W",],},}\n```';
    const repaired = repairJsonText(raw);
    const parsed = JSON.parse(repaired);
    expect(parsed.pack.name).toBe('Test');
    expect(parsed.moods.hype).toEqual(['W']);
  });

  it('normalizes duplicate keys by collapsing repeated letters and punctuation', () => {
    expect(normalizeDedupeKey('LETS GOOOOOOO!!!')).toBe(normalizeDedupeKey('lets goo'));
    expect(normalizeDedupeKey('6 7!!')).toBe('6 7');
  });

  it('blocks unsafe links and phone numbers in safe mode', () => {
    expect(isMessageSafe('check out https://evil.test')).toBe(false);
    expect(isMessageSafe('call 555-123-4567 now')).toBe(false);
    expect(isMessageSafe('bro is actually cooking 💀')).toBe(true);
  });
});

describe('Emote Auto-Mood Tagging', () => {
  it('maps iconic Twitch/7TV emote names to the right moods', () => {
    expect(inferEmoteMoods('KEKW')).toContain('funny');
    expect(inferEmoteMoods('ICANT')).toContain('funny');
    expect(inferEmoteMoods('GIGACHAD')).toContain('hype');
    expect(inferEmoteMoods('DIESOFCRINGE')).toContain('fail');
    expect(inferEmoteMoods('SCHIZO')).toContain('chaos');
  });

  it('does not replace lowercase English words like "what" with uppercase 7TV emotes', () => {
    const emotes = new EmoteManager();
    emotes.addEmote({
      id: 'test_what',
      code: 'WHAT',
      url: 'https://cdn.7tv.app/emote/test/2x.webp',
      animated: true,
      wide: false,
      zeroWidth: false,
      moods: ['chaos'],
      source: '7tv',
      enabled: true
    });
    expect(emotes.getByCode('what')).toBeUndefined();
    expect(emotes.getByCode('WHAT')?.code).toBe('WHAT');
    emotes.deleteEmote('test_what');
  });
});

describe('Voice Listener Intent Detection', () => {
  it('detects yes/no dilemmas and spawns a split debate + poll', () => {
    const res = detectVoiceIntentLocal('Chat, should I need to do it or not?', 'Streamer');
    expect(res.detectedIntent).toBe('split_debate');
    expect(res.debateSplit).toBe(true);
    expect(res.pollOptions).toEqual(['YES DO IT', 'NOOO DONT']);
    expect(res.messages.length).toBeGreaterThanOrEqual(8);
  });

  it('detects audio checks and triggers gaslight wave', () => {
    const res = detectVoiceIntentLocal('Wait guys can you hear my mic?', 'Streamer');
    expect(res.mood).toBe('gaslight');
    expect(res.messages.some((m) => /muted|audio/i.test(m))).toBe(true);
  });
});

describe('NPC Chat Engine', () => {
  it('exhausts shuffle-bag without repeating messages', () => {
    const packs = new PackManager();
    const emotes = new EmoteManager();
    const engine = new ChatEngine(packs, emotes, { running: false, seed: 42 });

    const seen = new Set<string>();
    const poolSize = packs.getMergedMoodPool('hype').length;
    expect(poolSize).toBeGreaterThan(15);

    for (let i = 0; i < 15; i++) {
      const item = engine.drawFromBag('hype');
      expect(item).not.toBeNull();
      const key = normalizeDedupeKey(item!.text);
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
    engine.destroy();
  });

  it('scales message delay inversely with viewer count and speed', () => {
    const packs = new PackManager();
    const emotes = new EmoteManager();
    const slowEngine = new ChatEngine(packs, emotes, { running: false, viewers: 50, speed: 1, seed: 99 });
    const fastEngine = new ChatEngine(packs, emotes, { running: false, viewers: 50000, speed: 2, seed: 99 });

    let slowAvg = 0;
    let fastAvg = 0;
    for (let i = 0; i < 30; i++) {
      slowAvg += slowEngine.computeDelayMs();
      fastAvg += fastEngine.computeDelayMs();
    }
    expect(fastAvg / 30).toBeLessThan(slowAvg / 30);
    slowEngine.destroy();
    fastEngine.destroy();
  });
});
