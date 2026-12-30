import { act, create } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import AstraBlip from "./AstraBlip";
import { BLIP_ALL_STATES } from "./blipState";

let renderer;
afterEach(async () => {
  await act(async () => renderer?.unmount());
  vi.useRealTimers();
});

describe("AstraBlip (11 official states)", () => {
  it("renders all 11 states plus working->processing alias", async () => {
    for (const state of BLIP_ALL_STATES) {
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

  it("never lets emotional reactions override listening, processing, speaking, or attention", async () => {
    await act(async () => {
      renderer = create(<AstraBlip status="listening" emotion="laughing" />);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("listening");
    await act(async () => renderer.unmount());

    await act(async () => {
      renderer = create(<AstraBlip status="processing" emotion="crying" />);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("processing");
    await act(async () => renderer.unmount());

    await act(async () => {
      renderer = create(<AstraBlip status="idle" attention emotion="angry" />);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("attention");
  });

  it("enters sleeping after default 120s genuine idle standby, wakes on tap/status, and never sleeps while speaking", async () => {
    vi.useFakeTimers();
    await act(async () => {
      renderer = create(<AstraBlip status="idle" />);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("idle");
    await act(async () => {
      vi.advanceTimersByTime(119_000);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("idle");
    await act(async () => {
      vi.advanceTimersByTime(1_100);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("sleeping");

    // Wake up on tap → tapped → idle (sleep timer restarts)
    await act(async () => {
      renderer.toJSON().props.onClick?.();
    });
    await act(async () => {
      renderer.update(<AstraBlip status="idle" onClick={vi.fn()} />);
    });
    await act(async () => {
      renderer.toJSON().props.onClick();
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("tapped");
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("idle");

    // Speaking never sleeps
    await act(async () => {
      renderer.update(<AstraBlip status="speaking" />);
    });
    await act(async () => {
      vi.advanceTimersByTime(150_000);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("speaking");
  });

  it("displays emotional reaction when idle and returns cleanly when cleared", async () => {
    await act(async () => {
      renderer = create(<AstraBlip status="idle" emotion="laughing" />);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("laughing");
    await act(async () => {
      renderer.update(<AstraBlip status="idle" emotion={null} />);
    });
    expect(renderer.toJSON().props["data-blip-state"]).toBe("idle");
  });

  it("triggers transient tapped reaction on click and returns to idle", async () => {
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
