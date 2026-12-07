import { describe, expect, it } from "vitest";
import {
  closenessOf,
  crumbsOf,
  parseWalkHash,
  stepTrail,
  walkHash,
} from "../src/options/similarWalk";

// HVN-196: the similar-chats walk is kept in the archive's URL hash.

describe("the walk's hash", () => {
  it("round-trips a trail, ids with commas and other characters included", () => {
    const trail = ["claude-1", "a,b", "x y/z#?%"];
    expect(parseWalkHash(walkHash(trail))).toEqual(trail);
  });

  it("is empty for no trail, and an archive hash without a walk holds none", () => {
    expect(walkHash([])).toBe("");
    expect(parseWalkHash("")).toEqual([]);
    expect(parseWalkHash("#")).toEqual([]);
    expect(parseWalkHash("#other=1")).toEqual([]);
  });

  it("leaves out empty and broken steps of a hand-typed hash", () => {
    expect(parseWalkHash("#similar=a,,b,%E0%A4%A,c")).toEqual(["a", "b", "c"]);
  });
});

describe("a step of the walk", () => {
  it("adds a new chat to the trail", () => {
    expect(stepTrail([], "a")).toEqual(["a"]);
    expect(stepTrail(["a", "b"], "c")).toEqual(["a", "b", "c"]);
  });

  it("cuts the trail back to a chat already on it, so a circle does not grow it", () => {
    expect(stepTrail(["a", "b", "c"], "a")).toEqual(["a"]);
    expect(stepTrail(["a", "b", "c"], "c")).toEqual(["a", "b", "c"]);
  });
});

describe("the trail's crumbs", () => {
  it("shows up to four earlier steps whole", () => {
    expect(crumbsOf(["a", "b", "c", "d"])).toEqual([
      { id: "a", index: 0 },
      { id: "b", index: 1 },
      { id: "c", index: 2 },
      { id: "d", index: 3 },
    ]);
  });

  it("keeps the first and the last two of a longer trail, with the gap counted", () => {
    expect(crumbsOf(["a", "b", "c", "d", "e", "f"])).toEqual([
      { id: "a", index: 0 },
      { gap: 3 },
      { id: "e", index: 4 },
      { id: "f", index: 5 },
    ]);
  });
});

describe("closeness", () => {
  it("measures a neighbour against the closest in the list, from zero", () => {
    expect(closenessOf(0.8, 0.8)).toBe(1);
    expect(closenessOf(0.4, 0.8)).toBe(0.5);
  });

  it("shows nothing for a score at or below zero, or a list with no positive top", () => {
    expect(closenessOf(-0.2, 0.8)).toBe(0);
    expect(closenessOf(0.3, 0)).toBe(0);
  });
});
