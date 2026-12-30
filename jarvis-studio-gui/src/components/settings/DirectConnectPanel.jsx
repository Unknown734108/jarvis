/* DirectConnectPanel.jsx — Real UI for src/brain/directConnect.ts + native plugin:phone|call_action.
 * Shows honest same-device cellular capabilities, missing permissions, call state, and recent events.
 * Never claims call-audio recording or unsupported telephony features.
 */
import { useCallback, useEffect, useState } from "react";
import { Group } from "../Sheet";
import Icon from "../Icon";
import { androidPlatform } from "../../brain/platform";
import { formatCallSummary, missingDirectConnectPermissions } from "../../brain/directConnect";

export default function DirectConnectPanel() {
  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const fetchStatus = useCallback(async () => {
    const fn = androidPlatform?.direct?.callAction;
    if (!fn) {
      return {
        snapshot: null,
        error: "Direct Connect native bridge is only available on Android.",
      };
    }
    const res = await fn("status");
    if (!res?.ok) {
      return {
        snapshot: res?.data || null,
        error: res?.summary || "Could not read call state on this device.",
      };
    }
    return { snapshot: res.data || null, error: "" };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const next = await fetchStatus();
      setSnapshot(next.snapshot);
      setError(next.error);
    } catch (e) {
      setError(e?.message || "Failed to query Direct Connect.");
    } finally {
      setLoading(false);
    }
  }, [fetchStatus]);

  useEffect(() => {
    let active = true;
    fetchStatus()
      .then((next) => {
        if (!active) return;
        setSnapshot(next.snapshot);
        setError(next.error);
      })
      .catch((e) => {
        if (!active) return;
        setError(e?.message || "Failed to query Direct Connect.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchStatus]);

  const requestPerms = async () => {
    const fn = androidPlatform?.direct?.callAction;
    if (!fn) return;
    setBusy(true);
    setNote("");
    try {
      const res = await fn("request_permissions");
      setNote(res?.summary || "Permission prompt completed.");
      await load();
    } catch (e) {
      setError(e?.message || "Could not request phone permissions.");
    } finally {
      setBusy(false);
    }
  };

  const caps = snapshot?.capabilities;
  const missing = missingDirectConnectPermissions(caps);
  const capRows = [
    ["Detect incoming / active call state", caps?.canDetectState],
    ["Read caller number", caps?.canReadCallerNumber],
    ["Resolve caller name from contacts", caps?.canResolveContacts],
    ["Answer / reject when permitted", caps?.canAnswerOrReject],
    ["Place direct call", caps?.canPlaceDirectCall],
    ["Default dialer role", caps?.isDefaultDialer],
    ["Private call audio recording", false, "Not supported by Android / ASTRA privacy rules"],
  ];

  return (
    <div className="sp-sheet">
      <Group title="Live call state">
        <div className="astra-stat-banner">
          <div className="astra-stat-main">
            <span className="astra-eyebrow">Direct Connect</span>
            <strong>
              {loading
                ? "Checking device…"
                : snapshot
                  ? formatCallSummary(snapshot)
                  : "Unavailable"}
            </strong>
            {error && <p className="astra-muted-note">{error}</p>}
            {note && <p className="sp-desc">{note}</p>}
          </div>
          <div className="astra-row-actions">
            <button
              type="button"
              className="sp-btn"
              onClick={load}
              disabled={loading || busy}
            >
              Refresh
            </button>
            {missing.length > 0 && androidPlatform?.direct?.callAction && (
              <button
                type="button"
                className="sp-btn sp-btn--primary"
                onClick={requestPerms}
                disabled={busy}
              >
                Grant permissions
              </button>
            )}
          </div>
        </div>
      </Group>

      <Group title="Device capabilities (honest status)">
        <div className="astra-kv-list">
          {capRows.map(([label, ok, note]) => (
            <div className="astra-kv-row" key={label}>
              <div>
                <div className="sp-label">{label}</div>
                {note && <div className="sp-desc">{note}</div>}
              </div>
              <span className={`astra-chip ${ok ? "astra-chip--ok" : "astra-chip--warn"}`}>
                <span className="astra-dot" />
                {loading ? "…" : ok ? "Ready" : "Unavailable"}
              </span>
            </div>
          ))}
        </div>
      </Group>

      {missing.length > 0 && !loading && (
        <Group title="Missing permissions">
          <p className="sp-desc">
            Required Android permissions not yet granted: <code>{missing.join(", ")}</code>
          </p>
        </Group>
      )}

      <Group title="Recent call events">
        {!snapshot?.history?.length ? (
          <p className="sp-desc">
            <Icon name="phoneCall" size={14} /> No recent call events recorded in this session.
          </p>
        ) : (
          <div className="astra-kv-list">
            {snapshot.history.slice(0, 12).map((ev) => (
              <div className="astra-kv-row" key={ev.seq}>
                <div>
                  <div className="sp-label">{ev.displayName || ev.numberMasked || "Unknown"}</div>
                  <div className="sp-desc">
                    {new Date(ev.timestampMs).toLocaleString()}
                  </div>
                </div>
                <span className="astra-chip astra-chip--cyan">{ev.state}</span>
              </div>
            ))}
          </div>
        )}
      </Group>
    </div>
  );
}
