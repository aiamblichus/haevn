import type {
  ConstellationLayoutParams,
  ConstellationLayoutResult,
} from "../constellation/core/types";
import { computeLayoutInWorker, findSimilarInWorker } from "../constellation/runtime/workerClient";
import { roughDateLabelOf } from "../model/roughDate";
import { ChatRepository } from "./chatRepository";
import { getDB } from "./db";
import * as MetadataRepository from "./metadataRepository";
import { getMetadataAIConfig, getStarmapConfig } from "./settingsService";

function configToLayoutParams(
  config: Awaited<ReturnType<typeof getStarmapConfig>>,
): ConstellationLayoutParams {
  return {
    umapNeighbors: config.umapNeighbors,
    umapMinDist: config.umapMinDist,
    umapSeed: config.umapSeed,
    clusterMode: config.clusterMode,
    clusterK: config.clusterK,
  };
}

export async function computeStarmapLayoutFromEmbeddings(args?: {
  paramsOverride?: Partial<ConstellationLayoutParams>;
}): Promise<ConstellationLayoutResult> {
  const [config, embeddingCount] = await Promise.all([
    getStarmapConfig(),
    getDB().chatEmbeddings.count(),
  ]);

  if (embeddingCount === 0) {
    return {
      points: [],
      bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 },
      stats: { pointCount: 0, clusterCount: 0, durationMs: 0, projection: "umap" },
    };
  }

  const params: ConstellationLayoutParams = {
    ...configToLayoutParams(config),
    ...(args?.paramsOverride ?? {}),
  };

  // The vectors stay in IndexedDB: the worker reads them itself (HVN-93)
  return computeLayoutInWorker({ params });
}

// ─── Similar chats (HVN-196) ───────────────────────────────────────────────────

/** One chat near the chat asked about, as the archive and the CLI show it. */
export interface SimilarChat {
  chatId: string;
  /** Cosine similarity to the chat asked about: from -1 to 1, higher is closer. */
  score: number;
  /** The metadata title when the chat has one, else the chat's own title. */
  title: string;
  platform: string;
  /**
   * The chat's own date, in milliseconds since the epoch: when the provider last changed it, else
   * when it was last synced.
   */
  date: number;
  /** For a chat that carries only a rough date (HVN-163): its label, shown in place of `date`. */
  dateLabel?: string;
  categories: string[];
}

export type SimilarChatsErrorCode =
  | "BAD_REQUEST"
  | "NOT_FOUND"
  | "NO_METADATA"
  | "EMBEDDINGS_OFF"
  | "NO_EMBEDDING";

/** A refusal with a code the bridge passes on, and a message a user can act on. */
export class SimilarChatsError extends Error {
  readonly code: SimilarChatsErrorCode;

  constructor(code: SimilarChatsErrorCode, message: string) {
    super(message);
    this.name = "SimilarChatsError";
    this.code = code;
  }
}

/** Nothing is sent to an endpoint: the answer is arithmetic on the vectors already stored. */
export async function findSimilarChats(chatId: string, limit = 10): Promise<SimilarChat[]> {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new SimilarChatsError(
      "BAD_REQUEST",
      `limit must be a whole number, 1 or more (got ${limit}).`,
    );
  }

  const target = await ChatRepository.getChatRow(chatId);
  if (!target || target.deleted) {
    throw new SimilarChatsError("NOT_FOUND", `Chat not found: ${chatId}`);
  }

  // The worker leaves out vectors of soft-deleted chats before it cuts to `limit`
  const neighbours = await findSimilarInWorker({ chatId, limit });
  if (neighbours === null) throw await noEmbeddingError(chatId);
  if (neighbours.length === 0) return [];

  const ids = neighbours.map((n) => n.chatId);
  const [rows, metadata] = await Promise.all([
    ChatRepository.getChatRows(ids),
    MetadataRepository.getMany(ids),
  ]);
  // bulkGet answers in the order asked, so the rows line up with the ids
  const rowById = new Map(ids.map((id, i) => [id, rows[i]] as const));

  const similar: SimilarChat[] = [];
  for (const neighbour of neighbours) {
    const row = rowById.get(neighbour.chatId);
    if (!row || row.deleted) continue; // deleted since the read: not answered
    const meta = metadata.get(neighbour.chatId);
    const dateLabel = roughDateLabelOf(row);
    similar.push({
      chatId: neighbour.chatId,
      score: neighbour.score,
      title: meta?.title || row.title,
      platform: row.source,
      date: row.providerLastModifiedTimestamp ?? row.lastSyncedTimestamp,
      ...(dateLabel === undefined ? {} : { dateLabel }),
      categories: meta?.categories ?? [],
    });
  }
  return similar;
}

/**
 * Why a chat has no embedding, in the order a user must fix it: its metadata, then whether the
 * queue that makes embeddings runs at all, then the queue itself. The conditions are those of the
 * queue's refresh tick (`refreshEmbeddingQueueTick`): without them nothing queues the chat.
 */
async function noEmbeddingError(chatId: string): Promise<SimilarChatsError> {
  const meta = await MetadataRepository.get(chatId);
  if (!meta || meta.source === "unset") {
    return new SimilarChatsError(
      "NO_METADATA",
      "This chat has no metadata yet, so it has no embedding. Add its metadata, by hand or with the AI, then try again.",
    );
  }
  const [metadataConfig, starmapConfig] = await Promise.all([
    getMetadataAIConfig(),
    getStarmapConfig(),
  ]);
  const queueRuns =
    metadataConfig.enabled &&
    starmapConfig.enabled &&
    starmapConfig.embeddingsEnabled &&
    starmapConfig.embeddingUrl.trim() !== "" &&
    starmapConfig.embeddingModel.trim() !== "";
  if (!queueRuns) {
    return new SimilarChatsError(
      "EMBEDDINGS_OFF",
      "Embeddings are not being made, so this chat has none stored. In Settings, check that AI metadata generation, Starmap and embeddings generation are on and that the Embedding API URL and Embedding Model are set; the chat is then queued by itself.",
    );
  }
  return new SimilarChatsError(
    "NO_EMBEDDING",
    "This chat has metadata but no embedding yet. HAEVN queues it by itself: wait for the queue, and if Settings counts unprocessable chats, choose Retry failed.",
  );
}
