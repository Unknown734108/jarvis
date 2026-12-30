import { act, create } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import AstraShell from "./AstraShell";
import { ASTRA_TABS } from "./astraTabs";

let renderer;
afterEach(async () => {
  await act(async () => renderer?.unmount());
});

function renderText(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(renderText).join(" ");
  return (node.children || []).map(renderText).join(" ");
}

const baseProps = () => ({
  status: "idle",
  messages: [],
  sysInfo: {
    has_gemini_key: true,
    has_groq_key: false,
    provider: "gemini",
    wake_word: true,
    wake_state: "listening",
    stt_ready: false,
  },
  onSend: vi.fn(),
  onStop: vi.fn(),
  onListen: vi.fn(),
  onOpenSettings: vi.fn(),
  onRunOnboarding: vi.fn(),
  runAction: vi.fn(async () => ({ ok: true })),
});

describe("AstraShell", () => {
  it("exposes exactly the 5 ASTRA mobile navigation tabs", () => {
    expect(ASTRA_TABS.map((t) => t.id)).toEqual(["home", "chat", "activity", "tools", "settings"]);
  });

  it("renders honest Command Center status on Home (Gemini-only warns STT key needed)", async () => {
    await act(async () => {
      renderer = create(<AstraShell {...baseProps()} />);
    });
    const text = renderText(renderer.toJSON());
    expect(text).toContain("ASTRA");
    expect(text).toContain("Command Center");
    expect(text).toContain("STT key needed");
    expect(text).toContain("Tap to Talk");
    expect(text).toContain("Home");
    expect(text).toContain("Chat");
    expect(text).toContain("Activity");
    expect(text).toContain("Tools");
    expect(text).toContain("Settings");
  });

  it("switches to Tools and honestly labels Stage 2C Internet-Only AI Calling as unavailable", async () => {
    await act(async () => {
      renderer = create(<AstraShell {...baseProps()} />);
    });
    const toolsBtn = renderer.root.findAllByType("button").find((b) => renderText(b).includes("Tools") && b.props.className?.includes("as-nav-btn"));
    await act(async () => {
      toolsBtn.props.onClick();
    });
    const text = renderText(renderer.toJSON());
    expect(text).toContain("TOOLS");
    expect(text).toContain("Internet-Only AI Calling");
    expect(text).toContain("Stage 2C");
    expect(text).toContain("not bundled in this build yet");
  });

  it("switches to Settings hub and exposes categorized sections including Run Setup Guide", async () => {
    const props = baseProps();
    await act(async () => {
      renderer = create(<AstraShell {...props} />);
    });
    const settingsBtn = renderer.root.findAllByType("button").find((b) => renderText(b).includes("Settings") && b.props.className?.includes("as-nav-btn"));
    await act(async () => {
      settingsBtn.props.onClick();
    });
    const text = renderText(renderer.toJSON());
    expect(text).toContain("SETTINGS");
    expect(text).toContain("Intelligence & Voice");
    expect(text).toContain("Permissions, Privacy & Safety");
    expect(text).toContain("Calling Status (Stage 2C pending)");
    expect(text).toContain("Run Setup Guide");
  });
});
