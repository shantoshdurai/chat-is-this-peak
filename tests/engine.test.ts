import { describe, it, expect } from 'vitest';
import { normalizeDedupeKey, repairJsonText, isMessageSafe, PackManager } from '../server/packs.js';
import { inferEmoteMoods, EmoteManager } from '../server/emotes.js';
import { detectVoiceIntentLocal, extractChoiceOptions, extractChoicePair, extractStageCommand, normalizeSpeechTranscript, passesContextFilters, sanitizeAiLines } from '../server/listener.js';
import { ChatEngine } from '../server/engine.js';
import { generateColabDatasetJsonl, generateColabNotebookJson } from '../server/colab-export.js';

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

  it('extracts A vs B choices like yellow or pink and left path or right path', () => {
    expect(extractChoicePair('Should I pick yellow or pink right here?')).toEqual(['yellow', 'pink']);
    expect(extractChoicePair('Wait left path or right path?')).toEqual(['left path', 'right path']);
    const res = detectVoiceIntentLocal('Guys yellow or pink color?', 'Streamer');
    expect(res.debateSplit).toBe(true);
    expect(res.pollOptions).toEqual(['YELLOW', 'PINK']);
    expect(res.messages.some((m) => /yellow/i.test(m))).toBe(true);
    expect(res.messages.some((m) => /pink/i.test(m))).toBe(true);
  });

  it('detects stage commands 0-10 and Q&A listening prompts', () => {
    expect(extractStageCommand('stage zero')).toBe(0);
    expect(extractStageCommand('Stage 8 right now')).toBe(8);
    const stageRes = detectVoiceIntentLocal('Set stage 9', 'Streamer');
    expect(stageRes.targetStage).toBe(9);

    const qaRes = detectVoiceIntentLocal('I am listening to chat, going to answer a few questions', 'Streamer');
    expect(qaRes.detectedIntent).toBe('qa_burst');
    expect(qaRes.mood).toBe('questions');
    expect(qaRes.messages.length).toBeGreaterThanOrEqual(6);
  });

  it('filters fake headphone questions and unwanted other-streamer mentions', () => {
    const strictSettings = {
      wearingHeadphones: false,
      hasCamera: true,
      blockOtherStreamers: true,
      blockedTerms: '',
      streamTopic: 'Coding stream'
    };
    expect(passesContextFilters('what headphones are u using', strictSettings)).toBe(false);
    expect(passesContextFilters('ask about iso speed rn', strictSettings)).toBe(false);
    expect(passesContextFilters('what game next?', strictSettings)).toBe(true);
    expect(passesContextFilters('what headphones are u using', { ...strictSettings, wearingHeadphones: true })).toBe(true);
  });
});

describe('Colab Export & Stage Scaling', () => {
  it('generates valid Colab notebook JSON and non-empty JSONL dataset', () => {
    const packs = new PackManager();
    const jsonl = generateColabDatasetJsonl(packs, 'Streamer');
    const lines = jsonl.trim().split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(6);
    const first = JSON.parse(lines[0]);
    expect(Array.isArray(first.messages)).toBe(true);

    const nb = JSON.parse(generateColabNotebookJson());
    expect(nb.nbformat).toBe(4);
    expect(nb.cells.length).toBeGreaterThanOrEqual(5);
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

  it('blocks line1 placeholders, Chad-Chad-Chad spam, and normalizes chad->chat', () => {
    expect(normalizeSpeechTranscript('Gg, Chad, how many speak Tamil?')).toBe('Gg, chat, how many speak Tamil?');
    expect(normalizeSpeechTranscript('Come on chat w is in chat')).toBe('Come on chat Ws in chat');
    expect(extractChoiceOptions('should I play valo, minecraft, or cs2?')).toEqual(['valo', 'minecraft', 'cs2']);
    expect(extractChoiceOptions('vote for alex or do you guys vote for max?')).toEqual([
      'alex',
      'max'
    ]);
    const engine = new ChatEngine(new PackManager(), new EmoteManager(), { running: false });
    const cleaned = sanitizeAiLines(
      [
        'line1',
        'line2',
        'Chad, Chad, Chad, are you a fake?',
        'Are you a robot?',
        'Are you a real person?',
        'wait that actually works',
        'nah bro cooked'
      ],
      engine.getSettings()
    );
    expect(cleaned).not.toContain('line1');
    expect(cleaned).not.toContain('line2');
    expect(cleaned.some((m) => m.includes('Chad, Chad, Chad'))).toBe(false);
    expect(cleaned.filter((m) => m.startsWith('Are you'))).toHaveLength(1);
    expect(cleaned).toContain('wait that actually works');
    const nameRes = detectVoiceIntentLocal('say my name', 'Alex', engine.getSettings());
    expect(nameRes.detectedIntent).toBe('say_name');
    expect(nameRes.messages.some((m) => m.toLowerCase().includes('alex'))).toBe(true);
    engine.destroy();
  });
});
