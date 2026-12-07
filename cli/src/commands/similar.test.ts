import * as net from "node:net";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { loadConfig } from "../daemon/config.js";
import { type DaemonServer, startDaemon } from "../daemon/server.js";
import { FakeExtension, type FakeExtensionOptions } from "../testing/fakeExtension.js";
import { runAsTyped } from "../testing/runAsTyped";
import type { SimilarChat } from "../types";
import { consola } from "../utils/output";
import similarCommand, { formatSimilarText } from "./similar";

// The command, a real daemon and a fake extension over a real WebSocket: the request goes through
// the same path a user's `haevn similar` takes, and the fake answers with the chats it was given.

vi.mock("../daemon/config.js", () => ({
  DEFAULT_DAEMON_PORT: 5517,
  loadConfig: vi.fn(() => ({})),
}));

const KEY = "test-key";

const CHATS: SimilarChat[] = [
  {
    chatId: "chat-near",
    score: 0.91234,
    title: "Kubernetes ingress notes",
    platform: "claude",
    date: Date.parse("2026-11-20T10:00:00.000Z"),
    categories: ["infrastructure", "notes"],
  },
  {
    chatId: "chat-far",
    score: 0.2,
    title: "Sourdough",
    platform: "chatgpt",
    date: Date.parse("2026-10-01T10:00:00.000Z"),
    categories: [],
  },
];

/** An escape sequence starts with ESC; colour codes are taken out before the output is compared. */
const COLOUR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

let port: number;
let daemon: DaemonServer;
let extensions: FakeExtension[] = [];
let log: MockInstance;
let errors: MockInstance;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port: bound } = server.address() as net.AddressInfo;
      server.close(() => resolve(bound));
    });
  });
}

/** An extension connected to the daemon: the command's request reaches it, and it answers. */
async function connect(options: FakeExtensionOptions = {}): Promise<FakeExtension> {
  const extension = new FakeExtension(port, [], { key: KEY, ...options });
  extensions.push(extension);
  extension.start();
  await vi.waitFor(async () => {
    const health = (await (await fetch(`http://127.0.0.1:${port}/health`)).json()) as {
      extensionConnected: boolean;
    };
    expect(health.extensionConnected).toBe(true);
  });
  return extension;
}

/** The text the command printed, with its colours taken out. */
function printed(): string {
  return log.mock.calls.map((call) => String(call[0]).replace(COLOUR, "")).join("\n");
}

beforeEach(async () => {
  port = await freePort();
  vi.mocked(loadConfig).mockReturnValue({ port, apiKey: KEY });
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  log = vi.spyOn(consola, "log").mockImplementation(() => undefined);
  errors = vi.spyOn(consola, "error").mockImplementation(() => undefined);
  // A refusal exits; the mock stops the command there, as the process would
  vi.spyOn(process, "exit").mockImplementation((() => {
    throw new Error("process.exit");
  }) as never);
  daemon = await startDaemon({ port, apiKey: KEY });
  extensions = [];
});

afterEach(async () => {
  for (const extension of extensions) extension.stop();
  await daemon.stop();
  vi.restoreAllMocks();
});

describe("haevn similar sends the chat and the limit (HVN-196)", () => {
  it("asks for 10 chats when no --limit is given", async () => {
    const extension = await connect({ similar: CHATS });

    await runAsTyped(similarCommand, ["chat-1"]);

    expect(extension.similarRequests).toEqual([{ chatId: "chat-1", options: { limit: 10 } }]);
  });

  it("sends --limit, and -l, as the limit", async () => {
    const extension = await connect({ similar: CHATS });

    await runAsTyped(similarCommand, ["chat-1", "--limit", "4"]);
    await runAsTyped(similarCommand, ["chat-1", "-l", "3"]);

    expect(extension.similarRequests.map((r) => r.options)).toEqual([{ limit: 4 }, { limit: 3 }]);
  });

  it.each([
    ["0"],
    ["-2"],
    ["2.5"],
    ["ten"],
  ])("refuses --limit %s before any request is sent", async (limit) => {
    const extension = await connect({ similar: CHATS });

    await expect(runAsTyped(similarCommand, ["chat-1", "--limit", limit])).rejects.toThrow(
      "process.exit",
    );

    expect(extension.similarRequests).toEqual([]);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("--limit"));
  });
});

describe("haevn similar prints the chats", () => {
  it("prints each chat's id, score, title, platform and categories as text", async () => {
    await connect({ similar: CHATS });

    await runAsTyped(similarCommand, ["chat-1"]);

    const text = printed();
    expect(text).toContain("Similar to chat-1");
    expect(text).toContain("0.912");
    expect(text).toContain("chat-near");
    expect(text).toContain("Kubernetes ingress notes");
    expect(text).toContain("infrastructure, notes");
    expect(text.indexOf("chat-near")).toBeLessThan(text.indexOf("chat-far"));
  });

  it("prints the chat id and the chats as JSON with --format json", async () => {
    await connect({ similar: CHATS });

    await runAsTyped(similarCommand, ["chat-1", "--format", "json"]);

    expect(JSON.parse(printed())).toEqual({ chatId: "chat-1", chats: CHATS });
  });

  it("says why the list is empty, rather than printing nothing", async () => {
    await connect({ similar: [] });

    await runAsTyped(similarCommand, ["chat-1"]);

    expect(printed()).toContain("No other chat has an embedding made by the same model");
  });
});

describe("formatSimilarText", () => {
  it("names the chat asked about and counts the chats listed", () => {
    const text = formatSimilarText("chat-1", CHATS).replace(COLOUR, "");

    const [header, , ...rows] = text.split("\n");
    expect(header).toBe("Similar to chat-1  (2)");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("chat-near");
  });

  it("shows a rough date's label in place of the relative time", () => {
    const text = formatSimilarText("chat-1", [{ ...CHATS[1], dateLabel: "March 2024" }]).replace(
      COLOUR,
      "",
    );

    expect(text).toContain("March 2024");
    expect(text).not.toContain("ago");
  });

  it("falls back to a placeholder for a chat with no title", () => {
    const text = formatSimilarText("chat-1", [{ ...CHATS[1], title: "" }]).replace(COLOUR, "");

    expect(text).toContain("(untitled)");
  });
});
