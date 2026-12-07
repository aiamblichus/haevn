import { sendWorkerRequest } from "../../utils/workerApi";
import type { ChatSimilarity } from "../compute/nearestNeighbours";
import type { ConstellationLayoutParams, ConstellationLayoutResult } from "../core/types";

/**
 * Ask the starmap worker for a layout. Only the parameters go out: the worker reads the
 * embeddings from IndexedDB itself, and only the points come back (HVN-93).
 */
export async function computeLayoutInWorker(args: {
  params: ConstellationLayoutParams;
}): Promise<ConstellationLayoutResult> {
  const requestId = `starmap_${Date.now()}_${Math.random()}`;
  const response = await sendWorkerRequest(
    "starmap",
    {
      type: "computeLayout",
      requestId,
      params: args.params,
    },
    { expectResponse: true, timeout: 60000 },
  );

  if (!response || response.type !== "layoutResult") {
    throw new Error("Starmap worker did not return a layout result");
  }

  return {
    points: response.points,
    bounds: response.bounds,
    stats: response.stats,
  };
}

/**
 * Ask the starmap worker for the chats nearest to one chat (HVN-196). The worker reads the stored
 * vectors itself; the answer is the ids and scores, or null when the chat has no embedding.
 */
export async function findSimilarInWorker(args: {
  chatId: string;
  limit: number;
  excludeChatIds: string[];
}): Promise<ChatSimilarity[] | null> {
  const requestId = `similar_${Date.now()}_${Math.random()}`;
  const response = await sendWorkerRequest(
    "starmap",
    {
      type: "findSimilar",
      requestId,
      chatId: args.chatId,
      limit: args.limit,
      excludeChatIds: args.excludeChatIds,
    },
    { expectResponse: true, timeout: 60000 },
  );

  if (!response || response.type !== "similarResult") {
    throw new Error("Starmap worker did not return a similarity result");
  }

  return response.neighbours;
}
