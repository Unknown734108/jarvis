/* BackupPanel.jsx — Track 11 User-Controlled Non-Secret Backup & Restore.
 * Exports memory, conversations, activity, missions, routines, and audit logs
 * as local JSON while stripping ALL API keys, tokens, and voice templates.
 */
import { useState } from "react";
import { Group } from "../Sheet";
import { exportBackupJson, restoreBackupJson, validateBackupJson } from "../../brain/backup";

export default function BackupPanel() {
  const [status, setStatus] = useState("");
  const [preview, setPreview] = useState(null);
  const [pendingJson, setPendingJson] = useState("");

  const handleExport = () => {
    try {
      const json = exportBackupJson();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `astra-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatus("Backup exported locally. API keys and biometric templates were excluded.");
    } catch (err) {
      setStatus(err?.message || "Could not export backup.");
    }
  };

  const handleFilePick = async (event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      const text = await file.text();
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
      `Restored ${res.restoredCount} entry(ies).` +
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
        <div className="astra-row-actions">
          <button type="button" className="sp-btn sp-btn--primary" onClick={handleExport}>
            Export JSON backup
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
