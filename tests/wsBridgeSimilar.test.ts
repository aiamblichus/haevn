import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// HVN-196: the `similar` action as the daemon forwards it. The bridge, the service and the database
// are real (Dexie on fake-indexeddb); the daemon is a fake socket, and the starmap worker is a stub
// that answers with the neighbours it is given.

const getCliSettings = vi.hoisted(() => vi.fn());
const getStarmapConfig = vi.hoisted(() => vi.fn());
const findSimilarInWorker = vi.hoisted(() => vi.fn());

vi.mock("../src/services/settingsService", () => ({
  getCliSettings,
  getMetadataAIConfig: vi.fn(),
  getStarmapConfig,
}));
vi.mock("../src/constellation/runtime/workerClient", () => ({
  computeLayoutInWorker: vi.fn(),
  findSimilarInWorker,
}));
vi.mock("../src/services/syncService", () => ({ SyncService: {} }));
vi.mock("../src/services/cacheService", () => ({ CacheService: {} }));
vi.mock("../src/background/handlers/galleryHandlers", () => ({
  handleGenerateThumbnails: vi.fn(async () => {}),
}));
vi.mock("../src/background/utils/chatSyncUtils", () => ({ broadcastChatSynced: vi.fn() }));
vi.mock("../src/utils/logger", () => ({
  log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];

  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }

  close(): void {
    this.readyState = 3;
  }

  receive(frame: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

/** The bridge connected to a fake daemon: `ask` sends one request and returns its answer frame. */
async function connectedBridge(): Promise<{
  ask: (request: Record<string, unknown>) => Promise<Record<string, unknown>>;
}> {
  vi.resetModules();
  const storage = await import("../src/storage");
  storage.setStorageAdapter(new storage.MemoryStorageAdapter());
  const bridge = await import("../src/background/wsBridge");
  await bridge.applyWsBridgeSettings();
  const socket = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  socket.readyState = FakeWebSocket.OPEN;
  socket.onopen?.();
  socket.receive({ type: "authOk" });

  let next = 0;
  return {
    async ask(request) {
      const id = `r${++next}`;
      socket.receive({ id, ...request });
      await vi.waitFor(() => expect(socket.sent.some((f) => f.id === id)).toBe(true));
      return socket.sent.find((f) => f.id === id) as Record<string, unknown>;
    },
  };
}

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

beforeEach(async () => {
  FakeWebSocket.instances = [];
  getCliSettings.mockReset();
  getCliSettings.mockResolvedValue({ enabled: true, port: 5517, apiKey: "secret-key" });
  getStarmapConfig.mockReset();
  getStarmapConfig.mockResolvedValue({ embeddingsEnabled: true });
  findSimilarInWorker.mockReset();
  findSimilarInWorker.mockResolvedValue([]);
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal("chrome", {
    alarms: { create: vi.fn(), clear: vi.fn(async () => true) },
    storage: {
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    },
    runtime: { getManifest: () => ({ version: "9.9.9-test" }) },
  });
  const { getDB } = await import("../src/services/db");
  await Promise.all(getDB().tables.map((table) => table.clear()));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("similar over the bridge (HVN-196)", () => {
  it("answers the chats nearest to the one asked about, with the limit defaulting to 10", async () => {
    const { getDB } = await import("../src/services/db");
    await getDB().chats.bulkPut([chatRow("chat-t"), chatRow("chat-a", { source: "chatgpt" })]);
    await getDB().chatMetadata.put({
      chatId: "chat-a",
      title: "Meta A",
      description: "",
      synopsis: "",
      categories: ["cooking"],
      keywords: [],
      source: "ai",
      updatedAt: 1,
    });
    findSimilarInWorker.mockResolvedValue([{ chatId: "chat-a", score: 0.8 }]);
    const bridge = await connectedBridge();

    const frame = await bridge.ask({ action: "similar", chatId: "chat-t" });

    expect(findSimilarInWorker).toHaveBeenCalledWith(expect.objectContaining({ limit: 10 }));
    expect(frame).toEqual({
      id: "r1",
      success: true,
      data: [
        {
          chatId: "chat-a",
          score: 0.8,
          title: "Meta A",
          platform: "chatgpt",
          date: 1000,
          categories: ["cooking"],
        },
      ],
    });
  });

  it("passes options.limit on to the worker", async () => {
    const { getDB } = await import("../src/services/db");
    await getDB().chats.bulkPut([chatRow("chat-t")]);
    const bridge = await connectedBridge();

    await bridge.ask({ action: "similar", chatId: "chat-t", options: { limit: 3 } });

    expect(findSimilarInWorker).toHaveBeenCalledWith(expect.objectContaining({ limit: 3 }));
  });

  it("answers a chat with no embedding as a coded error that says why", async () => {
    const { getDB } = await import("../src/services/db");
    await getDB().chats.bulkPut([chatRow("chat-t")]);
    findSimilarInWorker.mockResolvedValue(null);
    const bridge = await connectedBridge();

    const frame = await bridge.ask({ action: "similar", chatId: "chat-t" });

    expect(frame).toMatchObject({ success: false, code: "NO_METADATA" });
    expect(String(frame.error)).toContain("no metadata yet");
  });

  it("answers a deleted or unknown chat, and a bad limit, as coded errors", async () => {
    const { getDB } = await import("../src/services/db");
    await getDB().chats.bulkPut([chatRow("chat-t"), chatRow("chat-gone", { deleted: 1 })]);
    const bridge = await connectedBridge();

    expect(await bridge.ask({ action: "similar", chatId: "chat-gone" })).toMatchObject({
      success: false,
      code: "NOT_FOUND",
    });
    expect(
      await bridge.ask({ action: "similar", chatId: "chat-t", options: { limit: 0 } }),
    ).toMatchObject({
      success: false,
      code: "BAD_REQUEST",
    });
    expect(await bridge.ask({ action: "similar", chatId: "" })).toMatchObject({
      success: false,
      code: "BAD_REQUEST",
    });
    expect(findSimilarInWorker).not.toHaveBeenCalled();
  });
});
