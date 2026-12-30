import { act, create } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import AstraBlip from "./AstraBlip";

const BLIP_STATES = [
  "idle",
  "listening",
  "thinking",
  "processing",
  "speaking",
  "attention",
  "tapped",
];

let renderer;
afterEach(async () => {
  await act(async () => renderer?.unmount());
  vi.useRealTimers();
});

describe("AstraBlip", () => {
  it("supports all 7 defined states plus working->processing alias", async () => {
    for (const state of BLIP_STATES) {
      await act(async () => {
        renderer = create(<AstraBlip status={state} size={50} />);
      });
      const node = renderer.toJSON();
      expect(node.props["data-blip-state"]).toBe(state);
      expect(node.props.className).toContain(`astra-blip--${state}`);
      await act(async () => renderer.unmount());
    }
    await act(async () => {
      renderer = create(<AstraBlip status="working" size={50} />);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("processing");
  });

  it("shows the attention state when unread/notification flag is set on idle", async () => {
    await act(async () => {
      renderer = create(<AstraBlip status="idle" attention size={50} />);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("attention");
  });

  it("triggers transient tapped reaction on click and invokes onClick", async () => {
    vi.useFakeTimers();
    const onClick = vi.fn();
    await act(async () => {
      renderer = create(<AstraBlip status="idle" onClick={onClick} />);
    });
    await act(async () => {
      renderer.toJSON().props.onClick();
    });
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(renderer.toJSON().props["data-blip-state"]).toBe("tapped");
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("idle");
  });
});
