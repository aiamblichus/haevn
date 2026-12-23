// src/providers/gemini/transformer.ts

import type {
  HAEVN,
  ImageResponsePart,
  ModelRequest,
  ModelResponse,
  TextPart,
  ThinkingPart,
  UserContent,
  UserPromptPart,
} from "../../model/haevn_model";
import { log } from "../../utils/logger";
import { processExternalAssets, type UrlAsset } from "../../utils/media_utils";
import type { TransformOptions } from "../interfaces";
import { stableMessageIds } from "../shared/stableIds";
import { buildMessageTree, type TreeNode } from "../shared/treeBuilder";
import type { GeminiConversationData } from "./model";

/**
 * The page's `src` for an uploaded or generated image without size parameters is a preview; the
 * same link with `=s0` is the full image (HVN-159, HVN-206). A link that already says a size
 * (such as `=s1152-rw`), or has a query, is left as it is.
 */
function fullSizeUrl(url: string): string {
  return /^https:\/\/lh3\.(?:googleusercontent|google)\.com\/gg\/[\w-]+$/.test(url)
    ? `${url}=s0`
    : url;
}

/**
 * Whether a link is kept as a link on purpose: not downloaded, not marked and not counted as a file
 * that failed. The extension sends the Google cookies only over https to three routes:
 *   - an uploaded image at `lh3.googleusercontent.com` (HVN-160),
 *   - a generated image under `lh3.google.com/gg/` (HVN-206), and
 *   - an uploaded file download at `contribution.usercontent.google.com/download` (HVN-209).
 * Every other link stays a link: redirect hops (`lh3.google.com/rd-gg/...`), avatars
 * (`lh3.google.com/a/...`, `/u/...`), non-`/download` paths on `contribution.usercontent.google.com`,
 * search thumbnails on `gstatic.com`, other googleusercontent hosts, `http:`, lookalike hosts, or a
 * value with no host. A `blob:` or `data:` link is not fetched either, but `processExternalAssets`
 * handles it (a `data:` URL is decoded, a `blob:` URL is marked), so it is not kept here.
 */
function isLinkOnly(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.protocol === "blob:" || parsed.protocol === "data:") return false;
  if (parsed.protocol !== "https:") return true;
  if (parsed.hostname === "lh3.googleusercontent.com") return false;
  if (parsed.hostname === "lh3.google.com" && parsed.pathname.startsWith("/gg/")) return false;
  if (
    parsed.hostname === "contribution.usercontent.google.com" &&
    parsed.pathname === "/download"
  ) {
    return false;
  }
  return true;
}

/**
 * Logs a link kept on a Google content host other than the allowed fetch routes (HVN-169,
 * HVN-206, HVN-209), so an upload or generated image that lands on another host or path shows in
 * the log. The host only: a signed link's path and query are private.
 */
function logOtherGoogleHost(url: string): void {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return;
  }
  if (host === "lh3.googleusercontent.com") return;
  if (
    host !== "lh3.google.com" &&
    host !== "contribution.usercontent.google.com" &&
    host !== "googleusercontent.com" &&
    !host.endsWith(".googleusercontent.com")
  ) {
    return;
  }
  log.info(
    `[Gemini Transformer] Kept a link on ${host} as a link: only lh3.googleusercontent.com, lh3.google.com generated images, and contribution.usercontent.google.com downloads are fetched`,
  );
}

