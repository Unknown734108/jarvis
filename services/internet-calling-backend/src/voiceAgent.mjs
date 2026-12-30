/**
 * ASTRA Phase 5 — Modular Real-Time Two-Way AI Voice Agent Session.
 *
 * Designed for LiveKit/WebRTC audio tracks with interchangeable STT, LLM, and TTS:
 *   - Supports English, Hindi & Hinglish (including Devanagari । sentence boundaries)
 *   - Sequential non-overlapping chunk dispatch (maxInFlight === 1)
 *   - Immediate barge-in interruption + stale-speech cancellation via generation guard
 *   - Authorized personal context fenced as untrusted data (prompt-injection safe)
 *   - Clean termination on END/STOP or network disconnect
 */

export function splitVoiceChunks(text, maxChars = 160) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const parts = clean.split(/(?<=[.!?।])\s+/);
  const out = [];
  let cur = "";
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    if (!cur) cur = t;
    else if (cur.length + 1 + t.length <= maxChars) cur = `${cur} ${t}`;
    else {
      out.push(cur);
      cur = t;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function fenceContextBlock(label, content) {
  const safe = String(content ?? "").replace(/<\/?untrusted[^>]*>/gi, "");
  return `<untrusted_${label}>\n${safe}\n</untrusted_${label}>`;
}

export class VoiceAgentSession {
  constructor({
    callId,
    language = "en",
    sttProvider,
    llmProvider,
    ttsProvider,
    onAudioChunk,
    onClearAudio,
    authorizedContext = [],
  }) {
    this.callId = callId;
    this.language = language;
    this.sttProvider = sttProvider;
    this.llmProvider = llmProvider;
    this.ttsProvider = ttsProvider;
    this.onAudioChunk = onAudioChunk;
    this.onClearAudio = onClearAudio;
    this.authorizedContext = authorizedContext;
    this.turns = [];
    this.ended = false;
    this.speaking = false;
    this.generation = 0;
    this.activeAbort = null;
  }

  interrupt(reason = "barge_in") {
    this.generation += 1;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.speaking = false;
    this.onClearAudio?.({ callId: this.callId, reason });
    return { interrupted: true, reason };
  }

  end(reason = "call_ended") {
    this.ended = true;
    return this.interrupt(reason);
  }

  buildPrompt(userText) {
    const ctx = this.authorizedContext.map((c) => fenceContextBlock(c.label || "context", c.text)).join("\n");
    return {
      language: this.language,
      systemContext: ctx,
      history: this.turns.slice(-8),
      userText: String(userText ?? "").trim(),
    };
  }

  async speakSequential(replyText, maxChars = 160) {
    if (this.ended) return { played: [], aborted: true, reason: "ended" };
    this.interrupt("new_turn");
    const myGen = this.generation;
    const ac = new AbortController();
    this.activeAbort = ac;
    this.speaking = true;
    const played = [];

    try {
      for (const chunk of splitVoiceChunks(replyText, maxChars)) {
        if (this.ended || ac.signal.aborted || myGen !== this.generation) {
          return { played, aborted: true, reason: this.ended ? "ended" : "interrupted" };
        }
        const audio = await this.ttsProvider(chunk, { language: this.language, signal: ac.signal });
        if (this.ended || ac.signal.aborted || myGen !== this.generation) {
          return { played, aborted: true, reason: this.ended ? "ended" : "interrupted" };
        }
        await this.onAudioChunk(audio, chunk);
        played.push(chunk);
      }
      return { played, aborted: false };
    } finally {
      if (this.activeAbort === ac) {
        this.activeAbort = null;
        this.speaking = false;
      }
    }
  }

  async handleUserUtterance(audioOrText) {
    if (this.ended) return { ok: false, reason: "ended" };
    // User speaking immediately barges in and stops stale TTS.
    this.interrupt("user_speaking");
    const transcript =
      typeof audioOrText === "string"
        ? audioOrText.trim()
        : (await this.sttProvider(audioOrText, { language: this.language })).trim();
    if (!transcript) return { ok: false, reason: "empty_transcript" };

    this.turns.push({ role: "user", text: transcript });
    const prompt = this.buildPrompt(transcript);
    const reply = (await this.llmProvider(prompt)).trim();
    if (this.ended) return { ok: false, reason: "ended" };

    this.turns.push({ role: "assistant", text: reply });
    const speakRes = await this.speakSequential(reply);
    return { ok: true, transcript, reply, speakRes };
  }
}
