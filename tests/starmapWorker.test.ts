import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Chat } from "../src/model/haevn_model";
import type { ChatEmbeddingRecord } from "../src/services/db";
import { getDB } from "../src/services/db";

vi.mock("../src/utils/logger", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// The worker talks through `self`; stand one in, import the module (which installs
// `self.onmessage`), and drive it with the messages the worker client sends.
type Posted = { type: string; requestId?: string; [key: string]: unknown };
type WorkerGlobal = {
  postMessage: (message: Posted) => void;
  onmessage?: (event: { data: unknown }) => void;
};

let posted: Posted[] = [];
let workerSelf: WorkerGlobal;

async function loadWorker(): Promise<void> {
  vi.resetModules();
  posted = [];
  workerSelf = { postMessage: (message) => posted.push(message) };
  vi.stubGlobal("self", workerSelf);
  await import("../src/services/starmap.worker");
}

function send(message: Record<string, unknown>): void {
  if (!workerSelf.onmessage) throw new Error("the worker did not install onmessage");
  workerSelf.onmessage({ data: message });
}

// The worker answers asynchronously: it reads IndexedDB before it computes
async function replyTo(requestId: string): Promise<Posted> {
  await vi.waitFor(() => expect(posted.some((m) => m.requestId === requestId)).toBe(true), {
    timeout: 20000,
  });
  return posted.filter((m) => m.requestId === requestId)[0];
}

const PARAMS = {
  umapNeighbors: 15,
  umapMinDist: 0.1,
  umapSeed: 42,
  clusterMode: "auto",
  clusterK: 12,
};

function embedding(chatId: string, vector: number[]): ChatEmbeddingRecord {
  return {
    chatId,
    vector,
    vectorDim: vector.length,
    model: "test-embed",
    endpointHash: "endpoint",
    inputFingerprint: `fingerprint-${chatId}`,
    updatedAt: 1,
  };
}

function chatIdOf(i: number): string {
  return `chat-${String(i).padStart(4, "0")}`;
}

async function seedEmbeddings(count: number): Promise<void> {
  await getDB().chatEmbeddings.bulkPut(
    Array.from({ length: count }, (_, i) => embedding(chatIdOf(i), [i % 3, (i * 7) % 5, i / 4, 1])),
  );
}

beforeEach(async () => {
  await getDB().chatEmbeddings.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("starmap worker (HVN-27, HVN-93)", () => {
  it("lays out the embeddings stored in IndexedDB, from a request that carries only parameters", async () => {
    await seedEmbeddings(12);
    await loadWorker();

    send({ type: "computeLayout", requestId: "req-1", params: PARAMS });

    const reply = await replyTo("req-1");
    expect(reply.type).toBe("layoutResult");
    expect((reply.points as Array<{ chatId: string }>).map((p) => p.chatId)).toEqual(
      Array.from({ length: 12 }, (_, i) => chatIdOf(i)),
    );
  });

  it("reads the embeddings in batches, never the whole table in one call", async () => {
    await seedEmbeddings(250);
    await loadWorker();
    // loadWorker resets the module registry: spy on the database the worker now holds
    const workerDb = (await import("../src/services/db")).getDB();
    const bulkGet = vi.spyOn(workerDb.chatEmbeddings, "bulkGet");
    const toArray = vi.spyOn(workerDb.chatEmbeddings, "toArray");

    send({ type: "computeLayout", requestId: "req-batches", params: PARAMS });

    const reply = await replyTo("req-batches");
    expect(reply.type).toBe("layoutResult");
    expect(bulkGet.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (const [keys] of bulkGet.mock.calls) {
      expect(keys.length).toBeLessThanOrEqual(200);
    }
    expect(bulkGet.mock.calls.reduce((total, [keys]) => total + keys.length, 0)).toBe(250);
    expect(toArray).not.toHaveBeenCalled();
  });

  it("answers an empty archive with an empty layout", async () => {
    await loadWorker();

    send({ type: "computeLayout", requestId: "req-empty", params: PARAMS });

    const reply = await replyTo("req-empty");
    expect(reply.type).toBe("layoutResult");
    expect(reply.points).toEqual([]);
  });

  it("answers a layout it cannot compute with an error for the same request, not silence", async () => {
    // The worker client waits up to 60 s for a reply, so a dropped error costs a minute.
    await getDB().chatEmbeddings.bulkPut([embedding("a", [1, 2]), embedding("b", [1, 2, 3])]);
    await loadWorker();

    send({ type: "computeLayout", requestId: "req-2", params: PARAMS });

    const reply = await replyTo("req-2");
    expect(reply.type).toBe("error");
    expect(String(reply.error)).toContain("same dimensionality");
  });
});

describe("starmap worker, findSimilar (HVN-196)", () => {
  /** Chat rows for the given ids; those in `deleted` are soft-deleted. A vector counts while its chat is live. */
  async function seedChats(chatIds: string[], deleted: string[] = []): Promise<void> {
    await getDB().chats.bulkPut(
      chatIds.map(
        (id) =>
          ({
            id,
            source: "claude",
            title: id,
            deleted: deleted.includes(id) ? 1 : 0,
          }) as unknown as Chat,
      ),
    );
  }

  it("answers the chats nearest to the target, closest first, and never the target", async () => {
    await seedChats(["chat-target", "chat-a", "chat-b", "chat-c", "chat-d"]);
    await getDB().chatEmbeddings.bulkPut([
      embedding("chat-target", [1, 0]),
      embedding("chat-a", [1, 0.1]),
      embedding("chat-b", [1, 0.5]),
      embedding("chat-c", [0, 1]),
      embedding("chat-d", [-1, 0]),
    ]);
    await loadWorker();

    send({
      type: "findSimilar",
      requestId: "sim-1",
      chatId: "chat-target",
      limit: 3,
    });

    const reply = await replyTo("sim-1");
    expect(reply.type).toBe("similarResult");
    expect((reply.neighbours as Array<{ chatId: string }>).map((n) => n.chatId)).toEqual([
      "chat-a",
      "chat-b",
      "chat-c",
    ]);
  });

  it("compares only rows of the target's model, endpoint and dimension, and does not throw on the rest", async () => {
    await seedChats([
      "chat-target",
      "same-space",
      "other-model",
      "other-endpoint",
      "other-dimension",
    ]);
    await getDB().chatEmbeddings.bulkPut([
      embedding("chat-target", [1, 0]),
      embedding("same-space", [1, 0.2]),
      { ...embedding("other-model", [1, 0]), model: "other-model" },
      { ...embedding("other-endpoint", [1, 0]), endpointHash: "elsewhere" },
      embedding("other-dimension", [1, 0, 0]),
    ]);
    await loadWorker();

    send({
      type: "findSimilar",
      requestId: "sim-mixed",
      chatId: "chat-target",
      limit: 10,
    });

    const reply = await replyTo("sim-mixed");
    expect(reply.type).toBe("similarResult");
    expect((reply.neighbours as Array<{ chatId: string }>).map((n) => n.chatId)).toEqual([
      "same-space",
    ]);
  });

  it("leaves the soft-deleted chats out before the cut, so the limit is filled from the live ones", async () => {
    // Thirteen candidates; the three nearest are soft-deleted, so ten remain for a limit of ten
    const ids = Array.from({ length: 13 }, (_, i) => chatIdOf(i));
    await seedChats(["chat-target", ...ids], [chatIdOf(0), chatIdOf(1), chatIdOf(2)]);
    await getDB().chatEmbeddings.bulkPut([
      embedding("chat-target", [1, 0]),
      ...ids.map((id, i) => embedding(id, [1, i / 10])),
    ]);
    await loadWorker();

    send({ type: "findSimilar", requestId: "sim-deleted", chatId: "chat-target", limit: 10 });

    const reply = await replyTo("sim-deleted");
    const listed = (reply.neighbours as Array<{ chatId: string }>).map((n) => n.chatId);
    expect(listed).toHaveLength(10);
    expect(listed).toEqual(Array.from({ length: 10 }, (_, i) => chatIdOf(i + 3)));
  });

  it("does not let an orphan vector, whose chat is gone, take a place in the limit", async () => {
    // The orphan is the nearest vector of all, but it has no chat row: it is not listed and
    // does not shorten the list
    await seedChats(["chat-target", "chat-a", "chat-b", "chat-c"]);
    await getDB().chatEmbeddings.bulkPut([
      embedding("chat-target", [1, 0]),
      embedding("chat-orphan", [1, 0.01]),
      embedding("chat-a", [1, 0.2]),
      embedding("chat-b", [1, 0.4]),
      embedding("chat-c", [0, 1]),
    ]);
    await loadWorker();

    send({ type: "findSimilar", requestId: "sim-orphan", chatId: "chat-target", limit: 3 });

    const reply = await replyTo("sim-orphan");
    expect((reply.neighbours as Array<{ chatId: string }>).map((n) => n.chatId)).toEqual([
      "chat-a",
      "chat-b",
      "chat-c",
    ]);
  });

  it("answers null, not an empty list, for a chat with no stored embedding", async () => {
    await seedEmbeddings(3);
    await loadWorker();

    send({
      type: "findSimilar",
      requestId: "sim-none",
      chatId: "chat-missing",
      limit: 5,
    });

    const reply = await replyTo("sim-none");
    expect(reply.type).toBe("similarResult");
    expect(reply.neighbours).toBeNull();
  });
});