export async function transformGeminiToHaevn(
  geminiData: GeminiConversationData,
  _tabId?: number,
  options?: TransformOptions,
): Promise<HAEVN.Chat> {
  // IDs are already normalized (no 'c_' prefix) when extracted from URL
  const conversationId = geminiData.conversationId;

  // Gemini's page carries no message ids, and neither its text (still streaming at the first sync,
  // reformatted when the extractor changes) nor its timestamps (invented when the page shows none)
  // hold still between syncs. What does is the turn's place in the conversation and who spoke, so
  // that names the message; the same message keeps its id, and so its media files (HVN-90).
  const messageIds: string[] = await stableMessageIds(
    conversationId,
    geminiData.messages.map((msg, position) => `${position}:${msg.role}`),
  );

  // Process files per message to enable OPFS storage with proper chatId/messageId context
  const messageFiles: Map<number, UserContent[]> = new Map();

  for (let i = 0; i < geminiData.messages.length; i++) {
    const msg = geminiData.messages[i];
    const messageId = messageIds[i];

    if (!msg.files || msg.files.length === 0) {
      messageFiles.set(i, []);
      continue;
    }

    // Map platform-specific file info to generic UrlAsset
    const assets: UrlAsset[] = msg.files.map((file) => {
      const linkOnly = isLinkOnly(file.url);
      if (linkOnly) logOtherGoogleHost(file.url);
      return {
        url: fullSizeUrl(file.url),
        type: file.type,
        name: file.name,
        linkOnly,
      };
    });

    log.info(
      `[Gemini Transformer] Downloading ${assets.length} files for message ${i + 1}/${geminiData.messages.length}`,
    );

    // Process with chatId and messageId for OPFS storage
    const downloadedContent = await processExternalAssets(assets, {
      logPrefix: "[Gemini Transformer]",
      supportAllMediaTypes: true, // Gemini supports images and uploaded document/file attachments
      chatId: conversationId,
      messageId,
      // The extension fetches uploaded images, generated images, and uploaded files itself, with
      // the Google cookies: the same in the service worker and in the bulk-sync worker, and no tab
      // (HVN-159, HVN-206, HVN-209)
      credentials: "include",
      media: options?.media,
    });

    messageFiles.set(i, downloadedContent);
  }

  log.info(`[Gemini Transformer] Finished downloading files for all messages`);

  // Convert to TreeNode format with sequential parent relationships
  const treeNodes: TreeNode<{
    geminiMsg: GeminiConversationData["messages"][0];
    filesAsUserContent: UserContent[];
    conversationId: string;
  }>[] = geminiData.messages.map((geminiMsg, index) => {
    // Get downloaded content for this message's files
    const filesAsUserContent = messageFiles.get(index) || [];

    return {
      id: messageIds[index],
      parentId: index > 0 ? messageIds[index - 1] : undefined,
      data: {
        geminiMsg,
        filesAsUserContent,
        conversationId,
      },
    };
  });

  // Use shared tree builder utility
  const { messages } = buildMessageTree(treeNodes, (node) => {
    const { geminiMsg, filesAsUserContent, conversationId } = node.data;

    let modelMessage: ModelRequest | ModelResponse;
    if (geminiMsg.role === "user") {
      // Combine text and images into UserContent array
      const userContent: UserContent[] = [];
      if (geminiMsg.content) {
        userContent.push(geminiMsg.content);
      }
      userContent.push(...filesAsUserContent);

      const userPromptPart: UserPromptPart = {
        part_kind: "user-prompt",
        content:
          userContent.length === 1 && typeof userContent[0] === "string"
            ? userContent[0]
            : userContent,
        timestamp: geminiMsg.timestamp,
      };
      const request: ModelRequest = {
        kind: "request",
        parts: [userPromptPart],
      };
      modelMessage = request;
    } else {
      // assistant
      const responseParts: (TextPart | ThinkingPart | ImageResponsePart)[] = [];

      // Add thinking part first if present
      if (geminiMsg.thinking) {
        const thinkingPart: ThinkingPart = {
          part_kind: "thinking",
          content: geminiMsg.thinking,
        };
        responseParts.push(thinkingPart);
      }

      // Add text part
      const textPart: TextPart = {
        part_kind: "text",
        content: geminiMsg.content,
      };
      responseParts.push(textPart);

      // Add image parts for each file (following Poe's pattern)
      filesAsUserContent.forEach((file) => {
        if (typeof file === "string") return;

        const mediaType = file.kind === "binary" ? file.media_type : "";
        if (file.kind === "image-url" || mediaType.startsWith("image/")) {
          responseParts.push({
            part_kind: "image-response",
            content: file,
          } as ImageResponsePart);
        }
      });

      const response: ModelResponse = {
        kind: "response",
        parts: responseParts,
        timestamp: geminiMsg.timestamp,
        model_name: "gemini",
      };
      modelMessage = response;
    }

    return {
      id: node.id,
      parentId: node.parentId,
      childrenIds: [],
      message: [modelMessage],
      model: "gemini",
      done: true,
      // Milliseconds since epoch
      timestamp: new Date(geminiMsg.timestamp).getTime(),
      chatId: conversationId,
    };
  });

  const chat: HAEVN.Chat = {
    id: conversationId,
    source: "gemini",
    sourceId: conversationId,
    title: geminiData.title,
    models: ["gemini"],
    params: {},
    currentId: messageIds.length > 0 ? messageIds[messageIds.length - 1] : "",
    messages: messages,
    tags: [],
    // Milliseconds since epoch
    timestamp: new Date(geminiData.extractedAt).getTime(),
    providerLastModifiedTimestamp:
      geminiData.messages.length > 0
        ? Math.max(...geminiData.messages.map((m) => new Date(m.timestamp).getTime()))
        : new Date(geminiData.extractedAt).getTime(),
    // Sync metadata fields - will be set by SyncService.saveChat()
    lastSyncedTimestamp: Date.now(),
    checksum: "",
    syncStatus: "new",
    deleted: 0, // Active chat (not soft-deleted)
  };

  return chat;
}
