import { ChatRepository } from "../../services/chatRepository";
import * as MetadataRepository from "../../services/metadataRepository";
import { findSimilarChats, SimilarChatsError } from "../../services/starmapService";
import type {
  BackgroundRequest,
  BackgroundResponse,
  FindSimilarChatsResponse,
  SimilarChatListItem,
  SimilarChatTarget,
} from "../../types/messaging";
import { log } from "../../utils/logger";

/** How many neighbours the archive lists, in pages; ranking them all is cheap (HVN-196). */
export const SIMILAR_LIST_LIMIT = 100;

/** Whether the archive holds any embedding: the archive and the viewer offer Similar only then. */
export async function handleCountEmbeddings(
  _message: Extract<BackgroundRequest, { action: "countEmbeddings" }>,
  sendResponse: (response: BackgroundResponse) => void,
): Promise<void> {
  try {
    sendResponse({ success: true, count: await MetadataRepository.countEmbeddings() });
  } catch (err) {
    log.error("[SimilarHandlers] countEmbeddings failed", err);
    sendResponse({ success: false, error: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * The archive's similar-chats list: `findSimilarChats`, the one operation the CLI uses too, with
 * each neighbour as an archive row. Nothing is sent to an endpoint. A refusal carries the
 * service's code explicitly, and names the chat asked about when it exists.
 */
export async function handleFindSimilarChats(
  message: Extract<BackgroundRequest, { action: "findSimilarChats" }>,
  sendResponse: (response: FindSimilarChatsResponse) => void,
): Promise<void> {
  let chat: SimilarChatTarget | undefined;
  try {
    chat = await targetOf(message.chatId);
    const similar = await findSimilarChats(message.chatId, message.limit ?? SIMILAR_LIST_LIMIT);
    // The service answers NOT_FOUND first; this is a chat deleted between the two reads
    if (!chat) throw new SimilarChatsError("NOT_FOUND", `Chat not found: ${message.chatId}`);
    const rows = await ChatRepository.getChatRows(similar.map((s) => s.chatId));
    const items: SimilarChatListItem[] = [];
    similar.forEach((neighbour, i) => {
      const row = rows[i];
      if (!row || row.deleted) return; // deleted between the two reads
      items.push({
        id: neighbour.chatId,
        source: row.source,
        title: row.title,
        metaTitle: neighbour.title !== row.title ? neighbour.title : undefined,
        sourceId: row.sourceId,
        lastSyncedTimestamp: row.lastSyncedTimestamp,
        providerLastModifiedTimestamp: row.providerLastModifiedTimestamp,
        syncStatus: row.syncStatus,
        params: rowParams(row.params),
        score: neighbour.score,
      });
    });
    sendResponse({ success: true, chat, similar: items });
  } catch (err) {
    if (err instanceof SimilarChatsError) {
      sendResponse({ success: false, error: err.message, errorCode: err.code, chat });
      return;
    }
    log.error("[SimilarHandlers] findSimilarChats failed", err);
    sendResponse({
      success: false,
      error: err instanceof Error ? err.message : String(err),
      errorCode: "INTERNAL",
      chat,
    });
  }
}

async function targetOf(chatId: string): Promise<SimilarChatTarget | undefined> {
  const [row, meta] = await Promise.all([
    ChatRepository.getChatRow(chatId),
    MetadataRepository.get(chatId),
  ]);
  if (!row || row.deleted) return undefined;
  return { id: chatId, source: row.source, title: meta?.title || row.title };
}

/** The two params a row reads. A fragment's params hold its whole text, which the list needs not. */
function rowParams(
  params: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!params) return undefined;
  const kept: Record<string, unknown> = {};
  if (params.openwebui_origin !== undefined) kept.openwebui_origin = params.openwebui_origin;
  if (params.roughDate !== undefined) kept.roughDate = params.roughDate;
  return Object.keys(kept).length > 0 ? kept : undefined;
}
