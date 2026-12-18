import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export interface SttStatus {
  ready: boolean;
  loading: boolean;
  model: string;
  error: string | null;
}

const WORKER_PY = `
import json, sys, os

def main():
    backend = None
    chosen = None
    moonshine_transcriber = None
    whisper_model = None
    errors = []

    # 1. Prefer Moonshine Voice (~200MB ONNX, sub-110ms CPU latency, built for live voice agents)
    try:
        import moonshine_voice as mv
        from moonshine_voice.transcriber import Transcriber
        model_path, model_arch = mv.get_model_for_language("en")
        moonshine_transcriber = Transcriber(model_path=model_path, model_arch=model_arch)
        backend = "moonshine"
        chosen = f"moonshine-{mv.model_arch_to_string(model_arch)}"
    except Exception as e:
        errors.append(f"moonshine: {e}")

    # 2. Fallback to cached faster-whisper (base.en / small.en)
    if backend is None:
        try:
            from faster_whisper import WhisperModel
            for candidate in ("base.en", "small.en"):
                try:
                    whisper_model = WhisperModel(candidate, device="cpu", compute_type="int8", local_files_only=True)
                    backend = "whisper"
                    chosen = f"whisper-{candidate}"
                    break
                except Exception as e:
                    errors.append(f"{candidate}: {e}")
        except Exception as e:
            errors.append(f"faster-whisper: {e}")

    if backend is None:
        print(json.dumps({"ready": False, "error": "; ".join(errors)}), flush=True)
        return

    print(json.dumps({"ready": True, "model": chosen}), flush=True)

    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        req_id = None
        try:
            req = json.loads(raw)
            req_id = req.get("id")
            wav_path = req.get("wav", "")
            if not wav_path or not os.path.exists(wav_path):
                print(json.dumps({"id": req_id, "text": "", "error": "missing wav"}), flush=True)
                continue

            if backend == "moonshine":
                audio_data, sample_rate = mv.load_wav_file(wav_path)
                transcript = moonshine_transcriber.transcribe_without_streaming(audio_data, sample_rate)
                text = " ".join(line.text.strip() for line in transcript.lines if getattr(line, "text", "").strip()).strip()
            else:
                segments, _ = whisper_model.transcribe(
                    wav_path,
                    beam_size=1,
                    language="en",
                    vad_filter=True,
                    vad_parameters={"min_silence_duration_ms": 300},
                    condition_on_previous_text=False,
                )
                text = " ".join(seg.text.strip() for seg in segments).strip()

            print(json.dumps({"id": req_id, "text": text}), flush=True)
        except Exception as e:
            print(json.dumps({"id": req_id, "text": "", "error": str(e)}), flush=True)

if __name__ == "__main__":
    main()
`.trimStart();

interface PendingJob {
  resolve: (res: { text: string; latencyMs: number; model: string }) => void;
  reject: (err: Error) => void;
  startedAt: number;
}

class LocalSttBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private status: SttStatus = {
    ready: false,
    loading: false,
    model: 'base.en',
    error: null,
  };
  private readyPromise: Promise<SttStatus> | null = null;
  private stdoutBuf = '';
  private nextId = 1;
  private pending = new Map<number, PendingJob>();
  private scriptPath = path.join(os.tmpdir(), 'chatisthispeak-stt-worker.py');

  getStatus(): SttStatus {
    return { ...this.status };
  }

  async ensureStarted(): Promise<SttStatus> {
    if (this.status.ready && this.proc) return this.getStatus();
    if (this.readyPromise) return this.readyPromise;

    this.status.loading = true;
    this.status.error = null;

    this.readyPromise = new Promise<SttStatus>((resolve) => {
      try {
        fs.writeFileSync(this.scriptPath, WORKER_PY, 'utf8');
      } catch (err) {
        this.status = {
          ready: false,
          loading: false,
          model: 'base.en',
          error: (err as Error).message,
        };
        this.readyPromise = null;
        resolve(this.getStatus());
        return;
      }

      const child = spawn('python', ['-u', this.scriptPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      this.proc = child;
      this.stdoutBuf = '';

      let settledReady = false;
      const finishReady = (st: SttStatus) => {
        if (settledReady) return;
        settledReady = true;
        this.readyPromise = null;
        resolve(st);
      };

      const startupTimer = setTimeout(() => {
        if (!settledReady) {
          this.status = {
            ready: false,
            loading: false,
            model: 'base.en',
            error: 'Local Whisper startup timed out',
          };
          finishReady(this.getStatus());
        }
      }, 25000);

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        this.stdoutBuf += chunk;
        let idx: number;
        while ((idx = this.stdoutBuf.indexOf('\n')) !== -1) {
          const line = this.stdoutBuf.slice(0, idx).trim();
          this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line) as {
              ready?: boolean;
              model?: string;
              error?: string;
              id?: number;
              text?: string;
            };
            if (typeof msg.ready === 'boolean') {
              clearTimeout(startupTimer);
              this.status = {
                ready: msg.ready,
                loading: false,
                model: msg.model || 'base.en',
                error: msg.error || null,
              };
              finishReady(this.getStatus());
              continue;
            }
            if (typeof msg.id === 'number') {
              const job = this.pending.get(msg.id);
              if (job) {
                this.pending.delete(msg.id);
                if (msg.error) {
                  job.reject(new Error(msg.error));
                } else {
                  job.resolve({
                    text: (msg.text || '').trim(),
                    latencyMs: Date.now() - job.startedAt,
                    model: this.status.model,
                  });
                }
              }
            }
          } catch {
            // ignore non-JSON stdout lines
          }
        }
      });

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (errChunk: string) => {
        const trimmed = errChunk.trim();
        if (trimmed && !this.status.ready) {
          this.status.error = trimmed.slice(-240);
        }
      });

      child.on('error', (err) => {
        clearTimeout(startupTimer);
        this.proc = null;
        this.status = {
          ready: false,
          loading: false,
          model: 'base.en',
          error: `Python unavailable: ${err.message}`,
        };
        this.rejectAll(new Error(this.status.error || 'STT worker error'));
        finishReady(this.getStatus());
      });

      child.on('exit', (code) => {
        clearTimeout(startupTimer);
        this.proc = null;
        if (!settledReady) {
          this.status = {
            ready: false,
            loading: false,
            model: 'base.en',
            error: this.status.error || `STT worker exited (${code ?? 'unknown'})`,
          };
          finishReady(this.getStatus());
        } else {
          this.status.ready = false;
          this.status.loading = false;
        }
        this.rejectAll(new Error('STT worker stopped'));
      });
    });

    return this.readyPromise;
  }

  async transcribeWav(wavBuffer: Buffer): Promise<{ text: string; latencyMs: number; model: string }> {
    const st = await this.ensureStarted();
    if (!st.ready || !this.proc) {
      throw new Error(st.error || 'Local Whisper STT not ready');
    }

    const id = this.nextId++;
    const tmpWav = path.join(os.tmpdir(), `citp-mic-${process.pid}-${id}.wav`);
    fs.writeFileSync(tmpWav, wavBuffer);

    return new Promise<{ text: string; latencyMs: number; model: string }>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        fs.promises.unlink(tmpWav).catch(() => {});
        reject(new Error('Local transcription timed out'));
      }, 15000);

      this.pending.set(id, {
        startedAt: Date.now(),
        resolve: (res) => {
          clearTimeout(timer);
          fs.promises.unlink(tmpWav).catch(() => {});
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          fs.promises.unlink(tmpWav).catch(() => {});
          reject(err);
        },
      });

      try {
        this.proc!.stdin.write(JSON.stringify({ id, wav: tmpWav }) + '\n');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        fs.promises.unlink(tmpWav).catch(() => {});
        reject(err as Error);
      }
    });
  }

  stop() {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {
        // ignore
      }
      this.proc = null;
    }
    this.status.ready = false;
    this.status.loading = false;
    this.rejectAll(new Error('STT worker stopped'));
  }

  private rejectAll(err: Error) {
    for (const [id, job] of this.pending) {
      this.pending.delete(id);
      job.reject(err);
    }
  }
}

export const localStt = new LocalSttBridge();
