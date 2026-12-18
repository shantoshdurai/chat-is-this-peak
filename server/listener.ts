import type { EngineSettings, Mood } from '../shared/types.js';

export interface VoiceReactionResult {
  source: 'local-rules' | 'local-llm';
  detectedIntent: string;
  mood: Mood;
  debateSplit?: boolean;
  messages: string[];
  pollQuestion?: string;
  pollOptions?: [string, string];
  latencyMs: number;
}

export function detectVoiceIntentLocal(transcript: string, streamerName = 'Streamer'): VoiceReactionResult {
  const start = Date.now();
  const t = transcript.trim().toLowerCase();

  // 1. Dilemma / Yes-or-No ("should I do it", "should I need to do it", "yes or no", "or not")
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
      pollQuestion: transcript.trim().slice(0, 58) || 'Should he do it?',
      pollOptions: ['YES DO IT', 'NOOO DONT'],
      latencyMs: Date.now() - start
    };
  }

  // 2. Rating request ("rate this", "1 to 10", "out of 10")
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

  // 3. Audio / Mic / Camera check -> Gaslight wave!
  if (/\b(can you hear|hear me|mic|audio|sound|lagging|freeze|frozen|camera|cam)\b/.test(t)) {
    return {
      source: 'local-rules',
      detectedIntent: 'gaslight_audio',
      mood: 'gaslight',
      messages: [
        'NO AUDIO',
        'MIC MUTED',
        'AUDIO??',
        'bro ur muted 💀',
        'nah audio is fine chat is lying',
        'CANT HEAR ANYTHING',
        'sounds crisp actually',
        'FIX MIC BRO',
        'CAM FROZE'
      ],
      latencyMs: Date.now() - start
    };
  }

  // 4. Hype / Peak / Flex ("is this peak", "did you see", "worked", "let's go", "insane", "cooked")
  if (/\b(peak|did you see|lets go|let's go|worked|compiled|crazy|insane|cooking|goat|win|won|fire)\b/.test(t)) {
    return {
      source: 'local-rules',
      detectedIntent: 'hype',
      mood: 'hype',
      messages: [
        'CHAT IS THIS PEAK',
        'YESSSSS PEAK',
        'W ' + streamerName.toUpperCase(),
        'HE IS ACTUALLY COOKING',
        'CLIP THAT',
        'LETS GOOOOO',
        'ABSOLUTE CINEMA',
        'aura +1000',
        'W STREAMER'
      ],
      latencyMs: Date.now() - start
    };
  }

  // 5. Fail / Bug / Crash / Unemployed / Broke jokes
  if (/\b(error|bug|crash|broke|failed|fail|stuck|dead|unemployed|no money|broke|tokens|slow|lag)\b/.test(t)) {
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

  // 6. Direct question to chat ("chat", "guys", "what do you", "who", "why", "how")
  if (/\b(chat|guys|what|why|how|who|tell me|help)\b/.test(t) || t.endsWith('?')) {
    return {
      source: 'local-rules',
      detectedIntent: 'chat_reply',
      mood: 'chaos',
      messages: [
        'chat is this real',
        'bro asking chat like we know 💀',
        'YES',
        'NAH',
        'trust the process bro',
        'WAIT WHAT',
        'read chat bro',
        'frfr',
        '6 7'
      ],
      latencyMs: Date.now() - start
    };
  }

  // Default ambient reaction
  return {
    source: 'local-rules',
    detectedIntent: 'general_react',
    mood: 'funny',
    messages: [
      'real',
      'WAIT WHAT',
      'bro is yapping 💀',
      'TRUEEE',
      'AYYYYOOOOO',
      'facts',
      'chat is this real',
      'no shot'
    ],
    latencyMs: Date.now() - start
  };
}

export async function generateVoiceReaction(
  transcript: string,
  settings: EngineSettings
): Promise<VoiceReactionResult> {
  const start = Date.now();
  const clean = transcript.trim();
  if (!clean) {
    return detectVoiceIntentLocal('', settings.streamerName);
  }

  // If local LLM (Ollama / LM Studio / Colab OpenAI-compatible server) is enabled, try it with a strict 6s timeout
  if (settings.llmEnabled && settings.llmEndpoint && settings.llmModel) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);

      const prompt = `You simulate a fast, chaotic Twitch/YouTube live stream chat watching streamer "${settings.streamerName}".
The streamer JUST said out loud on stream: "${clean}"

Return ONLY valid JSON:
{
  "mood": "hype|fail|funny|chaos|debate_yes|debate_no|gaslight|ambient",
  "debateSplit": false,
  "messages": ["8 to 12 ultra-short messy real chat reactions directly reacting to what he just said"]
}

Rules:
- If the streamer asked a yes/no or "should I" question, set "debateSplit": true and include BOTH "YES DO IT" and "NOOO DONT" arguing opinions!
- Lowercase, typos, slang (W, L, cooked, aura, frfr, 6 7, bro, 💀, 😭), max 8 words per line.
- ZERO polite AI talk. Sound like 10 different chaotic viewers replying at once.`;

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (settings.llmApiKey) {
        headers['Authorization'] = `Bearer ${settings.llmApiKey}`;
      }

      const res = await fetch(settings.llmEndpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: settings.llmModel,
          temperature: 0.9,
          max_tokens: 320,
          messages: [
            { role: 'system', content: 'Output only compact JSON. No markdown.' },
            { role: 'user', content: prompt }
          ]
        })
      });
      clearTimeout(timeout);

      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data?.choices?.[0]?.message?.content || '';
        const first = content.indexOf('{');
        const last = content.lastIndexOf('}');
        if (first !== -1 && last > first) {
          const parsed = JSON.parse(content.slice(first, last + 1)) as {
            mood?: Mood;
            debateSplit?: boolean;
            messages?: string[];
          };
          if (Array.isArray(parsed.messages) && parsed.messages.length >= 3) {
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
            const mood = validMoods.includes(parsed.mood as Mood) ? (parsed.mood as Mood) : 'chaos';
            return {
              source: 'local-llm',
              detectedIntent: 'llm_live_react',
              mood,
              debateSplit: Boolean(parsed.debateSplit),
              messages: parsed.messages
                .map((m) => String(m).trim().slice(0, 120))
                .filter(Boolean)
                .slice(0, 14),
              latencyMs: Date.now() - start
            };
          }
        }
      }
    } catch (err) {
      console.warn('[VoiceListener] Local LLM unavailable, falling back to instant rules:', (err as Error).message);
    }
  }

  return detectVoiceIntentLocal(clean, settings.streamerName);
}
