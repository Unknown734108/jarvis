import { describe, expect, it } from "vitest";
import {
  canAutoOverwrite,
  classifyMemoryRelation,
  isPolarityConflict,
  normalizeCoreText,
  tokenSimilarity,
} from "./contradictions";

describe("memory contradiction & duplicate helpers", () => {
  it("normalizes voice prefixes and punctuation", () => {
    expect(normalizeCoreText("My dog is Biscuit.")).toBe("dog is biscuit");
    expect(normalizeCoreText("User's dog is Biscuit!")).toBe("dog is biscuit");
  });

  it("detects exact and near-duplicate statements across different keys", () => {
    expect(classifyMemoryRelation("My dog is Biscuit", "User's dog is Biscuit.", false)).toBe(
      "exact",
    );
    expect(
      classifyMemoryRelation(
        "Prefers dark mode everywhere on Android",
        "User prefers dark mode on Android everywhere",
        false,
      ),
    ).toBe("duplicate");
  });

  it("detects polarity flips and antonym contradictions", () => {
    expect(isPolarityConflict("I am vegetarian", "User eats meat sometimes")).toBe(true);
    expect(isPolarityConflict("Prefers dark mode", "Prefers light mode")).toBe(true);
    expect(isPolarityConflict("Likes spicy ramen", "Dislikes spicy ramen")).toBe(true);
    expect(isPolarityConflict("Always replies concisely", "Never replies concisely")).toBe(true);
    expect(isPolarityConflict("Lives in Mumbai", "Enjoys cycling on Sundays")).toBe(false);
  });

  it("prevents inferred/unverified claims from auto-overwriting confirmed or instruction memories", () => {
    expect(canAutoOverwrite("confirmed", "inferred", "refinement")).toBe(false);
    expect(canAutoOverwrite("instruction", "confirmed", "refinement")).toBe(false);
    expect(canAutoOverwrite("confirmed", "confirmed", "contradiction")).toBe(false);
    expect(canAutoOverwrite("inferred", "confirmed", "refinement")).toBe(true);
    expect(tokenSimilarity("Galaxy A33 Android", "Galaxy A33 Android 16")).toBeGreaterThan(0.7);
  });
});
