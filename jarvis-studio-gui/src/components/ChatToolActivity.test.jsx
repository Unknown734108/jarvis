import { act, create } from "react-test-renderer";
import { afterEach, describe, expect, it } from "vitest";
import ChatToolActivity from "./ChatToolActivity";

let renderer;
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = null;
});

describe("ChatToolActivity", () => {
  it("renders nothing when there are no tool entries", async () => {
    await act(async () => {
      renderer = create(<ChatToolActivity entries={[]} />);
    });
    expect(renderer.toJSON()).toBeNull();
  });

  it("shows honest aggregate status and expands to reveal tool details and errors", async () => {
    const entries = [
      {
        id: "1",
        tool: "weather",
        detail: "Bengaluru",
        summary: "24°C, clear",
        status: "succeeded",
      },
      {
        id: "2",
        tool: "send_message",
        summary: "WhatsApp is not installed.",
        error: "app_missing",
        status: "failed",
      },
    ];
    await act(async () => {
      renderer = create(<ChatToolActivity entries={entries} />);
    });
    const textCollapsed = JSON.stringify(renderer.toJSON());
    expect(textCollapsed).toContain("2 actions");
    expect(textCollapsed).toContain("1 failed");

    const toggle = renderer.root.findByType("button");
    expect(toggle.props["aria-expanded"]).toBe(false);
    await act(async () => {
      toggle.props.onClick();
    });
    expect(toggle.props["aria-expanded"]).toBe(true);
    const expanded = JSON.stringify(renderer.toJSON());
    expect(expanded).toContain("Weather");
    expect(expanded).toContain("24°C, clear");
    expect(expanded).toContain("Send message");
    expect(expanded).toContain("app_missing");
  });

  it("surfaces interrupted and cancelled statuses clearly", async () => {
    await act(async () => {
      renderer = create(
        <ChatToolActivity
          defaultOpen
          entries={[
            {
              id: "i1",
              tool: "phone_task",
              status: "interrupted",
              summary: "Interrupted: phone_task",
              error: "App restarted before completion.",
            },
          ]}
        />,
      );
    });
    const out = JSON.stringify(renderer.toJSON());
    expect(out).toContain("1 interrupted");
    expect(out).toContain("App restarted before completion.");
  });
});
