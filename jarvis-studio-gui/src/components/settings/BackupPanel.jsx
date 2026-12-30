/* BackupPanel.jsx — Track 11 User-Controlled Non-Secret Backup & Restore.
 * Exports memory, conversations, activity, missions, routines, and audit logs
 * as local JSON while stripping ALL API keys, tokens, and voice templates.
 */
import { useState } from "react";
import { Group } from "../Sheet";
import { exportBackupJson, restoreBackupJson, validateBackupJson } from "../../brain/backup";
import {
  decryptBackupJson,
  encryptBackupJson,
  isEncryptedBackupEnvelope,
} from "../../brain/backupCrypto";

export default function BackupPanel() {
  const [status, setStatus] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [preview, setPreview] = useState(null);
  const [pendingJson, setPendingJson] = useState("");

  const handleExport = async () => {
    try {
      const plain = exportBackupJson();
      const useEnc = passphrase.trim().length > 0;
      if (useEnc && passphrase.length < 6) {
        setStatus("Passphrase must be at least 6 characters (or leave blank for plain JSON).");
        return;
      }
      const payload = useEnc ? await encryptBackupJson(plain, passphrase) : plain;
      const blob = new Blob([payload], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `astra-backup-${new Date().toISOString().slice(0, 10)}${useEnc ? ".enc" : ""}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatus(
        useEnc
          ? "Encrypted backup exported locally (PBKDF2-SHA256 + AES-256-GCM). API keys & voice templates excluded."
          : "Plain JSON backup exported locally. API keys and biometric templates were excluded.",
      );
    } catch (err) {
      setStatus(err?.message || "Could not export backup.");
    }
  };

  const handleFilePick = async (event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      let text = await file.text();
      if (isEncryptedBackupEnvelope(text)) {
        if (!passphrase) {
          setPreview(null);
          setPendingJson("");
          setStatus("This backup is encrypted — enter its passphrase above and select the file again.");
          return;
        }
        text = await decryptBackupJson(text, passphrase);
      }
      const check = validateBackupJson(text);
      if (!check.ok) {
        setPreview(null);
        setPendingJson("");
        setStatus(`Invalid backup: ${check.error}`);
        return;
      }
      setPendingJson(text);
      setPreview(check);
      setStatus(`Verified ${check.entryCount} safe entries. Tap Restore to apply.`);
    } catch (err) {
      setPreview(null);
      setPendingJson("");
      setStatus(err?.message || "Could not read backup file.");
    }
  };

  const handleRestore = () => {
    if (!pendingJson) return;
    const res = restoreBackupJson(pendingJson);
    if (!res.ok) {
      setStatus(`Restore failed: ${res.error}`);
      return;
    }
    setPendingJson("");
    setPreview(null);
    setStatus(
      `Restored ${res.restoredCount} entry(ies) with tombstone protection.` +
        (res.skippedUnsafeKeys.length
          ? ` Skipped ${res.skippedUnsafeKeys.length} unsafe/secret key(s).`
          : ""),
    );
  };

  return (
    <div className="sp-sheet">
      <Group title="Local backup & data portability">
        <p className="sp-desc">
          Exports your memories, tombstones, conversations, activity traces, missions, and audit
          records to a local JSON file. Zero automatic cloud upload. API keys, service-account
          credentials, and voice embeddings are strictly excluded.
        </p>
        <div className="sp-field" style={{ marginTop: 8 }}>
          <label className="sp-label" htmlFor="astra-backup-pass">
            Optional encryption passphrase (AES-256-GCM)
          </label>
          <input
            id="astra-backup-pass"
            type="password"
            className="sp-input"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Optional (min 6 chars) — never stored"
            autoComplete="off"
          />
        </div>
        <div className="astra-row-actions">
          <button type="button" className="sp-btn sp-btn--primary" onClick={handleExport}>
            {passphrase.trim() ? "Export encrypted backup" : "Export JSON backup"}
          </button>
          <label className="sp-btn" style={{ cursor: "pointer" }}>
            Select backup to restore
            <input
              type="file"
              accept="application/json,.json"
              onChange={handleFilePick}
              style={{ display: "none" }}
            />
          </label>
          {preview && (
            <button type="button" className="sp-btn sp-btn--primary" onClick={handleRestore}>
              Restore {preview.entryCount} entries
            </button>
          )}
        </div>
        {status && (
          <p className="sp-desc" style={{ marginTop: 8 }}>
            {status}
          </p>
        )}
      </Group>
    </div>
  );
}
