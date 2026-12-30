/**
 * Chunked/streaming TTS playback queue for lower time-to-first-audio.
 *
 * Splits long replies into sentence-sized chunks so chunk #1 starts speaking
 * immediately while chunk #2 is synthesized/buffered in sequence.
 * Enforces:
 *   - Strict sequential playback (zero overlapping speech)
 *   - Immediate cancellation when STOP or a new utterance interrupts
 *   - Graceful per-chunk fallback when a cloud TTS provider fails
 */

export interface ChunkSpeakResult {
  chunk: string;
  provider: "elevenlabs" | "device" | "aborted" | "error";
  fellBack: boolean;
}

export interface ChunkedTtsRunner {
  speakChunk: (text: string, signal: AbortSignal) => Promise<{
    provider: "elevenlabs" | "device" | "aborted";
    fellBack: boolean;
  }>;
  onStop?: () => void;
}

/** Split text into natural sentence chunks bounded by `maxChars`. */
export function splitSpeechChunks(text: string, maxChars = 180): string[] {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const rawParts = clean.split(/(?<=[.!?।])\s+/);
  const chunks: string[] = [];
  let current = "";
  for (const part of rawParts) {
    const p = part.trim();
    if (!p) continue;
    if (!current) {
      if (p.length <= maxChars) {
        current = p;
      } else {
        // Hard-wrap an unusually long run-on sentence on word boundaries
        let rest = p;
        while (rest.length > maxChars) {
          let cut = rest.lastIndexOf(" ", maxChars);
          if (cut <= 0) cut = maxChars;
          chunks.push(rest.slice(0, cut).trim());
          rest = rest.slice(cut).trim();
        }
        current = rest;
      }
      continue;
    }
    if (current.length + 1 + p.length <= maxChars) {
      current = `${current} ${p}`;
    } else {
      chunks.push(current);
      current = p.length <= maxChars ? p : p;
      if (current.length > maxChars) {
        let rest = current;
        current = "";
        while (rest.length > maxChars) {
          let cut = rest.lastIndexOf(" ", maxChars);
          if (cut <= 0) cut = maxChars;
          chunks.push(rest.slice(0, cut).trim());
          rest = rest.slice(cut).trim();
        }
        current = rest;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Sequential cancellable TTS queue guaranteeing zero overlapping speech. */
export class ChunkedTtsQueue {
  private activeAbort: AbortController | null = null;
  private generation = 0;

  get speaking(): boolean {
    return this.activeAbort !== null;
  }

  /** Immediately cancel active chunk playback and clear pending chunks. */
  stop(onStop?: () => void): void {
    this.generation += 1;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    onStop?.();
  }

  /** Speak `text` sentence-by-sentence. Cancels any prior in-flight reply first. */
  async speak(text: string, runner: ChunkedTtsRunner, maxChars = 180): Promise<ChunkSpeakResult[]> {
    this.stop(runner.onStop);
    const chunks = splitSpeechChunks(text, maxChars);
    if (chunks.length === 0) return [];

    const myGen = this.generation;
    const ac = new AbortController();
    this.activeAbort = ac;
    const results: ChunkSpeakResult[] = [];

    try {
      for (const chunk of chunks) {
        if (ac.signal.aborted || myGen !== this.generation) {
          results.push({ chunk, provider: "aborted", fellBack: false });
          break;
        }
        try {
          const outcome = await runner.speakChunk(chunk, ac.signal);
          results.push({ chunk, provider: outcome.provider, fellBack: outcome.fellBack });
          if (outcome.provider === "aborted" || ac.signal.aborted || myGen !== this.generation) {
            break;
          }
        } catch {
          results.push({ chunk, provider: "error", fellBack: false });
        }
      }
      return results;
    } finally {
      if (this.activeAbort === ac) this.activeAbort = null;
    }
  }
}
