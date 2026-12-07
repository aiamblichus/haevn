/**
 * CLI-specific types for the HAEVN CLI tool.
 * Types shared with the extension are defined in ./chat.ts.
 */

// Re-export canonical types from local copy (mirrored from the extension)
export type {
  Chat,
  ChatMessage,
  ModelMessage,
  ModelRequest,
  ModelResponse,
  SearchResult,
} from "./types/chat";

/**
 * Distributed Omit – correctly strips a key from every member of a union type.
 * TypeScript's built-in `Omit<A | B, K>` collapses to a single object type;
 * this helper preserves the discriminated union structure.
 */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** CliRequest without the `id` field – used as the parameter type for daemonRequest(). */
export type CliRequestBody = DistributiveOmit<CliRequest, "id">;

/**
 * Options for formatting output
 */
export type OutputFormat = "text" | "json";

/**
 * Request sent from a CLI command to the daemon over the Unix socket.
 * Every request carries a unique `id` so the daemon can correlate responses
 * when multiple CLI clients are connected simultaneously.
 */
export type CliRequest =
  | { id: string; action: "search"; query: string; options?: SearchOptions }
  | { id: string; action: "get"; chatId: string; options?: GetOptions }
  | { id: string; action: "list"; options?: ListOptions }
  | { id: string; action: "branches"; chatId: string; options?: BranchesOptions }
  | { id: string; action: "export"; chatId: string; options?: ExportOptions }
  | {
      id: string;
      action: "import";
      format: ImportFormat;
      files: ImportFilePayload[];
      options?: ImportOptions;
    }
  | { id: string; action: "getMetadata"; chatId: string }
  | { id: string; action: "setMetadata"; chatId: string; metadata: MetadataUpdate }
  | { id: string; action: "generateMetadata"; chatId: string }
  | { id: string; action: "similar"; chatId: string; options?: SimilarOptions }
  | { id: string; action: "health"; options?: HealthOptions }
  | { id: string; action: "logs"; options?: LogsOptions }
  | { id: string; action: "backupInfo" }
  | { id: string; action: "backupList"; after?: string; limit: number }
  | { id: string; action: "restoreBegin"; chats: number }
  | { id: string; action: "restoreFinish"; rebuildIndex: boolean };

/** What the extension answers to `restoreBegin` (HVN-136): the session is open and holds the lock. */
export interface RestoreBeginInfo {
  /** True when each chat is indexed as it is saved; false when the run indexes once, at the end. */
  indexPerChat: boolean;
  /** The extension closes the session when no request has come for this long. */
  idleTimeoutMs: number;
}

/** What the extension answers to `restoreFinish`. */
export interface RestoreFinishInfo {
  /** Set when the chats are saved but the search index could not be brought up to date. */
  indexError?: string;
}

/** What the extension answers to `restoreChat`. */
export interface RestoreChatAnswer {
  /** The chat existed (live or deleted) and was replaced; false when it was added. */
  replaced: boolean;
}

/** What the extension answers to `backupInfo` (HVN-134): the protocol both sides must agree on. */
export interface BackupInfo {
  protocol: number;
  haevnVersion: string;
  /** The Dexie schema version of the archive. */
  dbSchema: number;
  liveChats: number;
  /**
   * How many restores have opened (HVN-144). A run compares it between its two answers. Absent from
   * an extension that predates it, and then the run compares nothing.
   */
  restoreEpoch?: number;
}

/** A media file of a chat as `backupList` names it: the name as stored in OPFS, and its size. */
export interface BackupListedMedia {
  name: string;
  bytes: number;
}

export interface BackupListedChat {
  id: string;
  source: string;
  /** When the chat was last synced; absent from an older extension and from a row that has none. */
  lastSyncedTimestamp?: number;
  media: BackupListedMedia[];
}

/** One page of the live chats, in key order; `next` is the `after` of the following page. */
export interface BackupListPage {
  chats: BackupListedChat[];
  next?: string;
}

/**
 * The pipe: how bulk bytes cross the daemon (HVN-133). A frame is still one JSON message; the
 * bytes of a file or a chat record go by HTTP, through the daemon, between the CLI's open
 * request and the extension's `fetch`.
 *
 *   POST /pipe/out            the CLI asks, a byte stream comes back (extension → CLI)
 *   POST /pipe/in             the CLI sends a byte stream (CLI → extension), a frame comes back
 *   POST|GET /pipe/<pipeId>   the extension's side of the same request
 *
 * Every call carries `Authorization: Bearer <apiKey>`.
 */

