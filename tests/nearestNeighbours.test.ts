import { describe, expect, it } from "vitest";
import { nearestNeighbours } from "../src/constellation/compute/nearestNeighbours";

const vec = (chatId: string, vector: number[]) => ({ chatId, vector });

describe("nearestNeighbours (HVN-196)", () => {
  const target = vec("target", [1, 0]);

  it("orders the candidates by cosine similarity, closest first", () => {
    const result = nearestNeighbours(
      target,
      [vec("orthogonal", [0, 1]), vec("opposite", [-1, 0]), vec("close", [1, 0.1])],
      10,
    );

    expect(result.map((n) => n.chatId)).toEqual(["close", "orthogonal", "opposite"]);
    expect(result[1].score).toBeCloseTo(0, 10);
    expect(result[2].score).toBeCloseTo(-1, 10);
  });

  it("normalises: a vector's length does not change its score", () => {
    const result = nearestNeighbours(
      target,
      [vec("short", [0.5, 0]), vec("long", [300, 0]), vec("angled", [1, 1])],
      10,
    );

    expect(result[0].score).toBeCloseTo(1, 10);
    expect(result[1].score).toBeCloseTo(1, 10);
    expect(result[0].chatId).toBe("long");
    expect(result[1].chatId).toBe("short");
    expect(result[2].score).toBeCloseTo(Math.SQRT1_2, 10);
  });

  it("cuts to k after the ordering, and returns fewer when there are fewer", () => {
    const candidates = [vec("a", [1, 0.1]), vec("b", [1, 0.5]), vec("c", [1, 1])];

    expect(nearestNeighbours(target, candidates, 2).map((n) => n.chatId)).toEqual(["a", "b"]);
    expect(nearestNeighbours(target, candidates, 10)).toHaveLength(3);
    expect(nearestNeighbours(target, candidates, 0)).toEqual([]);
  });

  it("never lists the target itself", () => {
    const result = nearestNeighbours(target, [vec("target", [1, 0]), vec("other", [0, 1])], 10);

    expect(result.map((n) => n.chatId)).toEqual(["other"]);
  });

  it("leaves the excluded ids out before the cut, so k is filled from the rest", () => {
    const candidates = [
      vec("deleted-1", [1, 0]),
      vec("deleted-2", [1, 0.01]),
      vec("live-1", [1, 0.2]),
      vec("live-2", [1, 0.4]),
    ];

    const result = nearestNeighbours(target, candidates, 2, new Set(["deleted-1", "deleted-2"]));

    expect(result.map((n) => n.chatId)).toEqual(["live-1", "live-2"]);
  });

  it("compares only vectors of the target's dimensionality", () => {
    const result = nearestNeighbours(target, [vec("three", [1, 0, 0]), vec("two", [0.9, 0.1])], 10);

    expect(result.map((n) => n.chatId)).toEqual(["two"]);
  });

  it("scores a zero vector 0 against everything, without a NaN", () => {
    const result = nearestNeighbours(target, [vec("zero", [0, 0]), vec("live", [1, 0])], 10);

    expect(result).toEqual([
      { chatId: "live", score: 1 },
      { chatId: "zero", score: 0 },
    ]);
    expect(nearestNeighbours(vec("zero-target", [0, 0]), [vec("live", [1, 0])], 10)).toEqual([
      { chatId: "live", score: 0 },
    ]);
  });

  it("orders equal scores by chat id, so the same archive gives the same list", () => {
    const result = nearestNeighbours(
      target,
      [vec("chat-c", [1, 0]), vec("chat-a", [1, 0]), vec("chat-b", [1, 0])],
      10,
    );

    expect(result.map((n) => n.chatId)).toEqual(["chat-a", "chat-b", "chat-c"]);
  });

  it("works on Float32Array views, as the worker passes them", () => {
    const buffer = new Float32Array([1, 0, 0.5, 0.5]);
    const result = nearestNeighbours(
      { chatId: "t", vector: buffer.subarray(0, 2) },
      [{ chatId: "half", vector: buffer.subarray(2, 4) }],
      10,
    );

    expect(result[0].score).toBeCloseTo(Math.SQRT1_2, 5);
  });
});
