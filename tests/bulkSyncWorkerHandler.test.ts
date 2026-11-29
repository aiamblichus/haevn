import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncRunId } from "../src/background/bulkSync/runId";
import {
  addPendingHandoff,
  clearPendingHandoffs,
} from "../src/background/bulkSync/pendingHandoffs";
import type { BulkSyncState } from "../src/background/bulkSync/types";
import { handleWorkerMessage } from "../src/background/bulkSync/workerHandler";
import { setBulkSyncState } from "../src/background/state";
import type { BulkSyncWorkerResponse } from "../src/types/workerMessages";
import { log } from "../src/utils/logger";

// HVN-162: a Claude chat with no text is skipped on purpose (HVN-148). The worker saves nothing for
// it and reports success, and the worker's own log line never leaves the worker. The handler's line
// for that report is the only place `haevn logs` can show the skip, so it is a WARN, not an INFO
// that reads like a saved chat.

const STARTED = 1_700_000_000_000;
const RUN_ID = syncRunId({ startedAt: STARTED });

// A run of two chats, one of them handed over: the worker's report settles it, and the run goes on.
function run(): BulkSyncState {
  return {
    status: "running",
    provider: "claude",
    tabId: 0,
    extractionTabId: null,
    chatIds: ["chat-1", "chat-2"],
    total: 2,
    currentIndex: 1,
    isCancelled: false,
    failedSyncs: [],
    skippedCount: 0,
    platformName: "claude",
    overwriteExisting: false,
    startedAt: STARTED,
    lastProgressAt: STARTED,
    processedChatIds: ["chat-1"],
  };
}

// The sync tick hands a chat to the worker (a pending hand-off), then the worker reports on it.
async function handOverAndReport(chatId: string, savedIds: string[] | undefined): Promise<void> {
  await addPendingHandoff(chatId);
  const report: BulkSyncWorkerResponse = {
    type: "progress",
    chatId,
    runId: RUN_ID,
    success: true,
    savedIds,
    processed: 1,
    failed: 0,
    skipped: 0,
  };
  await handleWorkerMessage(report);
}

let warn: ReturnType<typeof vi.spyOn>;
let info: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  warn = vi.spyOn(log, "warn").mockImplementation(() => {});
  info = vi.spyOn(log, "info").mockImplementation(() => {});
  await setBulkSyncState(run());
});

afterEach(async () => {
  vi.restoreAllMocks();
  await clearPendingHandoffs();
  await setBulkSyncState(null);
});

describe("a successful worker report for a chat the worker saved nothing for (HVN-162)", () => {
  it("logs a WARN that names the chat, and no INFO line that reads as a saved chat", async () => {
    await handOverAndReport("chat-1", []);

    expect(warn).toHaveBeenCalledWith(
      "[BulkSync] Worker saved nothing for chat chat-1 (a Claude chat with no text is skipped on purpose)",
    );
    expect(info).not.toHaveBeenCalledWith("[BulkSync] Worker processed chat chat-1 successfully");
  });
});

describe("a successful worker report for a chat the worker saved (HVN-162)", () => {
  it("logs the INFO line as before, and no WARN", async () => {
    await handOverAndReport("chat-2", ["x"]);

    expect(info).toHaveBeenCalledWith("[BulkSync] Worker processed chat chat-2 successfully");
    expect(warn).not.toHaveBeenCalled();
  });
});
