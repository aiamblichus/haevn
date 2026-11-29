import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleQueueMissingMetadata,
  handleRebuildAllMetadata,
  handleRebuildAllStarmapEmbeddings,
  handleSetMetadataAIConfig,
} from "../src/background/handlers/metadataHandlers";
import type { Chat } from "../src/model/haevn_model";
import { getDB } from "../src/services/db";
import {
  EMBEDDING_PROCESS_ALARM,
  METADATA_PROCESS_ALARM,
  processQueueTick,
} from "../src/services/metadataService";
import {
  getMetadataAIConfig,
  setMetadataAIConfig,
  setStarmapConfig,
} from "../src/services/settingsService";

vi.mock("../src/utils/logger", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// "Queue existing chats without metadata" (HVN-193): the chats are queued, and the queue is
// processed only while a processing alarm is set. The alarm is what these tests look for.

const META_URL = "https://meta.test/v1";

type Reply = { success: boolean; data?: { queued: number }; error?: string };

async function reply(run: (sendResponse: (r: Reply) => void) => Promise<void>): Promise<Reply> {
  const sendResponse = vi.fn();
  await run(sendResponse);
  return sendResponse.mock.calls[0]?.[0] as Reply;
}

function buildChat(id: string): Chat {
  return {
    id,
    source: "test",
    sourceId: `src-${id}`,
    title: `Chat ${id}`,
    models: ["test-model"],
    system: undefined,
    params: {},
    currentId: "",
    messages: {},
    tags: [],
    timestamp: 1704067200000,
    files: [],
    lastSyncedTimestamp: 0,
    providerLastModifiedTimestamp: undefined,
    checksum: "",
    syncStatus: "synced",
    lastSyncAttemptMessage: undefined,
    // The index the queue reads live chats by
    deleted: 0,
  } as Chat;
}

function processAlarmsCreated(create: { mock: { calls: unknown[][] } }): number {
  return create.mock.calls.filter((call) => call[0] === METADATA_PROCESS_ALARM).length;
}

beforeEach(async () => {
  vi.clearAllMocks();
  const db = getDB();
  await Promise.all([
    db.metadataQueue.clear(),
    db.embeddingQueue.clear(),
    db.chatEmbeddings.clear(),
    db.chats.clear(),
    db.chatMetadata.clear(),
  ]);
  await db.chats.bulkPut([buildChat("chat-1"), buildChat("chat-2"), buildChat("chat-3")]);
  await setMetadataAIConfig({
    enabled: true,
    url: META_URL,
    model: "meta-a",
    categories: [],
    extraRequestParams: {},
    indexMissing: false,
  });
  await setStarmapConfig({
    enabled: false,
    embeddingsEnabled: false,
    embeddingUrl: "",
    embeddingModel: "",
    autoEmbedOnMetadataChange: true,
    umapSeed: 42,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Queue existing chats without metadata starts the queue (HVN-193)", () => {
  it("the queue message queues the chats and sets the processing alarm", async () => {
    const create = vi.spyOn(chrome.alarms, "create");

    const res = await reply((send) =>
      handleQueueMissingMetadata({ action: "queueMissingMetadata" }, send),
    );

    expect(res).toEqual({ success: true, data: { queued: 3 } });
    expect(await getDB().metadataQueue.count()).toBe(3);
    expect(create).toHaveBeenCalledWith(
      METADATA_PROCESS_ALARM,
      expect.objectContaining({ delayInMinutes: 0.1 }),
    );
  });

  it("sets the alarm when the chats are already queued, as when the save of the box came first", async () => {
    await getDB().metadataQueue.bulkPut(
      ["chat-1", "chat-2", "chat-3"].map((chatId) => ({
        chatId,
        status: "pending" as const,
        retries: 0,
        addedAt: 1000,
      })),
    );
    const create = vi.spyOn(chrome.alarms, "create");

    const res = await reply((send) =>
      handleQueueMissingMetadata({ action: "queueMissingMetadata" }, send),
    );

    expect(res.data?.queued).toBe(0);
    expect(processAlarmsCreated(create)).toBe(1);
  });

  it("saving the setting with the box ticked queues the chats and sets the processing alarm", async () => {
    const create = vi.spyOn(chrome.alarms, "create");

    const res = await reply((send) =>
      handleSetMetadataAIConfig(
        { action: "setMetadataAIConfig", config: { indexMissing: true } } as Parameters<
          typeof handleSetMetadataAIConfig
        >[0],
        send,
      ),
    );

    expect(res.success).toBe(true);
    expect((await getMetadataAIConfig()).indexMissing).toBe(true);
    expect(await getDB().metadataQueue.count()).toBe(3);
    expect(processAlarmsCreated(create)).toBeGreaterThan(0);
  });

  it("rebuilding all metadata sets the processing alarm", async () => {
    const create = vi.spyOn(chrome.alarms, "create");

    const res = await reply((send) =>
      handleRebuildAllMetadata({ action: "rebuildAllMetadata" }, send),
    );

    expect(res.data?.queued).toBe(3);
    expect(processAlarmsCreated(create)).toBe(1);
  });

  it("a tick on the queued chats sends the first one to the endpoint", async () => {
    // Restored with the other spies; `vi.unstubAllGlobals` would also remove the chrome stub
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response("{}", { status: 500 }));
    await reply((send) => handleQueueMissingMetadata({ action: "queueMissingMetadata" }, send));

    await processQueueTick();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(META_URL);
  });

  it("sets no alarm while AI metadata is off: nothing would process the queue", async () => {
    await setMetadataAIConfig({ enabled: false });
    const create = vi.spyOn(chrome.alarms, "create");

    await reply((send) => handleQueueMissingMetadata({ action: "queueMissingMetadata" }, send));

    expect(processAlarmsCreated(create)).toBe(0);
  });
});

describe("the embeddings button's counterpart", () => {
  it("Rebuild embeddings already sets the embedding alarm when it queues chats", async () => {
    await setStarmapConfig({
      enabled: true,
      embeddingsEnabled: true,
      embeddingUrl: "https://embed.test/v1",
      embeddingModel: "embed-a",
    });
    await getDB().chatMetadata.put({
      chatId: "chat-1",
      title: "T",
      description: "D",
      synopsis: "S",
      categories: [],
      keywords: [],
      source: "ai",
      updatedAt: 1,
    });
    const create = vi.spyOn(chrome.alarms, "create");

    const res = await reply((send) =>
      handleRebuildAllStarmapEmbeddings({ action: "rebuildAllStarmapEmbeddings" }, send),
    );

    expect(res.data?.queued).toBe(1);
    expect(create).toHaveBeenCalledWith(
      EMBEDDING_PROCESS_ALARM,
      expect.objectContaining({ delayInMinutes: 0.1 }),
    );
  });
});
