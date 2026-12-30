import { act, create } from "react-test-renderer";
import { afterEach, expect, it } from "vitest";
import CreatorWatermark from "./CreatorWatermark";

let renderer;
afterEach(async () => {
  await act(async () => renderer?.unmount());
});

it("renders the subtle decorative MADE BY ASTRO signature", async () => {
  await act(async () => {
    renderer = create(<CreatorWatermark />);
  });
  const node = renderer.toJSON();
  expect(node).not.toBeNull();
  expect(node.props.className).toBe("astra-watermark");
  expect(node.props["aria-hidden"]).toBe("true");
  expect(node.children.join("")).toBe("MADE BY ASTRO");
});
