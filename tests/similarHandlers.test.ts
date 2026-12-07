import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FindSimilarChatsResponse } from "../src/types/messaging";

// HVN-196: the archive's similar-chats messages. The handler, the service and the database are
// real (Dexie on fake-indexeddb); the starmap worker is a stub that answers the neighbours given.

const getStarmapConfig = vi.hoisted(() => vi.fn());
const getMetadataAIConfig = vi.hoisted(() => vi.fn());
const findSimilarInWorker = vi.hoisted(() => vi.fn());

vi.mock("../src/services/settingsService", () => ({ getMetadataAIConfig, getStarmapConfig }));
vi.mock("../src/constellation/runtime/workerClient", () => ({
  computeLayoutInWorker: vi.fn(),
  findSimilarInWorker,
}));
vi.mock("../src/utils/logger", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  handleCountEmbeddings,
  handleFindSimilarChats,
  SIMILAR_LIST_LIMIT,
} from "../src/background/handlers/similarHandlers";
import { getDB } from "../src/services/db";

function chatRow(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    source: "claude",
    sourceId: `s-${id}`,
    title: `Chat ${id}`,
    models: [],
    params: {},
    currentId: "",
    messages: {},
    tags: [],
    timestamp: 1,
    lastSyncedTimestamp: 1000,
    checksum: "sum",
    syncStatus: "synced",
    deleted: 0,
    ...overrides,
  };
}

function metadata(chatId: string, title: string) {
  return {
    chatId,
    title,
    description: "",
    synopsis: "",
    categories: [],
    keywords: [],
    source: "ai" as const,
    updatedAt: 1,
  };
}

async function ask(chatId: string, limit?: number): Promise<FindSimilarChatsResponse> {
  let answer: FindSimilarChatsResponse | undefined;
  await handleFindSimilarChats({ action: "findSimilarChats", chatId, limit }, (r) => {
    answer = r;
  });
  if (!answer) throw new Error("no response");
  return answer;
}

const fetchSpy = vi.fn();

beforeEach(async () => {
  findSimilarInWorker.mockReset();
  findSimilarInWorker.mockResolvedValue([]);
  getMetadataAIConfig.mockResolvedValue({ enabled: false });
  getStarmapConfig.mockResolvedValue({ enabled: false, embeddingsEnabled: false });
  fetchSpy.mockReset();
  vi.stubGlobal("fetch", fetchSpy);
  await Promise.all(getDB().tables.map((table) => table.clear()));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("findSimilarChats for the archive (HVN-196)", () => {
  it("answers the chat asked about and its neighbours as archive rows, closest first", async () => {
    await getDB().chats.bulkPut([
      chatRow("t"),
      chatRow("a", {
        source: "openwebui",
        params: { openwebui_origin: "http://owui", text: "a fragment's whole text" },
      }),
      chatRow("b", { source: "fragment", params: { roughDate: { year: 2020 }, text: "long" } }),
    ]);
    await getDB().chatMetadata.bulkPut([metadata("t", "Meta T"), metadata("a", "Meta A")]);
    findSimilarInWorker.mockResolvedValue([
      { chatId: "a", score: 0.9 },
      { chatId: "b", score: 0.4 },
    ]);

    const resp = await ask("t");

    expect(findSimilarInWorker).toHaveBeenCalledWith(
      expect.objectContaining({ chatId: "t", limit: SIMILAR_LIST_LIMIT }),
    );
    expect(resp).toEqual({
      success: true,
      chat: { id: "t", source: "claude", title: "Meta T" },
      similar: [
        expect.objectContaining({
          id: "a",
          source: "openwebui",
          title: "Chat a",
          metaTitle: "Meta A",
          score: 0.9,
          params: { openwebui_origin: "http://owui" },
        }),
        expect.objectContaining({
          id: "b",
          title: "Chat b",
          metaTitle: undefined,
          score: 0.4,
          params: { roughDate: { year: 2020 } },
        }),
      ],
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a chat with no metadata with its code, and still names the chat", async () => {
    await getDB().chats.bulkPut([chatRow("t")]);
    findSimilarInWorker.mockResolvedValue(null);

    const resp = await ask("t");

    expect(resp).toMatchObject({
      success: false,
      errorCode: "NO_METADATA",
      chat: { id: "t", title: "Chat t" },
    });
    expect(resp.success === false && resp.error).toContain("no metadata yet");
  });

  it("refuses with EMBEDDINGS_OFF when the chat has metadata but nothing makes embeddings", async () => {
    await getDB().chats.bulkPut([chatRow("t")]);
    await getDB().chatMetadata.put(metadata("t", "Meta T"));
    findSimilarInWorker.mockResolvedValue(null);

    const resp = await ask("t");

    expect(resp).toMatchObject({ success: false, errorCode: "EMBEDDINGS_OFF" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a deleted or unknown chat as NOT_FOUND, with no chat to name", async () => {
    await getDB().chats.bulkPut([chatRow("gone", { deleted: 1 })]);

    for (const id of ["gone", "never"]) {
      const resp = await ask(id);
      expect(resp).toMatchObject({ success: false, errorCode: "NOT_FOUND" });
      expect(resp.success === false && resp.chat).toBeUndefined();
    }
  });

  it("answers an empty list as a success, which the archive words on its own", async () => {
    await getDB().chats.bulkPut([chatRow("t")]);

    expect(await ask("t")).toMatchObject({ success: true, similar: [] });
  });

  it("codes any other failure as INTERNAL", async () => {
    await getDB().chats.bulkPut([chatRow("t")]);
    findSimilarInWorker.mockRejectedValue(new Error("worker gone"));

    expect(await ask("t")).toMatchObject({
      success: false,
      errorCode: "INTERNAL",
      error: "worker gone",
      chat: { id: "t" },
    });
  });
});

describe("countEmbeddings (HVN-196)", () => {
  it("counts the stored embeddings", async () => {
    const answers: unknown[] = [];
    await handleCountEmbeddings({ action: "countEmbeddings" }, (r) => answers.push(r));
    await getDB().chatEmbeddings.put({
      chatId: "t",
      vector: [0.1, 0.2],
      vectorDim: 2,
      model: "m",
      endpointHash: "h",
      inputFingerprint: "f",
      updatedAt: 1,
    } as never);
    await handleCountEmbeddings({ action: "countEmbeddings" }, (r) => answers.push(r));

    expect(answers).toEqual([
      { success: true, count: 0 },
      { success: true, count: 1 },
    ]);
  });
});
