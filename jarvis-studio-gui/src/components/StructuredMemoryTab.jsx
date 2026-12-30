import { useEffect, useMemo, useState } from "react";
import { sharedStructuredMemory } from "../brain/memory/structured";
import { summarizeMemorySnapshot } from "../brain/memory/recall";
import "./StructuredMemoryTab.css";

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "preference", label: "Preferences" },
  { id: "fact", label: "Facts" },
  { id: "person", label: "People" },
  { id: "project", label: "Projects" },
  { id: "decision", label: "Decisions" },
  { id: "habit", label: "Habits" },
  { id: "procedure", label: "Procedures" },
];

const PROV_LABELS = {
  confirmed: "Confirmed",
  instruction: "Instruction",
  inferred: "Inferred",
  unverified: "Unverified",
};

function fmtDate(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleDateString([], { month: "short", day: "numeric" });
}

/**
 * Structured long-term knowledge panel inside MemoryOverlay.
 * Reads directly from sharedStructuredMemory with provenance badges,
 * contradiction resolution, explicit confirmation, inline correction,
 * and two-tap deletion.
 */
export default function StructuredMemoryTab({
  store = sharedStructuredMemory,
  query = "",
  plainFactsCount = 0,
}) {
  const [tick, setTick] = useState(0);
  const [category, setCategory] = useState("all");
  const [onlyConflicts, setOnlyConflicts] = useState(false);
  const [newCat, setNewCat] = useState("preference");
  const [newProv, setNewProv] = useState("confirmed");
  const [newProject, setNewProject] = useState("");
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState("");
  const [armedDelete, setArmedDelete] = useState(null);

  useEffect(() => store.subscribe(() => setTick((n) => n + 1)), [store]);

  const allRecords = useMemo(
    () => {
      void tick;
      return store.list();
    },
    [store, tick],
  );
  const summary = useMemo(
    () => summarizeMemorySnapshot(allRecords, plainFactsCount),
    [allRecords, plainFactsCount],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRecords.filter((r) => {
      if (category !== "all" && r.category !== category) return false;
      if (onlyConflicts && !r.contradiction) return false;
      if (!q) return true;
      const hay = `${r.content} ${r.category} ${r.contextKey} ${r.project || ""} ${r.provenance} ${(r.tags || []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [allRecords, category, onlyConflicts, query]);

  const handleAdd = (e) => {
    e.preventDefault();
    setNote("");
    const text = draft.trim();
    if (!text) return;
    const key = text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48);
    const saved = store.upsert({
      category: newCat,
      contextKey: key || `mem_${Date.now().toString(36)}`,
      content: text,
      source: newProv === "instruction" ? "user_instruction" : "user",
      provenance: newProv,
      project: newProject.trim() || undefined,
    });
    if (!saved) {
      setNote("Could not save — secrets, API keys, OTPs, and card numbers are blocked.");
      return;
    }
    if (saved.contradiction) {
      setNote("Conflict detected with an existing memory — review it below.");
    }
    setDraft("");
    setNewProject("");
  };

  const saveEdit = (id) => {
    setNote("");
    if (!store.correct(id, editText)) {
      setNote("Could not update — check the text does not contain sensitive secrets.");
      return;
    }
    setEditingId(null);
    setEditText("");
  };

  return (
    <div className="sm-wrap">
      <div className="sm-summary" role="status">
        <strong>Memory overview:</strong> {summary.summaryLine}
      </div>

      {!query.trim() && (
        <form className="sm-add" onSubmit={handleAdd}>
          <div className="sm-add-row">
            <select
              className="sm-select"
              aria-label="Memory category"
              value={newCat}
              onChange={(e) => setNewCat(e.target.value)}
            >
              {CATEGORIES.filter((c) => c.id !== "all").map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <select
              className="sm-select"
              aria-label="Memory provenance"
              value={newProv}
              onChange={(e) => setNewProv(e.target.value)}
            >
              <option value="confirmed">Confirmed fact</option>
              <option value="instruction">Standing instruction</option>
            </select>
            <input
              className="sm-input"
              aria-label="Project tag (optional)"
              placeholder="Project (optional)"
              value={newProject}
              onChange={(e) => setNewProject(e.target.value)}
              maxLength={40}
            />
          </div>
          <div className="sm-add-row">
            <input
              className="sm-input"
              aria-label="New structured memory"
              placeholder="Save a preference, project note, decision, or instruction…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={500}
            />
            <button type="submit" className="sm-btn sm-btn--primary" disabled={!draft.trim()}>
              Save
            </button>
          </div>
          {note && <div className="sm-meta">{note}</div>}
        </form>
      )}

      <div className="sm-filters" role="group" aria-label="Filter memories">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`sm-chip${category === c.id && !onlyConflicts ? " is-on" : ""}`}
            onClick={() => {
              setCategory(c.id);
              setOnlyConflicts(false);
            }}
          >
            {c.label}
          </button>
        ))}
        {summary.conflictCount > 0 && (
          <button
            type="button"
            className={`sm-chip sm-chip--warn${onlyConflicts ? " is-on" : ""}`}
            onClick={() => setOnlyConflicts((v) => !v)}
          >
            Conflicts ({summary.conflictCount})
          </button>
        )}
      </div>

      {visible.length === 0 ? (
        <p className="sm-empty">
          {onlyConflicts
            ? "No pending memory conflicts."
            : query.trim()
              ? `No structured memory matches “${query}”.`
              : "No structured memories yet. Save preferences, project context, or standing instructions above."}
        </p>
      ) : (
        <ul className="sm-list">
          {visible.map((r) => (
            <li
              key={r.id}
              className={`sm-card${r.contradiction ? " sm-card--conflict" : ""}`}
            >
              <div className="sm-card-top">
                <span className="sm-badge sm-badge--cat">{r.category}</span>
                <span className={`sm-badge sm-badge--${r.provenance}`}>
                  {PROV_LABELS[r.provenance] || r.provenance}
                </span>
                {r.project && <span className="sm-badge sm-badge--proj">#{r.project}</span>}
                <span className="sm-meta">
                  {r.source} · {fmtDate(r.updatedAt)}
                  {r.reinforcementCount > 1 ? ` · ×${r.reinforcementCount}` : ""}
                </span>
              </div>

              {editingId === r.id ? (
                <div className="sm-add-row">
                  <input
                    className="sm-input"
                    aria-label="Edit memory content"
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    maxLength={500}
                  />
                  <button
                    type="button"
                    className="sm-btn sm-btn--ok"
                    disabled={!editText.trim()}
                    onClick={() => saveEdit(r.id)}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="sm-btn"
                    onClick={() => {
                      setEditingId(null);
                      setEditText("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <p className="sm-content">{r.content}</p>
              )}

              {r.contradiction && (
                <div className="sm-conflict" role="alert">
                  <div>
                    <strong>Possible conflict ({r.contradiction.candidateProvenance}):</strong>{" "}
                    “{r.contradiction.candidateContent}”
                  </div>
                  <div className="sm-actions">
                    <button
                      type="button"
                      className="sm-btn sm-btn--ok"
                      onClick={() => store.resolveContradiction(r.id, "keep")}
                    >
                      Keep existing
                    </button>
                    <button
                      type="button"
                      className="sm-btn sm-btn--primary"
                      onClick={() => store.resolveContradiction(r.id, "replace")}
                    >
                      Use new
                    </button>
                  </div>
                </div>
              )}

              {r.history?.length > 0 && (
                <div className="sm-meta">
                  {r.history.length} previous version{r.history.length === 1 ? "" : "s"} kept
                </div>
              )}

              <div className="sm-actions">
                {(r.provenance === "inferred" || r.provenance === "unverified") && (
                  <button
                    type="button"
                    className="sm-btn sm-btn--ok"
                    onClick={() => store.confirm(r.id)}
                  >
                    Confirm
                  </button>
                )}
                {editingId !== r.id && (
                  <button
                    type="button"
                    className="sm-btn"
                    onClick={() => {
                      setEditingId(r.id);
                      setEditText(r.content);
                    }}
                  >
                    Correct
                  </button>
                )}
                <button
                  type="button"
                  className={`sm-btn sm-btn--danger${armedDelete === r.id ? " is-armed" : ""}`}
                  onClick={() => {
                    if (armedDelete !== r.id) return setArmedDelete(r.id);
                    setArmedDelete(null);
                    store.remove(r.id);
                  }}
                  onBlur={() => armedDelete === r.id && setArmedDelete(null)}
                >
                  {armedDelete === r.id ? "Confirm delete" : "Forget"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
