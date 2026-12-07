import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeLayoutInWorker,
  findSimilarInWorker,
} from "../src/constellation/runtime/workerClient";
import type { Chat } from "../src/model/haevn_model";
import type { ChatEmbeddingRecord } from "../src/services/db";
import { getDB } from "../src/services/db";
import { setMetadataAIConfig, setStarmapConfig } from "../src/services/settingsService";
import {
  computeStarmapLayoutFromEmbeddings,
  findSimilarChats,
  SimilarChatsError,
} from "../src/services/starmapService";

vi.mock("../src/constellation/runtime/workerClient", () => ({
  computeLayoutInWorker: vi.fn(),
  findSimilarInWorker: vi.fn(),
}));
vi.mock("../src/utils/logger", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const EMPTY_LAYOUT = {
  points: [],
  bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 },
  stats: { pointCount: 0, clusterCount: 0, durationMs: 0, projection: "umap" as const },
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

beforeEach(async () => {
  await getDB().chatEmbeddings.clear();
  vi.mocked(computeLayoutInWorker).mockReset();
  vi.mocked(computeLayoutInWorker).mockResolvedValue(EMPTY_LAYOUT);
});

describe("computeStarmapLayoutFromEmbeddings (HVN-27)", () => {
  it("returns an empty layout, without calling the worker, when no chat has an embedding", async () => {
    const layout = await computeStarmapLayoutFromEmbeddings();

    expect(layout.points).toEqual([]);
    expect(computeLayoutInWorker).not.toHaveBeenCalled();
  });

  it("asks the worker for the layout with the settings only: the vectors stay in IndexedDB", async () => {
    await setStarmapConfig({
      umapNeighbors: 9,
      umapMinDist: 0.3,
      umapSeed: 5,
      clusterMode: "manual",
      clusterK: 4,
    });
    await getDB().chatEmbeddings.bulkPut([
      embedding("chat-b", [0.1, 0.2]),
      embedding("chat-a", [0.3, 0.4]),
    ]);

    await computeStarmapLayoutFromEmbeddings();

    expect(computeLayoutInWorker).toHaveBeenCalledTimes(1);
    expect(computeLayoutInWorker).toHaveBeenCalledWith({
      params: {
        umapNeighbors: 9,
        umapMinDist: 0.3,
        umapSeed: 5,
        clusterMode: "manual",
        clusterK: 4,
      },
    });
  });

  it("lets paramsOverride change only the parameters it names", async () => {
    await setStarmapConfig({
      umapNeighbors: 9,
      umapMinDist: 0.3,
      umapSeed: 5,
      clusterMode: "manual",
      clusterK: 4,
    });
    await getDB().chatEmbeddings.put(embedding("chat-a", [0.3, 0.4]));

    await computeStarmapLayoutFromEmbeddings({ paramsOverride: { umapSeed: 99 } });

    expect(computeLayoutInWorker).toHaveBeenCalledWith(
      expect.objectContaining({
        params: {
          umapNeighbors: 9,
          umapMinDist: 0.3,
          umapSeed: 99,
          clusterMode: "manual",
          clusterK: 4,
        },
      }),
    );
  });
});

function buildChat(id: string, overrides: Partial<Chat> = {}): Chat {
  return {
    id,
    source: "claude",
    sourceId: `src-${id}`,
    title: `Chat ${id}`,
    models: [],
    system: undefined,
    params: {},
    currentId: "",
    messages: {},
    tags: [],
    timestamp: 1704067200000,
    files: [],
    lastSyncedTimestamp: 1000,
    providerLastModifiedTimestamp: undefined,
    checksum: "",
    syncStatus: "synced",
    lastSyncAttemptMessage: undefined,
    deleted: 0,
    ...overrides,
  };
}

/** The Starmap settings and AI metadata switch under which the embedding queue makes embeddings. */
const WORKING_QUEUE = {
  enabled: true,
  embeddingsEnabled: true,
  embeddingUrl: "http://localhost:11434/v1",
  embeddingModel: "nomic-embed-text",
};

describe("findSimilarChats (HVN-196)", () => {
  beforeEach(async () => {
    const db = getDB();
    await Promise.all([db.chats.clear(), db.chatMetadata.clear()]);
    vi.mocked(findSimilarInWorker).mockReset();
    vi.mocked(findSimilarInWorker).mockResolvedValue([]);
    await setMetadataAIConfig({ enabled: false });
    await setStarmapConfig({ ...WORKING_QUEUE, embeddingsEnabled: false });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("answers the worker's chats with the metadata title when there is one, else the chat's own", async () => {
    await getDB().chats.bulkPut([
      buildChat("chat-t"),
      buildChat("chat-a", { source: "claude", lastSyncedTimestamp: 2000 }),
      buildChat("chat-b", { source: "chatgpt", title: "Chat B", lastSyncedTimestamp: 3000 }),
    ]);
    await getDB().chatMetadata.put({
      chatId: "chat-a",
      title: "Meta A",
      description: "",
      synopsis: "",
      categories: ["x"],
      keywords: [],
      source: "manual",
      updatedAt: 1,
    });
    vi.mocked(findSimilarInWorker).mockResolvedValue([
      { chatId: "chat-a", score: 0.9 },
      { chatId: "chat-b", score: 0.5 },
    ]);

    const similar = await findSimilarChats("chat-t", 10);

    expect(similar).toEqual([
      {
        chatId: "chat-a",
        score: 0.9,
        title: "Meta A",
        platform: "claude",
        date: 2000,
        categories: ["x"],
      },
      {
        chatId: "chat-b",
        score: 0.5,
        title: "Chat B",
        platform: "chatgpt",
        date: 3000,
        categories: [],
      },
    ]);
  });

  it("asks the worker for the chat and the limit; the worker leaves the soft-deleted chats out", async () => {
    await getDB().chats.bulkPut([buildChat("chat-t"), buildChat("chat-gone", { deleted: 1 })]);

    await findSimilarChats("chat-t", 4);

    expect(findSimilarInWorker).toHaveBeenCalledWith({ chatId: "chat-t", limit: 4 });
  });

  it("dates a chat by the provider's last change, else by its last sync, and carries a rough label", async () => {
    await getDB().chats.bulkPut([
      buildChat("chat-t"),
      buildChat("chat-changed", { providerLastModifiedTimestamp: 5000, lastSyncedTimestamp: 9000 }),
      buildChat("chat-rough", {
        lastSyncedTimestamp: 7000,
        params: {
          roughDate: {
            text: "2024",
            precision: "year",
            approximate: false,
            from: Date.UTC(2024, 0, 1),
            to: Date.UTC(2025, 0, 1),
          },
        },
      }),
    ]);
    vi.mocked(findSimilarInWorker).mockResolvedValue([
      { chatId: "chat-changed", score: 0.9 },
      { chatId: "chat-rough", score: 0.5 },
    ]);

    const similar = await findSimilarChats("chat-t", 10);

    expect(similar[0]).toMatchObject({ chatId: "chat-changed", date: 5000 });
    expect(similar[0]).not.toHaveProperty("dateLabel");
    expect(similar[1]).toMatchObject({ chatId: "chat-rough", date: 7000 });
    expect(similar[1].dateLabel).toContain("2024");
  });

  it("defaults to 10 chats", async () => {
    await getDB().chats.bulkPut([buildChat("chat-t")]);

    await findSimilarChats("chat-t");

    expect(findSimilarInWorker).toHaveBeenCalledWith(expect.objectContaining({ limit: 10 }));
  });

  it("refuses an unknown or a soft-deleted chat as NOT_FOUND, without asking the worker", async () => {
    await getDB().chats.bulkPut([buildChat("chat-gone", { deleted: 1, deletedAt: Date.now() })]);

    await expect(findSimilarChats("chat-gone")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(findSimilarChats("chat-nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(findSimilarInWorker).not.toHaveBeenCalled();
  });

  it.each([
    [0],
    [-1],
    [1.5],
  ])("refuses a limit of %s as BAD_REQUEST, without asking the worker", async (limit) => {
    await getDB().chats.bulkPut([buildChat("chat-t")]);

    const attempt = findSimilarChats("chat-t", limit);

    await expect(attempt).rejects.toBeInstanceOf(SimilarChatsError);
    await expect(attempt).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(findSimilarInWorker).not.toHaveBeenCalled();
  });

  it("says why a chat has no embedding, in the order a user must fix it", async () => {
    await getDB().chats.bulkPut([
      buildChat("chat-no-metadata"),
      buildChat("chat-switched-off"),
      buildChat("chat-not-yet"),
    ]);
    await getDB().chatMetadata.bulkPut([
      {
        chatId: "chat-switched-off",
        title: "T",
        description: "",
        synopsis: "",
        categories: [],
        keywords: [],
        source: "manual",
        updatedAt: 1,
      },
      {
        chatId: "chat-not-yet",
        title: "T",
        description: "",
        synopsis: "",
        categories: [],
        keywords: [],
        source: "ai",
        updatedAt: 1,
      },
    ]);
    vi.mocked(findSimilarInWorker).mockResolvedValue(null);

    await expect(findSimilarChats("chat-no-metadata")).rejects.toMatchObject({
      code: "NO_METADATA",
    });

    // With the queue able to run, a chat that has metadata but no embedding is waiting for it
    await setMetadataAIConfig({ enabled: true });
    await setStarmapConfig(WORKING_QUEUE);
    await expect(findSimilarChats("chat-not-yet")).rejects.toMatchObject({ code: "NO_EMBEDDING" });
  });

  it.each([
    ["AI metadata generation off", { metadata: { enabled: false }, starmap: {} }],
    ["Starmap off, embeddings still true", { metadata: {}, starmap: { enabled: false } }],
    ["embeddings generation off", { metadata: {}, starmap: { embeddingsEnabled: false } }],
    ["no Embedding API URL", { metadata: {}, starmap: { embeddingUrl: "" } }],
    ["no Embedding Model", { metadata: {}, starmap: { embeddingModel: "  " } }],
  ])("says embeddings are not being made when %s", async (_label, settings) => {
    await getDB().chats.bulkPut([buildChat("chat-meta")]);
    await getDB().chatMetadata.put({
      chatId: "chat-meta",
      title: "T",
      description: "",
      synopsis: "",
      categories: [],
      keywords: [],
      source: "manual",
      updatedAt: 1,
    });
    vi.mocked(findSimilarInWorker).mockResolvedValue(null);
    await setMetadataAIConfig({ enabled: true, ...settings.metadata });
    await setStarmapConfig({ ...WORKING_QUEUE, ...settings.starmap });

    await expect(findSimilarChats("chat-meta")).rejects.toMatchObject({ code: "EMBEDDINGS_OFF" });
  });

  it("works from the stored vectors when embeddings are switched off since they were made", async () => {
    await getDB().chats.bulkPut([buildChat("chat-t"), buildChat("chat-a")]);
    vi.mocked(findSimilarInWorker).mockResolvedValue([{ chatId: "chat-a", score: 0.7 }]);

    const similar = await findSimilarChats("chat-t", 10);

    expect(similar.map((s) => s.chatId)).toEqual(["chat-a"]);
  });

  it("answers an empty list when no other chat shares the target's model", async () => {
    await getDB().chats.bulkPut([buildChat("chat-t")]);

    expect(await findSimilarChats("chat-t", 10)).toEqual([]);
  });

  it("makes no request to any endpoint", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await getDB().chats.bulkPut([buildChat("chat-t"), buildChat("chat-a")]);
    vi.mocked(findSimilarInWorker).mockResolvedValue([{ chatId: "chat-a", score: 0.7 }]);

    await findSimilarChats("chat-t", 10);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
