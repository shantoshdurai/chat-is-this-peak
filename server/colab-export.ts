import type { Mood } from '../shared/types.js';
import type { PackManager } from './packs.js';

interface TrainingPair {
  transcript: string;
  topic: string;
  stage: number;
  mood: Mood;
  debateSplit: boolean;
  pollOptions?: [string, string];
  messages: string[];
}

function sample<T>(arr: T[], count: number, seedOffset: number): T[] {
  if (arr.length === 0) return [];
  const copy = [...arr];
  let s = (seedOffset + 1337) >>> 0;
  for (let i = copy.length - 1; i > 0; i--) {
    s = (Math.imul(s ^ (s >>> 15), 0x85ebca6b) + 0x9e3779b9) >>> 0;
    const j = s % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.min(count, copy.length));
}

export function generateColabDatasetJsonl(packs: PackManager, streamerName = 'Streamer'): string {
  const lines: string[] = [];
  const sys = 'Output ONLY valid compact JSON matching {"mood": "...", "debateSplit": false, "messages": [...]}. Never write markdown or polite AI text.';

  const pushPair = (p: TrainingPair) => {
    const userPrompt = `Simulate fast Twitch/YouTube chat watching "${streamerName}" (Topic: ${p.topic}, Stage ${p.stage}/10).\nStreamer JUST said: "${p.transcript}"\nReturn 8-10 realistic short unique chat lines as compact JSON.`;
    const outObj: Record<string, unknown> = {
      mood: p.mood,
      debateSplit: p.debateSplit,
      ...(p.pollOptions ? { pollOptions: p.pollOptions } : {}),
      messages: p.messages.map((m) => m.replace(/\{streamer\}/gi, streamerName))
    };
    lines.push(
      JSON.stringify({
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: userPrompt },
          { role: 'assistant', content: JSON.stringify(outObj) }
        ]
      })
    );
  };

  // Curated behavioral pairs for real-time dilemmas, color/path choices, Q&A & audio checks
  const scenarioTemplates: TrainingPair[] = [
    {
      transcript: 'Should I pick yellow or pink right here?',
      topic: 'Variety Gaming',
      stage: 6,
      mood: 'debate_yes',
      debateSplit: true,
      pollOptions: ['YELLOW', 'PINK'],
      messages: ['PINK CLEARS', 'yellow lowkey fire', 'DO NOT GO PINK 💀', 'YELLOW YELLOW', 'pink 100%', 'both cooked tbh', 'trust yellow', 'pink looks clean']
    },
    {
      transcript: 'Wait guys left path or right path which way?',
      topic: 'Adventure Game',
      stage: 7,
      mood: 'debate_yes',
      debateSplit: true,
      pollOptions: ['LEFT PATH', 'RIGHT PATH'],
      messages: ['LEFT PATH', 'GO RIGHT TRUST', 'left is a trap 💀', 'DEFINITELY RIGHT', 'ALWAYS GO LEFT', 'RIGHT RIGHT RIGHT', 'he gonna die either way 😭', 'trust chat go left']
    },
    {
      transcript: 'Okay chat I am listening, let me answer a few questions',
      topic: 'Just Chatting',
      stage: 4,
      mood: 'questions',
      debateSplit: false,
      messages: [
        'what game are u grinding this weekend',
        'night owl or morning person?',
        'worst bug u ever shipped by accident?',
        'whats been ur go-to snack lately',
        'if u could visit anywhere tomorrow where u going',
        'be honest how much sleep did u get',
        'whats a random movie u think is 10/10',
        'pineapple on pizza yes or cooked?'
      ]
    },
    {
      transcript: 'Wait can you guys hear me or is audio scuffed?',
      topic: 'Live Stream',
      stage: 5,
      mood: 'gaslight',
      debateSplit: false,
      messages: ['NO AUDIO', 'MIC MUTED 💀', 'sounds crisp actually chat lying', 'AUDIO??', 'bro is talking to himself', 'FIX MIC', 'nah i hear him fine', 'MUTED AGAIN 😭']
    },
    {
      transcript: 'Bro it actually worked on the first try let us go!',
      topic: 'Coding / Dev',
      stage: 8,
      mood: 'hype',
      debateSplit: false,
      messages: ['NO WAY IT COMPILED', 'LETS GOOOOOO', 'ACTUAL W', 'CLIP THAT', 'HE IS LOCKED IN', 'GENERATIONAL RUN', 'aura +1000', 'PURE CINEMA']
    },
    {
      transcript: 'Oh no it crashed right at the end...',
      topic: 'Coding / Gaming',
      stage: 7,
      mood: 'fail',
      debateSplit: false,
      messages: ['COOKED 💀', '-1000 aura', 'ICANT 😭', 'generational fumble', 'pack it up stream over', 'L', 'my grandma saw that coming', 'pain']
    }
  ];
  scenarioTemplates.forEach(pushPair);

  // Pull real diverse slice batches from currently enabled user packs so fine-tune matches their style
  const triggerPrompts: Record<Mood, string[]> = {
    stream_start: ['Yo are we live right now?', 'Testing stream start, anyone here yet?'],
    ambient: ['Just vibing right now chat how is everybody doing', 'Back on the grind today what did I miss'],
    hype: ['OH MY GOD DID YOU JUST SEE THAT', 'NO WAY WE ACTUALLY HIT THAT', 'CHAT IS THIS PEAK??'],
    fail: ['Bro how did I fumble that so bad 💀', 'Wait why did everything just break'],
    funny: ['Bro what did I just witness 😭', 'Chat stop laughing I misclicked'],
    chaos: ['CHAT CALM DOWN WHAT IS HAPPENING', 'Wait why is everyone spamming right now'],
    questions: ['Any weird questions for me while I take a breather?', 'Ask me anything real quick chat'],
    debate_yes: ['Should I risk it all and send it right now or nah?', 'Do I actually do it or play safe?'],
    debate_no: ['Wait should I skip this level or keep going?', 'Worth buying or total scam chat?'],
    gaslight: ['Yo why is chat saying stream froze?', 'Is my mic picking up fine?']
  };

  let seed = 10;
  for (const mood of Object.keys(triggerPrompts) as Mood[]) {
    const pool = packs.getMergedMoodPool(mood, true).map((m) => m.text);
    if (pool.length < 8) continue;
    const prompts = triggerPrompts[mood];
    for (let i = 0; i < 6; i++) {
      const msgs = sample(pool, 9, seed++);
      if (msgs.length >= 6) {
        pushPair({
          transcript: prompts[i % prompts.length],
          topic: 'Live Stream Variety',
          stage: mood === 'hype' || mood === 'chaos' ? 8 : mood === 'questions' ? 4 : 5,
          mood,
          debateSplit: mood === 'debate_yes' || mood === 'debate_no',
          messages: msgs
        });
      }
    }
  }

  return lines.join('\n') + '\n';
}

