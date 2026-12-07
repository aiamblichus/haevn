/**
 * Similar command – the chats nearest to one chat, by the embeddings stored for them (HVN-196).
 * Nothing is sent to an endpoint: the extension compares the vectors it already holds.
 */

import { defineCommand } from "citty";
import { daemonRequest } from "../daemon/client.js";
import { toJsonString } from "../formatters/json";
import type { SimilarChat } from "../types";
import { flagText, parseWholeNumber } from "../utils/args";
import {
  consola,
  formatPlatform,
  formatRelativeTime,
  pc,
  safeText,
  truncate,
} from "../utils/output";

const DEFAULT_LIMIT = 10;

export default defineCommand({
  meta: {
    name: "similar",
    description: "List the chats nearest to one chat, by the embeddings stored for them",
  },
  args: {
    chatId: {
      type: "positional",
      description: "Chat ID to start from",
      required: true,
    },
    limit: {
      type: "string",
      alias: "l",
      description: `Maximum number of chats to list (default: ${DEFAULT_LIMIT})`,
    },
    format: {
      type: "string",
      alias: "f",
      description: "Output format (text, json)",
      default: "text",
    },
  },
  async run({ args, rawArgs }) {
    const { chatId, format } = args;
    let limit: number;
    try {
      limit = parseWholeNumber(
        "limit",
        flagText(args.limit, rawArgs, ["--limit", "-l"]),
        DEFAULT_LIMIT,
        1,
      );
    } catch (err) {
      consola.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }

    let chats: SimilarChat[];
    try {
      chats = await daemonRequest<SimilarChat[]>({ action: "similar", chatId, options: { limit } });
    } catch (err) {
      consola.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }

    if (format === "json") {
      consola.log(toJsonString({ chatId, chats }));
      return;
    }

    consola.log(formatSimilarText(chatId, chats));
  },
});

// ─── Formatting ───────────────────────────────────────────────────────────────

export function formatSimilarText(chatId: string, chats: SimilarChat[]): string {
  if (chats.length === 0) {
    return `No other chat has an embedding made by the same model and endpoint as ${safeText(chatId)}.`;
  }

  const lines: string[] = [];
  lines.push(pc.bold(`Similar to ${safeText(chatId)}  ${pc.dim(`(${chats.length})`)}`));
  lines.push("");

  for (const chat of chats) {
    const score = pc.dim(chat.score.toFixed(3).padStart(6));
    const id = pc.dim(safeText(chat.chatId).padEnd(36));
    const title = truncate(safeText(chat.title || "(untitled)"), 40).padEnd(41);
    const platform = formatPlatform(safeText(chat.platform)).padEnd(10);
    const time = pc.dim((chat.dateLabel ?? formatRelativeTime(chat.date)).padStart(9));
    const categories =
      chat.categories.length > 0 ? `  ${pc.dim(safeText(chat.categories.join(", ")))}` : "";
    lines.push(`  ${score}  ${id}  ${title}  ${platform}  ${time}${categories}`);
  }

  return lines.join("\n");
}
