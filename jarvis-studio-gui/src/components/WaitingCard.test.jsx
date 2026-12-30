import { act, create } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import WaitingCard from "./WaitingCard";
import { buildWaitingItems } from "./waitingItems";

let renderer;
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = null;
});

describe("WaitingCard & buildWaitingItems", () => {
  it("hides completely when there are no waiting items", async () => {
    const items = buildWaitingItems({
      tasks: [{ id: "t1", status: "succeeded", goal: "Done task" }],
    });
    expect(items).toEqual([]);
    await act(async () => {
      renderer = create(<WaitingCard items={items} />);
    });
    expect(renderer.toJSON()).toBeNull();
  });

  it("surfaces genuine approvals and interrupted tasks without claiming auto-resume", async () => {
    const items = buildWaitingItems({
      phoneApproval: { id: "p1", risk: "R2", action: "Send WhatsApp message to Priya" },
      clarifyRequest: { id: "c1", question: "Which Priya?" },
      tasks: [
        {
          id: "wf1",
          status: "suspended",
          goal: "Organize downloads",
          recoveryInfo: "Check saved steps before retrying.",
        },
        {
          id: "done1",
          status: "succeeded",
          goal: "Completed item",
        },
      ],
    });
    expect(items.length).toBe(3);
    expect(items.every((i) => i.resumable === false)).toBe(true);
    expect(items.some((i) => i.title === "Completed item")).toBe(false);

    const onOpen = vi.fn();
    await act(async () => {
      renderer = create(<WaitingCard items={items} onOpenItem={onOpen} />);
    });
    const json = JSON.stringify(renderer.toJSON());
    expect(json).toContain("Waiting for you");
    expect(json).toContain("Send WhatsApp message to Priya");
    expect(json).toContain("Which Priya?");
    expect(json).toContain("Organize downloads");

    const buttons = renderer.root.findAllByType("button");
    await act(async () => {
      buttons[2].props.onClick();
    });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ target: "tasks", taskId: "wf1" }));
  });
});