export function generateColabNotebookJson(
  baseModel = 'unsloth/Qwen2.5-1.5B-Instruct-bnb-4bit'
): string {
  const safeModel = baseModel.replace(/[^a-zA-Z0-9_./-]/g, '') || 'unsloth/Qwen2.5-1.5B-Instruct-bnb-4bit';
  const nb = {
    nbformat: 4,
    nbformat_minor: 0,
    metadata: {
      colab: { provenance: [], gpuType: 'T4' },
      kernelspec: { name: 'python3', display_name: 'Python 3' },
      accelerator: 'GPU'
    },
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '# Chat, Is This Peak? — Local Stream Chat QLoRA Trainer (4GB VRAM Ready)\n',
          'Fine-tunes a super fast **1.5B / 1.7B** model on free Google Colab T4 so it outputs instant zero-slop JSON chat waves on an RTX 2050 (80-110 tok/s, ~1.2 GB VRAM).\n\n',
          '**Steps:**\n',
          '1. Set Runtime → Change runtime type → **T4 GPU**.\n',
          '2. Upload your exported `peakchat_dataset.jsonl` when prompted.\n',
          '3. Run all cells → downloads your `Q4_K_M` `.gguf` + Ollama `Modelfile`.'
        ]
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          '!pip install -q "unsloth[colab-new]" trl datasets accelerate bitsandbytes\n'
        ]
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          'from google.colab import files\n',
          'uploaded = files.upload()  # Select peakchat_dataset.jsonl downloaded from Chat, Is This Peak?\n',
          'dataset_path = list(uploaded.keys())[0]\n',
          'print("Loaded dataset:", dataset_path)'
        ]
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          'from unsloth import FastLanguageModel\n',
          'from datasets import load_dataset\n',
          'from trl import SFTTrainer\n',
          'from transformers import TrainingArguments\n',
          'import torch\n\n',
          `model_name = "${safeModel}"  # Fits easily in 4GB RTX 2050 VRAM after Q4_K_M export\n`,
          'model, tokenizer = FastLanguageModel.from_pretrained(\n',
          '    model_name=model_name,\n',
          '    max_seq_length=768,\n',
          '    dtype=None,\n',
          '    load_in_4bit=True,\n',
          ')\n',
          'model = FastLanguageModel.get_peft_model(\n',
          '    model, r=16, lora_alpha=16, lora_dropout=0, bias="none",\n',
          '    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],\n',
          '    use_gradient_checkpointing="unsloth",\n',
          ')\n\n',
          'raw_ds = load_dataset("json", data_files=dataset_path, split="train")\n',
          'def fmt(row):\n',
          '    text = tokenizer.apply_chat_template(row["messages"], tokenize=False, add_generation_prompt=False)\n',
          '    return {"text": text}\n',
          'ds = raw_ds.map(fmt)\n',
          'print("Training examples:", len(ds))'
        ]
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          'trainer = SFTTrainer(\n',
          '    model=model,\n',
          '    tokenizer=tokenizer,\n',
          '    train_dataset=ds,\n',
          '    dataset_text_field="text",\n',
          '    max_seq_length=768,\n',
          '    args=TrainingArguments(\n',
          '        per_device_train_batch_size=2,\n',
          '        gradient_accumulation_steps=4,\n',
          '        warmup_steps=10,\n',
          '        max_steps=150,\n',
          '        learning_rate=2e-4,\n',
          '        fp16=not torch.cuda.is_bf16_supported(),\n',
          '        bf16=torch.cuda.is_bf16_supported(),\n',
          '        logging_steps=10,\n',
          '        output_dir="peakchat_out",\n',
          '        optim="adamw_8bit",\n',
          '    ),\n',
          ')\n',
          'trainer.train()'
        ]
      },
      {
        cell_type: 'code',
        execution_count: null,
        metadata: {},
        outputs: [],
        source: [
          '# Export Q4_K_M GGUF directly for RTX 2050 + Ollama\n',
          'model.save_pretrained_gguf("peakchat_gguf", tokenizer, quantization_method="q4_k_m")\n\n',
          'modelfile = """FROM ./unsloth.Q4_K_M.gguf\n',
          'PARAMETER temperature 0.9\n',
          'PARAMETER num_ctx 2048\n',
          'SYSTEM Output ONLY compact JSON stream chat waves.\n',
          '"""\n',
          'with open("peakchat_gguf/Modelfile", "w") as f:\n',
          '    f.write(modelfile)\n',
          'print("Done! Put unsloth.Q4_K_M.gguf + Modelfile in a folder and run: ollama create peakchat -f Modelfile")'
        ]
      }
    ]
  };
  return JSON.stringify(nb, null, 2);
}
