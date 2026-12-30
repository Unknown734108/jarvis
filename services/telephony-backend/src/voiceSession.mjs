/**
 * ASTRA Phase 4 — Real-Time Two-Way Telephone Voice Session Engine.
 *
 * Reuses the exact Phase 3 sentence-chunking & sequential generation-guarded
 * playback semantics (English, Hindi & Devanagari ।):
 *   - Strictly sequential chunk dispatch (ZERO overlapping speech)
 *   - User barge-in / interruption immediately aborts active synthesis,
 *     clears queued sentences, and emits a provider WebSocket `clear` frame
 *   - Cancelled calls can NEVER emit stale audio chunks
 *   - Enforces silence timeout and max call duration ceiling
 */

import { buildAgentStreamClearFrame, buildAgentStreamMediaFrame } from "./providers/exotel.mjs";

export function splitTelephoneChunks(text, maxChars = 160) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const parts = clean.split(/(?<=[.!?।])\s+/);
  const out = [];
  let cur = "";
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    if (!cur) {
      cur = p;
    } else if (cur.length + 1 + p.length <= maxChars) {
      cur = `${cur} ${p}`;
    } else {
      out.push(cur);
      cur = p;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export class VoiceCallSession {
  constructor({ callId, streamSid, sendFrame, synthesizePcm, maxDurationMs = 10 * 60_000, silenceTimeoutMs = 20_000 }) {
    this.callId = callId;
    this.streamSid = streamSid;
    this.sendFrame = sendFrame;
    this.synthesizePcm = synthesizePcm;
    this.maxDurationMs = maxDurationMs;
    this.silenceTimeoutMs = silenceTimeoutMs;
    this.startedAt = Date.now();
    this.lastActivityAt = this.startedAt;
    this.cancelled = false;
    this.speaking = false;
    this.generation = 0;
    this.activeAbort = null;
  }

  /** Interrupt current speaking turn cleanly (barge-in or STOP). */
  interrupt(reason = "user_barge_in") {
    this.generation += 1;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.speaking = false;
    this.lastActivityAt = Date.now();
    if (this.streamSid && this.sendFrame) {
      this.sendFrame(buildAgentStreamClearFrame(this.streamSid));
    }
    return { interrupted: true, reason };
  }

  /** Permanently terminate session so no stale audio can ever play again. */
  cancel(reason = "call_cancelled") {
    this.cancelled = true;
    return this.interrupt(reason);
  }

  /** Check silence and max duration bounds. */
  checkHealth(nowMs = Date.now()) {
    if (this.cancelled) return { alive: false, reason: "cancelled" };
    if (nowMs - this.startedAt >= this.maxDurationMs) return { alive: false, reason: "max_duration" };
    if (!this.speaking && nowMs - this.lastActivityAt >= this.silenceTimeoutMs) {
      return { alive: false, reason: "silence_timeout" };
    }
    return { alive: true };
  }

  /** Play reply text sentence-by-sentence with zero overlap. */
  async speakReply(text, maxChars = 160) {
    if (this.cancelled) return { played: [], aborted: true, reason: "session_cancelled" };
    this.interrupt("new_turn");
    const myGen = this.generation;
    const ac = new AbortController();
    this.activeAbort = ac;
    this.speaking = true;
    const played = [];

    try {
      const chunks = splitTelephoneChunks(text, maxChars);
      for (const chunk of chunks) {
        if (this.cancelled || ac.signal.aborted || myGen !== this.generation) {
          return { played, aborted: true, reason: this.cancelled ? "session_cancelled" : "interrupted" };
        }
        const pcm = await this.synthesizePcm(chunk, ac.signal);
        if (this.cancelled || ac.signal.aborted || myGen !== this.generation) {
          return { played, aborted: true, reason: this.cancelled ? "session_cancelled" : "interrupted" };
        }
        this.sendFrame(buildAgentStreamMediaFrame(this.streamSid, pcm));
        played.push(chunk);
        this.lastActivityAt = Date.now();
      }
      return { played, aborted: false };
    } finally {
      if (this.activeAbort === ac) {
        this.activeAbort = null;
        this.speaking = false;
      }
    }
  }
}