/** 128 random bits as 32 hex digits. Valid for one request of the extension's, then gone. */
export type PipeId = string;

/**
 * What the CLI sends to open a pipe: any action, with its own fields. On `/pipe/in` the action
 * travels in a header, which is latin-1: escape every non-ASCII character as `\uXXXX`.
 */
export interface PipeActionBody {
  action: string;
  [field: string]: unknown;
}

/** The frame the daemon forwards to the extension for a pipe action: the CLI's body, an `id` and a `pipeId`. */
export type PipeForwardedRequest = PipeActionBody & { id: string; pipeId: PipeId };

/** What the daemon itself says when it fails a pipe request (no extension, a bad body, a timeout, a cut stream). */
export interface DaemonErrorBody {
  ok: false;
  error: string;
}

/** `GET /health`, no key needed. `pipe` is the pipe protocol the daemon speaks; absent on an older daemon. */
export interface HealthResponse {
  ok: true;
  extensionConnected: boolean;
  pipe?: number;
}

/** What `haevn health` asks the extension for. */
export interface HealthOptions {
  /** Provider names; omitted means every web provider. */
  providers?: string[];
  /** Chats to fetch from the head of each list (1 to 5, default 2). */
  chats?: number;
  /** The limit for one provider, in ms. */
  timeoutMs?: number;
  /** The limit for the whole run, in ms. */
  totalMs?: number;
}

/** What `haevn logs` asks the extension for: the level is that level and above, the context exact. */
export interface LogsOptions {
  /** The newest entries to answer, 1 to 1000 (default 200). */
  limit?: number;
  /** Entries at this level and above: `WARN` keeps WARN and ERROR. */
  level?: "DEBUG" | "INFO" | "WARN" | "ERROR";
  context?: string;
  match?: string;
}

/** One entry of the extension's log buffer, as `logs` answers it. */
export interface LogEntry {
  id: string;
  /** Unix time in milliseconds. */
  timestamp: number;
  level: "DEBUG" | "INFO" | "WARN" | "ERROR";
  message: string;
  /** Where it was logged: `background`, `popup`, `offscreen`, `content-tab-<id>` and so on. */
  context: string;
  tabId?: number;
  url?: string;
  data?: unknown;
  stack?: string;
}

export type HealthStatus =
  | "ok"
  | "warn"
  | "fail"
  | "not-signed-in"
  | "unreachable"
  | "timeout"
  | "skipped";

export interface HealthFinding {
  code: string;
  level: "fail" | "warn";
  message: string;
  count: number;
  chats: number;
}

export interface HealthRow {
  provider: string;
  signedIn: boolean | null;
  listed: number | null;
  checked: number;
  status: HealthStatus;
  findings: HealthFinding[];
  shapes: {
    messages: number;
    userTurns: number;
    modelTurns: number;
    parts: Record<string, number>;
  }[];
  note?: string;
  ms: number;
}

/** The reply to `health`: counts, kinds and rule names; never chat text, a title or an id. */
export interface HealthReport {
  extensionVersion: string;
  startedAt: string;
  ms: number;
  rows: HealthRow[];
}

export interface SearchOptions {
  platform?: string;
  category?: string;
  after?: string; // ISO date
  before?: string; // ISO date
  limit?: number;
  contextChars?: number;
  includeMetadata?: boolean;
}

export interface BranchesOptions {
  /** As for `get`: keep each binary item's `data`, where otherwise it is "[binary omitted]". */
  includeMedia?: boolean;
}

/** What `haevn similar` asks for: how many chats to list, 1 or more (default 10). */
export interface SimilarOptions {
  limit?: number;
}

/** One chat near the chat asked about, as `similar` answers it (HVN-196). */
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
  /** For a chat that carries only a rough date: its label, shown in place of `date`. */
  dateLabel?: string;
  categories: string[];
}

export interface GetOptions {
  messageId?: string;
  includeMetadata?: boolean;
  /**
   * Keep each binary item's `data`, which is the path of its file in the extension's store
   * (`media/<chat>/<name>`), where otherwise it is "[binary omitted]". The bytes are not in the
   * reply: `get` fetches each file by `backupMedia`, over the pipe.
   */
  includeMedia?: boolean;
}

