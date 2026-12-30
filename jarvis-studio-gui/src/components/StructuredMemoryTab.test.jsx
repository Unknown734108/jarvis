import { act, create } from "react-test-renderer";
import { afterEach, describe, expect, it } from "vitest";
import StructuredMemoryTab from "./StructuredMemoryTab";
import { StructuredMemoryStore } from "../brain/memory/structured";

function memKv() {
  const m = new Map();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
}

let renderer;
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = null;
});

describe("StructuredMemoryTab", () => {
  it("renders provenance badges, conflict banner, and resolves conflicts cleanly", async () => {
    const store = new StructuredMemoryStore(memKv());
    store.upsert({
      category: "preference",
      contextKey: "diet",
      content: "User is vegetarian",
      provenance: "confirmed",
    });
    store.upsert({
      category: "preference",
      contextKey: "diet",
      content: "User eats meat",
      provenance: "inferred",
    });
    store.upsert({
      category: "fact",
      contextKey: "city",
      content: "Lives in Mumbai",
      provenance: "inferred",
    });

    await act(async () => {
      renderer = create(<StructuredMemoryTab store={store} plainFactsCount={2} />);
    });

    const html = JSON.stringify(renderer.toJSON());
    expect(html).toContain("1 conflict to review");
    expect(html).toContain("2 quick facts");
    expect(html).toContain("Confirmed");
    expect(html).toContain("Inferred");
    expect(html).toContain("Possible conflict");

    // Click "Keep existing" on the conflict card.
    const keepBtn = renderer.root
      .findAllByType("button")
      .find((b) => b.children.join("") === "Keep existing");
    expect(keepBtn).toBeTruthy();
    await act(async () => {
      keepBtn.props.onClick();
    });
    expect(store.pendingContradictions()).toHaveLength(0);

    // Click "Confirm" on the inferred memory.
    const confirmBtn = renderer.root
      .findAllByType("button")
      .find((b) => b.children.join("") === "Confirm");
    expect(confirmBtn).toBeTruthy();
    await act(async () => {
      confirmBtn.props.onClick();
    });
    expect(store.list("fact")[0].provenance).toBe("confirmed");
  });
});
