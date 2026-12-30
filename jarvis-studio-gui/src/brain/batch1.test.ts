import { describe, expect, it } from "vitest";
import { exportBackupJson, restoreBackupJson } from "./backup";
import {
  decryptBackupJson,
  encryptBackupJson,
  isEncryptedBackupEnvelope,
} from "./backupCrypto";
import { ChunkedTtsQueue, splitSpeechChunks } from "./platform/ttsQueue";

function memoryKV() {
  const map = new Map<string, string>();
  return {
    get: (k: string) => map.get(k) ?? null,
    set: (k: string, v: string) => void map.set(k, v),
    remove: (k: string) => void map.delete(k),
    keys: () => Array.from(map.keys()),
  };
}

describe("Track A tombstones, Track K backup crypto & Track B chunked TTS", () => {
  it("prevents deleted facts and routines from resurrecting on older backup restore", () => {
    const oldBackupKv = memoryKV();
    oldBackupKv.set("jarvis.android.facts.v1", JSON.stringify(["likes tea", "old secret note"]));
    oldBackupKv.set("jarvis.android.routines.v1", JSON.stringify([{ name: "morning", prompt: "hi" }, { name: "deleted routine", prompt: "bye" }]));
    const oldBackup = exportBackupJson(oldBackupKv, oldBackupKv.keys());

    const liveKv = memoryKV();
    liveKv.set("jarvis.android.facts.gone.v1", JSON.stringify({ "old secret note": 1_750_000_000_000 }));
    liveKv.set("jarvis.android.routines.gone.v1", JSON.stringify({ "deleted routine": 1_750_000_000_000 }));

    const res = restoreBackupJson(oldBackup, liveKv);
    expect(res.ok).toBe(true);
    expect(JSON.parse(liveKv.get("jarvis.android.facts.v1")!)).toEqual(["likes tea"]);
    expect(JSON.parse(liveKv.get("jarvis.android.routines.v1")!).map((r: { name: string }) => r.name)).toEqual(["morning"]);
    expect(JSON.parse(liveKv.get("jarvis.android.facts.gone.v1")!)).toHaveProperty("old secret note");
  });

  it("encrypts and decrypts backups with PBKDF2-SHA256 + AES-256-GCM and rejects wrong passphrase", async () => {
    const enc = await encryptBackupJson('{"secret":"my-private-note-987"}', "StrongPass#1");
    expect(isEncryptedBackupEnvelope(enc)).toBe(true);
    expect(enc).not.toContain("my-private-note-987");
    expect(await decryptBackupJson(enc, "StrongPass#1")).toBe('{"secret":"my-private-note-987"}');
    await expect(decryptBackupJson(enc, "WrongPass#9")).rejects.toThrow(/Decryption failed/i);
    const parsed = JSON.parse(enc) as { ciphertextB64: string };
    const tampered = JSON.stringify({ ...parsed, ciphertextB64: parsed.ciphertextB64.slice(0, -2) + "AA" });
    await expect(decryptBackupJson(tampered, "StrongPass#1")).rejects.toThrow(/Decryption failed/i);
  });

  it("splits speech cleanly (including Devanagari danda) and plays sequentially without overlap", async () => {
    const chunks = splitSpeechChunks(
      "First sentence here. Second sentence is also short! नमस्ते दुनिया। Fourth sentence ends it.",
      45,
    );
    expect(chunks.length).toBeGreaterThanOrEqual(2);

    const queue = new ChunkedTtsQueue();
    let active = 0;
    let maxOverlap = 0;
    const order: string[] = [];

    const results = await queue.speak("Alpha one. Beta two. Gamma three.", {
      speakChunk: async (chunk) => {
        active += 1;
        maxOverlap = Math.max(maxOverlap, active);
        order.push(chunk);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        return { provider: "elevenlabs", fellBack: false };
      },
    }, 12);

    expect(maxOverlap).toBe(1);
    expect(order).toEqual(["Alpha one.", "Beta two.", "Gamma three."]);
    expect(results.every((r) => r.provider === "elevenlabs")).toBe(true);
  });

  it("cancels pending chunks immediately on STOP", async () => {
    const queue = new ChunkedTtsQueue();
    const spoken: string[] = [];
    const results = await queue.speak("One. Two. Three.", {
      speakChunk: async (chunk) => {
        spoken.push(chunk);
        queue.stop();
        return { provider: "aborted", fellBack: false };
      },
    }, 6);
    expect(spoken).toEqual(["One."]);
    expect(results[0]?.provider).toBe("aborted");
  });
});