export interface ListOptions {
  platform?: string;
  limit?: number;
  /** Chats to skip before the page; the response's hasMore says whether chats follow it. */
  offset?: number;
  after?: string;
  sortBy?: "lastSynced" | "title" | "messageCount";
  /**
   * Metadata keys to include for each chat. CLI-friendly aliases:
   *   - "description"  → metadata.description
   *   - "synopsis"     → metadata.synopsis
   *   - "categories"     → metadata.categories
   *   - "keywords"     → metadata.keywords
   * The CLI expands "all" to the four concrete keys before sending.
   */
  includeMetadata?: ListMetadataKey[];
}

export type ListMetadataKey = "description" | "synopsis" | "categories" | "keywords";

export interface ExportOptions {
  includeMedia?: boolean;
  /** Markdown only: write every branch, not only the current one. */
  allBranches?: boolean;
  exporterId?: "haevn_json" | "haevn_markdown" | "pi_session_jsonl";
  format?: "json" | "markdown" | "md" | "pi" | "jsonl" | "haevn_json" | "haevn_markdown";
}

export type ImportFormat =
  | "claude_code"
  | "codex"
  | "pi"
  | "openrouter"
  | "haevn_json"
  | "markdown"
  | "fragment"
  | "image"
  | "video";

export interface ImportFilePayload {
  name: string;
  content: string;
}

export interface ImportOptions {
  overwrite?: boolean;
  skipIndex?: boolean;
  /** Fragments only: plan the files and answer the plan, write nothing */
  dryRun?: boolean;
}

/** What the extension says of one fragment file (the plan in /project/haevn/architecture/fragments). */
export interface FragmentPlanEntry {
  name: string;
  state:
    | "new"
    | "changed"
    | "unchanged"
    | "same-file"
    | "duplicate-id"
    | "no-id"
    | "bad-id"
    | "bad-date"
    | "unreadable";
  id?: string;
  title?: string;
  /** The date as the archive will show it */
  date?: string;
  turns?: number;
  warnings: { code: string; message: string }[];
  message?: string;
}

export interface MetadataUpdate {
  title?: string;
  description?: string;
  synopsis?: string;
  categories?: string[];
  keywords?: string[];
}

export interface ChatMetadataRecord {
  chatId: string;
  title: string;
  description: string;
  synopsis: string;
  categories: string[];
  keywords: string[];
  source: "manual" | "ai" | "unset";
  generatedAt?: number;
  updatedAt: number;
}

export interface ImportResult {
  format: ImportFormat;
  /** The number of chats the files held, which `processed` counts up to (not the number of files). */
  total: number;
  processed: number;
  saved: number;
  skipped: number;
  errors: number;
  /** The files that were not saved, and why (`errors` counts them). Absent from an older extension. */
  failed?: { name: string; message: string }[];
  /** Set when the chats were saved but the search index could not be brought up to date. */
  indexError?: string;
  /** Fragments only: one entry per file, in the order sent */
  plan?: FragmentPlanEntry[];
  dryRun?: boolean;
}

/**
 * Response from the daemon (originally from the extension) back to the CLI command.
 * The `id` matches the originating request so the daemon can route to the right caller.
 */
export type CliResponse<T = unknown> =
  | {
      id: string;
      success: true;
      data: T;
      /** A search only: more chats matched than the limit let through. */
      hasMore?: boolean;
    }
  | { id: string; success: false; error: string; code?: string };

/**
 * Branch info for the branches command
 */
export interface BranchInfo {
  /** Message ID at the end of this branch */
  leafMessageId: string;
  /** Path from root to leaf (message IDs) */
  path: string[];
  /** Number of messages in this branch */
  messageCount: number;
  /** First user prompt in this branch */
  firstPrompt?: string;
  /** Whether this is the primary (default) branch */
  isPrimary: boolean;
}

/**
 * Tree visualization node
 */
export interface TreeNode {
  messageId: string;
  role: "system" | "user" | "assistant";
  preview: string;
  /** The message holds only a tool call or a tool result: the text view labels it `[tool]`, not by its role. */
  isTool: boolean;
  isLeaf: boolean;
  isOnPrimaryPath: boolean;
  children: TreeNode[];
}
