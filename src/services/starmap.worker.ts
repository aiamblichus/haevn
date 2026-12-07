import { nearestNeighbours } from "../constellation/compute/nearestNeighbours";
import { computeConstellationLayout } from "../constellation/compute/projectAndCluster";
import {
  EMBEDDING_READ_BATCH,
  readEmbeddingVectors,
  sameEmbeddingSpace,
} from "../constellation/persistence/embeddingReader";
import type { StarmapWorkerMessage, StarmapWorkerResponse } from "../types/workerMessages";
import { log } from "../utils/logger";
import { getDB } from "./db";

self.onmessage = async (event: MessageEvent<StarmapWorkerMessage>) => {
  const msg = event.data;

  try {
    switch (msg.type) {
      case "ping": {
        self.postMessage({
          type: "pong",
          requestId: msg.requestId,
        } as StarmapWorkerResponse);
        return;
      }

      case "findSimilar": {
        // As for the layout, the vectors are read here and never cross a message (HVN-196). Only
        // rows in the target's embedding space are read into the comparison.
        const db = getDB();
        const target = await db.chatEmbeddings.get(msg.chatId);
        if (!target) {
          self.postMessage({
            type: "similarResult",
            requestId: msg.requestId,
            neighbours: null,
          } as StarmapWorkerResponse);
          return;
        }
        // Only vectors of chats still in the archive compete for the limit: a vector whose chat is
        // soft-deleted or gone is not listed and takes no place in the cut (HVN-196)
        const live = new Set((await db.chats.where("deleted").equals(0).primaryKeys()) as string[]);
        const vectors = await readEmbeddingVectors(
          db.chatEmbeddings,
          EMBEDDING_READ_BATCH,
          (row) => live.has(row.chatId) && sameEmbeddingSpace(target, row),
        );
        const neighbours = nearestNeighbours(
          { chatId: target.chatId, vector: target.vector },
          vectors,
          msg.limit,
        );
        self.postMessage({
          type: "similarResult",
          requestId: msg.requestId,
          neighbours,
        } as StarmapWorkerResponse);
        return;
      }

      case "computeLayout": {
        // The vectors never cross a message: they are read here, in batches (HVN-93)
        const readStartedAt = Date.now();
        const vectors = await readEmbeddingVectors(getDB().chatEmbeddings);
        log.debug(
          `[StarmapWorker] read ${vectors.length} embeddings in ${Date.now() - readStartedAt} ms`,
        );
        const result = computeConstellationLayout(vectors, msg.params);
        self.postMessage({
          type: "layoutResult",
          requestId: msg.requestId,
          points: result.points,
          bounds: result.bounds,
          stats: result.stats,
        } as StarmapWorkerResponse);
        return;
      }

      default: {
        const exhaustiveCheck: never = msg;
        self.postMessage({
          type: "error",
          error: `Unknown message type: ${String(exhaustiveCheck)}`,
        } as StarmapWorkerResponse);
      }
    }
  } catch (error) {
    log.error("[StarmapWorker] Error handling message", error);
    self.postMessage({
      type: "error",
      error: error instanceof Error ? error.message : String(error),
      requestId: "requestId" in msg ? msg.requestId : undefined,
    } as StarmapWorkerResponse);
  }
};
