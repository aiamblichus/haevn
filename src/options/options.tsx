import React, { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { registerAllProviders } from "../providers/index";
import type {
  BackgroundEvent,
  BackgroundRequest,
  BackgroundResponse,
  OffscreenEvent,
} from "../types/messaging";
import { SOFT_DELETE_GRACE_MS } from "../types/messaging";
import type {
  SearchIndexIncompleteStatus,
  SearchIndexRebuildStatus,
} from "../types/workerMessages";
import { log } from "../utils/logger";
import { charsOf, shapeOf } from "../utils/logShape";
import { logNoResponse } from "../utils/noResponse";
import "./debug";
import { ExportModal } from "../components/ExportModal";
import { ArchiveView } from "./components/ArchiveView/ArchiveView";
import { SimilarWalkView } from "./components/ArchiveView/SimilarWalkView";
import { GalleryView } from "./components/GalleryView/GalleryView";
import { Header } from "./components/Layout/Header";
import { Sidebar } from "./components/Layout/Sidebar";
import { ManifestoView } from "./components/ManifestoView/ManifestoView";
import { MetadataModal } from "./components/MetadataModal";
import { GoToChatModal } from "./components/Modals/GoToChatModal";
import { ImportModal } from "./components/Modals/ImportModal";
import { ProvidersView } from "./components/ProvidersView/ProvidersView";
import { StarmapView } from "./components/StarmapView/StarmapView";
import { UndoToast } from "./components/UndoToast";
import { StatusContext } from "./context/StatusContext";
import { useApi } from "./hooks/useApi";
import { useSimilarWalk } from "./hooks/useSimilarWalk";
import { SettingsView } from "./settings";
import type {
  ChatMeta,
  ExportOptions,
  SearchResult,
  SortDirection,
  SortKey,
  StatusKind,
} from "./types";

// Register every provider for the Options page: the Providers view lists the registry (HVN-103)
registerAllProviders();

const App = () => {
  const [activeView, setActiveView] = useState("archive");
  const [displayedChats, setDisplayedChats] = useState<ChatMeta[]>([]);
  const [totalChats, setTotalChats] = useState(0);
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  // Set when the last search found the index being rebuilt: it did not run, so it found nothing.
  const [searchIndexRebuild, setSearchIndexRebuild] = useState<SearchIndexRebuildStatus | null>(
    null,
  );
  // Set when the last index rebuild failed: the search ran, on an index that may miss chats.
  const [searchIndexIncomplete, setSearchIndexIncomplete] =
    useState<SearchIndexIncompleteStatus | null>(null);
  // Set when the last search matched more chats than it returned (the limit cut it).
  const [searchLimited, setSearchLimited] = useState(false);
  // Whether the rebuild notice is on screen. Rebuild progress updates it only then. The message
  // listener reads this ref, not the state: it is set up once, in an effect that ignores the notice.
  const rebuildNoticeShownRef = React.useRef(false);
  useEffect(() => {
    rebuildNoticeShownRef.current = searchIndexRebuild !== null;
  }, [searchIndexRebuild]);
  const [selectedIds, setSelectedIds] = useState(new Set<string>());
  const [searchQuery, setSearchQuery] = useState("");
  const [filterProvider, setFilterProvider] = useState("all");
  const [filterCategory, setFilterCategory] = useState("all");
  const [availableCategories, setAvailableCategories] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SortKey>("lastSyncedTimestamp");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const exportOptions: ExportOptions = {
    exporterId: "haevn_zip",
    format: "json",
    includeMetadata: true,
    includeTimestamps: true,
  };
  const [isExportModalOpen, setExportModalOpen] = useState(false);
  const [exportModalIds, setExportModalIds] = useState<string[] | null>(null);
  const [exportModalScopeNote, setExportModalScopeNote] = useState<string | null>(null);
  const [isImportModalOpen, setImportModalOpen] = useState(false);
  const [isGoToChatModalOpen, setGoToChatModalOpen] = useState(false);
  const [importProviderFilter, setImportProviderFilter] = useState<string | null>(null);
  // What opened the Import dialog, and where focus goes when it closes (HVN-163): the opener, or
  // the Provider filter after "Show fragments"
  const importOpenerRef = React.useRef<HTMLElement | null>(null);
  const importFocusTarget = React.useRef<"opener" | "providerFilter">("opener");
  const [openableById, setOpenableById] = useState<Record<string, boolean>>({});
  const [chatPage, setChatPage] = useState(1);
  const [chatPageSize, setChatPageSize] = useState(25);
  const [searchPage, setSearchPage] = useState(1);
  const [searchPageSize, setSearchPageSize] = useState(10);
  const [expandedChats, setExpandedChats] = useState<Set<string>>(new Set());
  const [loadingExpandedChats, setLoadingExpandedChats] = useState<Set<string>>(new Set());
  const [metadataModalChatId, setMetadataModalChatId] = useState<string | null>(null);
  // The last delete, while it can still be undone: the chats, and when the undo window closes.
  const [undoBatch, setUndoBatch] = useState<{ chatIds: string[]; expiresAt: number } | null>(null);
  // Bumped after an undo, so an open search runs again and finds the chats back.
  const [searchRerunKey, setSearchRerunKey] = useState(0);

  // Optimize search result deduplication
  const searchResultIds = React.useRef<Set<string>>(new Set());

  // Status via context
  const [statusText, setStatusText] = useState("Ready");
  const [statusColor, setStatusColor] = useState("text-blue-600");
  const setStatus = useCallback((text: string, kind: StatusKind = "ok") => {
    setStatusText(text);
    const color =
      kind === "ok"
        ? "text-green-600"
        : kind === "warn"
          ? "text-secondary"
          : kind === "error"
            ? "text-red-600"
            : "text-blue-600";
    setStatusColor(color);
  }, []);

  // Passed in: App sits above StatusContext.Provider, so the context would give the no-op default
  const { syncChatById, openChatInProvider, openChatInViewer, exportChatById } = useApi(setStatus);

  // Similar chats (HVN-196): the walk lives in the URL hash; Similar is offered only once the
  // archive holds an embedding, so an archive without them looks as it did
  const walk = useSimilarWalk();
  const walkCurrent = walk.trail[walk.trail.length - 1];
  const [hasEmbeddings, setHasEmbeddings] = useState(false);
  useEffect(() => {
    if (activeView !== "archive") return;
    chrome.runtime
      .sendMessage({ action: "countEmbeddings" } as BackgroundRequest)
      .then((resp) => setHasEmbeddings(!!resp?.success && "count" in resp && resp.count > 0))
      .catch(() => {});
  }, [activeView]);
  // A selection belongs to the list it was made in: Delete Selected must never reach rows that
  // are not on screen
  // biome-ignore lint/correctness/useExhaustiveDependencies: clears on each step of the walk
  useEffect(() => {
    setSelectedIds(new Set());
  }, [walkCurrent]);

  // Load configured categories for the category filter
  useEffect(() => {
    chrome.runtime
      .sendMessage({ action: "getMetadataAIConfig" } as BackgroundRequest)
      .then((resp) => {
        if (resp?.success && resp.data?.categories) {
          const cats = (resp.data.categories as Array<{ name: string }>) || [];
          setAvailableCategories(cats.map((c) => c.name));
        }
      })
      .catch(() => {});
  }, []);

  const loadChats = useCallback(async () => {
    setStatus("Loading chats...", "work");
    try {
      const offset = (chatPage - 1) * chatPageSize;
      const request: BackgroundRequest = {
        action: "getSyncedChatsMetadata",
        offset,
        limit: chatPageSize,
        filterProvider: filterProvider !== "all" ? filterProvider : undefined,
        filterCategory: filterCategory !== "all" ? filterCategory : undefined,
        sortBy,
        sortDirection,
      };
      const resp = await chrome.runtime.sendMessage(request);
      if (!resp?.success) {
        if (resp == null) await logNoResponse("options loadChats");
        throw new Error(
          resp && "error" in resp
            ? resp.error
            : resp == null
              ? "No response from background"
              : "Failed",
        );
      }
      if ("data" in resp && "total" in resp) {
        const chats = (resp.data || []) as ChatMeta[];
        setTotalChats(resp.total || 0);

        // Fetch metadata titles in parallel, merge into ChatMeta
        const chatIds = chats.map((c) => c.id);
        if (chatIds.length > 0) {
          chrome.runtime
            .sendMessage({ action: "getMetadataForChats", chatIds })
            .then((metaResp) => {
              if (metaResp?.success && metaResp.data) {
                const metaMap = metaResp.data as Record<string, { title?: string }>;
                setDisplayedChats(
                  chats.map((c) => ({
                    ...c,
                    metaTitle: metaMap[c.id]?.title || undefined,
                  })),
                );
              } else {
                setDisplayedChats(chats);
              }
            })
            .catch(() => setDisplayedChats(chats));
        } else {
          setDisplayedChats(chats);
        }
      }
      setSelectedIds(new Set());
      setStatus("Loaded.", "ok");
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setStatus(`Failed to load chats: ${msg}`, "error");
    }
  }, [setStatus, chatPage, chatPageSize, filterProvider, filterCategory, sortBy, sortDirection]);

  // Determine provider-open visibility for Open WebUI by peeking at chat params
  useEffect(() => {
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    // Debounce the check to prevent rapid re-runs during bulk syncs
    const checkOpenWebUIChats = () => {
      const missing = displayedChats.filter(
        (c) => (c.source || "").includes("openwebui") && openableById[c.id] === undefined,
      );

      if (missing.length === 0) return;

      // Use metadata params instead of loading full content - much more efficient!
      const updates: Record<string, boolean> = {};
      for (const chat of missing) {
        const hasOrigin = !!(chat.params && typeof chat.params === "object"
          ? chat.params?.openwebui_origin
          : undefined);
        updates[chat.id] = hasOrigin;
      }

      if (cancelled) return;

      setOpenableById((prev) => {
        const next = { ...prev };
        for (const [id, value] of Object.entries(updates)) {
          if (next[id] === undefined) {
            next[id] = value;
          }
        }
        return next;
      });
    };

    // Debounce with 300ms delay to batch rapid updates (e.g., during bulk syncs)
    timeoutId = setTimeout(() => {
      checkOpenWebUIChats();
    }, 300);

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [displayedChats, openableById]);

  useEffect(() => {
    loadChats();

    const messageListener = (message: unknown): boolean | undefined => {
      // Worker events are broadcast by the offscreen document with no action. The archive takes
      // the search index's rebuild from them: progress keeps the notice current, the end clears it.
      if (
        typeof message === "object" &&
        message !== null &&
        "type" in message &&
        message.type === "workerMessage"
      ) {
        const event = message as OffscreenEvent;
        if (event.workerType === "search" && rebuildNoticeShownRef.current) {
          if (event.data.type === "indexRebuildProgress") {
            setSearchIndexRebuild(event.data.progress);
          } else if (event.data.type === "indexRebuildComplete") {
            rebuildNoticeShownRef.current = false;
            setSearchIndexRebuild(null);
            setStatus("Search index rebuilt. Search again.", "ok");
          } else if (event.data.type === "indexRebuildFailed") {
            // The rebuild ended without an index: say it, instead of leaving the last percentage.
            rebuildNoticeShownRef.current = false;
            setSearchIndexRebuild(null);
            setSearchIndexIncomplete({ error: event.data.error });
            setStatus(
              "Search index rebuild failed. Some chats may be missing from results.",
              "error",
            );
          }
        }
        return undefined;
      }

      // Type guard to check if it's a BackgroundEvent
      if (typeof message === "object" && message !== null && "action" in message) {
        const event = message as BackgroundEvent;
        switch (event.action) {
          case "chatSynced":
            // Reload current page to reflect the update
            loadChats();
            break;
          case "bulkSyncProgress": {
            let progressStatus = `${Math.round(event.progress)}% - ${event.status}`;
            if (event.failedCount && event.failedCount > 0) {
              progressStatus += ` (${event.failedCount} failed)`;
            }
            setStatus(progressStatus, "work");
            break;
          }
          case "bulkSyncComplete":
            setStatus(event.status || "Bulk sync complete.", "ok");
            loadChats();
            break;
          case "bulkSyncFailed":
            setStatus(`Bulk sync failed: ${event.error}`, "error");
            break;
          case "bulkSyncCanceled":
            setStatus(event.status || "Bulk sync canceled.", "warn");
            break;
          case "bulkExportProgress":
            if (event.total > 0) {
              const percent = Math.round((event.processed / event.total) * 100);
              const statusText =
                event.status || `Batch ${event.currentBatch || 0}/${event.totalBatches || 0}`;
              setStatus(`Exporting: ${statusText} (${percent}%)`, "work");
            }
            break;
          case "bulkExportStarted":
            setStatus(
              `Export started: ${event.totalChats} chats in ${event.totalBatches} batch(es)`,
              "work",
            );
            break;
          case "bulkExportComplete":
            setStatus(event.message || "Export complete.", "ok");
            break;
          case "bulkExportCanceled":
            setStatus(event.status || "Export canceled.", "warn");
            break;
          case "bulkExportFailed":
            setStatus(`Export failed: ${event.error || "Unknown error"}`, "error");
            break;
          case "searchStreamingStarted":
            // Search started - results will arrive via searchStreamingResults
            if (event.query === searchQuery && (event.filterProvider || "all") === filterProvider) {
              log.info(`[Options] Search streaming started for query: ${charsOf(event.query)}`, {
                filterProvider: event.filterProvider,
              });
              setIsSearching(true);
            } else {
              log.warn(`[Options] Received start for different query:`, {
                receivedQuery: charsOf(event.query),
                currentQuery: charsOf(searchQuery),
                receivedFilterProvider: event.filterProvider,
                currentFilterProvider: filterProvider,
              });
            }
            break;
          case "searchStreamingResults":
            // Accumulate results as they arrive
            if (event.query === searchQuery && (event.filterProvider || "all") === filterProvider) {
              const results = (event.results || []) as SearchResult[];
              log.debug(`[Options] Received search results batch:`, {
                query: charsOf(event.query),
                filterProvider: event.filterProvider,
                batchSize: results.length,
                results: results.map((r) => ({
                  chatId: r.chatId,
                  messageId: r.messageId,
                  role: r.messageRole,
                })),
              });

              // Optimized deduplication using Ref
              const newUnique: SearchResult[] = [];
              for (const r of results) {
                const key = `${r.chatId}:${r.messageId}`;
                if (!searchResultIds.current.has(key)) {
                  searchResultIds.current.add(key);
                  newUnique.push(r);
                }
              }

              if (newUnique.length > 0) {
                setSearchResults((prev) => [...(prev || []), ...newUnique]);
                log.debug(`[Options] Updated search results:`, {
                  newInBatch: newUnique.length,
                });
              }
            } else {
              log.warn(`[Options] Received results for different query:`, {
                receivedQuery: charsOf(event.query),
                currentQuery: charsOf(searchQuery),
                receivedFilterProvider: event.filterProvider,
                currentFilterProvider: filterProvider,
              });
            }
            break;
          case "searchStreamingComplete":
            // Search complete
            if (event.query === searchQuery && (event.filterProvider || "all") === filterProvider) {
              log.info(`[Options] Search streaming complete:`, {
                query: charsOf(event.query),
                filterProvider: event.filterProvider,
                totalResults: event.totalResults,
                chatsScanned: event.chatsScanned,
                durationMs: event.durationMs,
                wasLimited: event.wasLimited,
              });
              setIsSearching(false);
              setSearchIndexRebuild(event.indexRebuilding ?? null);
              setSearchIndexIncomplete(event.indexIncomplete ?? null);
              setSearchLimited(event.wasLimited);
              if (event.indexRebuilding) {
                setStatus(
                  `Search index is rebuilding (${event.indexRebuilding.percentage}%). Search again when it finishes.`,
                  "warn",
                );
              } else if (event.indexIncomplete) {
                setStatus(
                  `Found ${event.totalResults} ${event.totalResults === 1 ? "result" : "results"}, but the search index is incomplete (the last rebuild failed). Some chats may be missing.`,
                  "warn",
                );
              } else {
                setStatus(
                  `Found ${event.totalResults} ${event.totalResults === 1 ? "result" : "results"} in ${event.chatsScanned} ${
                    event.chatsScanned === 1 ? "chat" : "chats"
                  } in ${event.durationMs.toFixed(0)}ms${event.wasLimited ? " (more chats match)" : ""}`,
                  "ok",
                );
              }
            } else {
              log.warn(`[Options] Received completion for different query:`, {
                receivedQuery: charsOf(event.query),
                currentQuery: charsOf(searchQuery),
                receivedFilterProvider: event.filterProvider,
                currentFilterProvider: filterProvider,
              });
            }
            break;
          case "searchStreamingFailed":
            // Search failed
            if (event.query === searchQuery && (event.filterProvider || "all") === filterProvider) {
              if (!event.queryProblem) {
                log.error(`[Options] Search streaming failed:`, {
                  query: charsOf(event.query),
                  filterProvider: event.filterProvider,
                  error: charsOf(event.error),
                });
              }
              setIsSearching(false);
              setSearchResults([]);
              setSearchIndexRebuild(null);
              setSearchIndexIncomplete(null);
              setSearchLimited(false);
              // A query with nothing to look for (a quote, a minus, typed on the way to a word)
              // is a hint, not a failure: the search as you type meets it on every pause.
              if (event.queryProblem) setStatus(event.error, "work");
              else setStatus(`Search failed: ${event.error}`, "error");
            } else {
              log.warn(`[Options] Received failure for different query:`, {
                receivedQuery: charsOf(event.query),
                currentQuery: charsOf(searchQuery),
                receivedFilterProvider: event.filterProvider,
                currentFilterProvider: filterProvider,
                error: charsOf(event.error),
              });
            }
            break;
          case "metadataGenerated":
            setDisplayedChats((prev) =>
              prev.map((c) =>
                c.id === event.chatId ? { ...c, metaTitle: event.title || undefined } : c,
              ),
            );
            setStatus(`Metadata ready: "${event.title}"`, "ok");
            break;
          case "metadataGenerationFailed":
            setStatus(
              event.terminal
                ? `Metadata failed permanently for a chat (${event.retries}/${event.maxRetries})`
                : `Metadata generation failed for a chat (${event.retries}/${event.maxRetries})`,
              "error",
            );
            break;
        }
      }
      return undefined;
    };
    chrome.runtime.onMessage.addListener(messageListener);
    return () => chrome.runtime.onMessage.removeListener(messageListener);
  }, [loadChats, setStatus, searchQuery, filterProvider]);

  useEffect(() => {
    if (!searchQuery) {
      log.debug("[Options] Search query cleared, resetting search state");
      setSearchResults(null);
      setIsSearching(false);
      setSearchIndexRebuild(null);
      setSearchIndexIncomplete(null);
      setSearchLimited(false);
      setExpandedChats(new Set());
      setLoadingExpandedChats(new Set());
      searchResultIds.current.clear();
      return;
    }

    log.info(`[Options] Search params changed:`, {
      query: charsOf(searchQuery),
      filterProvider,
      rerun: searchRerunKey,
    });

    // Cancel any previous search
    const cancelPrevious = async () => {
      try {
        log.debug("[Options] Cancelling previous search");
        await chrome.runtime.sendMessage({
          action: "cancelSearchStreaming",
          query: "", // Query is ignored - cancels all active searches
        } as BackgroundRequest);
      } catch (error) {
        log.warn("[Options] Error cancelling previous search:", error);
      }
    };

    // Clear previous results
    setSearchResults([]);
    setSearchIndexRebuild(null);
    setSearchIndexIncomplete(null);
    setSearchLimited(false);
    searchResultIds.current.clear();
    setIsSearching(true);

    // Debounce search start
    const timer = setTimeout(async () => {
      try {
        log.info(`[Options] Starting search after debounce: ${charsOf(searchQuery)}`);
        // Cancel any previous search first
        await cancelPrevious();

        // Start streaming search
        // Fetch 4 matches per chat initially (but only show 3)
        // This way we know if there are more matches to lazy load
        const request: BackgroundRequest = {
          action: "searchChatsStreaming",
          query: searchQuery,
          filterProvider: filterProvider !== "all" ? filterProvider : undefined,
          streamBatchSize: 5,
          maxChatsToScan: 1000,
          resultsPerChat: 4, // Fetch 4, show 3 - if we have 4, we know there might be more
        };
        log.debug("[Options] Sending searchChatsStreaming request:", {
          query: charsOf(searchQuery),
          streamBatchSize: request.streamBatchSize,
          maxChatsToScan: request.maxChatsToScan,
          resultsPerChat: request.resultsPerChat,
        });
        await chrome.runtime.sendMessage(request);
        log.debug("[Options] Search request sent successfully");
        // Results will arrive via events handled in messageListener
      } catch (error) {
        setIsSearching(false);
        setSearchResults([]);
        log.error("[Options] Failed to start streaming search:", error);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      // Cancel search on cleanup
      cancelPrevious();
    };
  }, [searchQuery, filterProvider, searchRerunKey]);

  // Reset pagination when filters change
  useEffect(() => {
    log.debug("[Options] Filters changed, resetting pagination", {
      filterProvider,
      filterCategory,
      sortBy,
      sortDirection,
    });
    setChatPage(1);
  }, [filterProvider, filterCategory, sortBy, sortDirection]);

  // Reset search pagination when search query changes
  useEffect(() => {
    log.debug("[Options] Search params changed, resetting search pagination", {
      searchQuery: charsOf(searchQuery),
      filterProvider,
    });
    setSearchPage(1);
  }, [searchQuery, filterProvider]);

  // Reload chats when pagination, filter, or sort changes
  useEffect(() => {
    loadChats();
  }, [loadChats]);

  // Archive shortcut: press "g" to open go-to-chat modal
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (activeView !== "archive") return;
      if (isGoToChatModalOpen) return;
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.repeat) return;
      if (event.key.toLowerCase() !== "g") return;

      const target = event.target as HTMLElement | null;
      if (target) {
        const tagName = target.tagName;
        if (
          target.isContentEditable ||
          tagName === "INPUT" ||
          tagName === "TEXTAREA" ||
          tagName === "SELECT" ||
          target.getAttribute("role") === "textbox"
        ) {
          return;
        }
      }

      event.preventDefault();
      setGoToChatModalOpen(true);
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [activeView, isGoToChatModalOpen]);

  const handleToggleSelect = (id: string, isChecked: boolean) => {
    const newSelectedIds = new Set(selectedIds);
    if (isChecked) newSelectedIds.add(id);
    else newSelectedIds.delete(id);
    setSelectedIds(newSelectedIds);
  };

  const handleToggleSelectMultiple = useCallback((ids: string[], isChecked: boolean) => {
    setSelectedIds((prev) => {
      const newSelectedIds = new Set(prev);
      if (isChecked) {
        for (const id of ids) {
          newSelectedIds.add(id);
        }
      } else {
        for (const id of ids) {
          newSelectedIds.delete(id);
        }
      }
      return newSelectedIds;
    });
  }, []);

  const openExportModal = useCallback(async (ids: string[], scopeNote: string | null = null) => {
    setExportModalIds(ids);
    setExportModalScopeNote(scopeNote);
    setExportModalOpen(true);
  }, []);

  // Deletes chats, and offers the undo toast for as long as the delete can be undone.
  const deleteChatsFromArchive = useCallback(
    async (chatIds: string[]) => {
      // The clock starts before the request is sent, so the toast ends no later than the window
      // in the service worker does.
      const sentAt = Date.now();
      const request: BackgroundRequest = { action: "deleteSyncedChats", chatIds };
      const resp = (await chrome.runtime.sendMessage(request)) as BackgroundResponse;
      if (resp?.success) {
        setUndoBatch({ chatIds, expiresAt: sentAt + SOFT_DELETE_GRACE_MS });
        walk.removeChats(chatIds);
      }
      loadChats();
    },
    [loadChats, walk.removeChats],
  );

  const undoDelete = useCallback(async () => {
    if (!undoBatch) return;
    setUndoBatch(null);
    const request: BackgroundRequest = {
      action: "restoreSyncedChats",
      chatIds: undoBatch.chatIds,
    };
    const resp = (await chrome.runtime.sendMessage(request)) as BackgroundResponse;
    // loadChats sets its own status when it ends, so this message is set after it.
    await loadChats();
    if (!resp?.success) {
      setStatus(
        `Undo failed: ${resp && "error" in resp ? resp.error : "No response from background"}`,
        "error",
      );
    } else if ("chatIds" in resp && resp.chatIds.length > 0) {
      const restored = resp.chatIds.length;
      setStatus(`Restored ${restored} ${restored === 1 ? "chat" : "chats"}.`, "ok");
      setSearchRerunKey((key) => key + 1);
      walk.rerun();
    } else {
      setStatus("The undo window has closed.", "warn");
    }
  }, [undoBatch, setStatus, loadChats, walk.rerun]);

  const dismissUndo = useCallback(() => setUndoBatch(null), []);

  const handleTableAction = useCallback(
    async (action: string, id: string) => {
      switch (action) {
        case "sync":
          if (await syncChatById(id)) loadChats();
          break;
        case "open_provider":
          await openChatInProvider(id);
          break;
        case "open_viewer":
          await openChatInViewer(id);
          break;
        case "export":
          await openExportModal([id]);
          break;
        case "delete":
          if (confirm("Delete this chat from the archive?")) {
            await deleteChatsFromArchive([id]);
          }
          break;
        case "metadata":
          setMetadataModalChatId(id);
          break;
        case "similar":
          walk.step(id);
          break;
      }
    },
    [
      walk.step,
      syncChatById,
      openChatInProvider,
      openChatInViewer,
      openExportModal,
      loadChats,
      deleteChatsFromArchive,
    ],
  );

  const handleSearchResultAction = useCallback(
    async (action: string, payload: SearchResult | string) => {
      const chatId = typeof payload === "string" ? payload : payload.chatId;
      switch (action) {
        case "open_viewer": {
          if (typeof payload === "string") {
            await openChatInViewer(chatId, undefined, searchQuery);
          } else {
            const result = payload;
            // A model or a tag is no message of the chat: open it at the top.
            await openChatInViewer(
              result.chatId,
              result.label ? undefined : result.messageId,
              searchQuery,
            );
          }
          break;
        }
        case "export":
          await openExportModal([chatId]);
          break;
        case "metadata":
          setMetadataModalChatId(chatId);
          break;
        case "similar":
          walk.step(chatId);
          break;
      }
    },
    [openChatInViewer, searchQuery, openExportModal, walk.step],
  );

  const handleExpandChat = useCallback(
    async (chatId: string) => {
      if (expandedChats.has(chatId)) {
        // Collapse: keep only first 4 matches (so button can appear again if there were more)
        setSearchResults((prev) => {
          if (!prev) return prev;
          const chatResults = prev.filter((r) => r.chatId === chatId);
          const otherResults = prev.filter((r) => r.chatId !== chatId);
          // Keep only first 4 matches for this chat (so we know if there are more)
          const limited = chatResults.slice(0, 4);
          return [...otherResults, ...limited];
        });
        setExpandedChats((prev) => {
          const next = new Set(prev);
          next.delete(chatId);
          return next;
        });
      } else {
        // Expand: fetch all matches
        setLoadingExpandedChats((prev) => {
          const next = new Set(prev);
          next.add(chatId);
          return next;
        });
        try {
          const request: BackgroundRequest = {
            action: "getAllMatchesForChat",
            query: searchQuery,
            chatId,
          };
          const resp = (await chrome.runtime.sendMessage(request)) as BackgroundResponse;
          if (resp?.success && "results" in resp && Array.isArray(resp.results)) {
            const allMatches = resp.results as SearchResult[];
            // Only update if we got results (defensive check)
            if (allMatches.length > 0) {
              setSearchResults((prev) => {
                if (!prev) return prev;
                // Preserve order: find where this chat's results were, replace them
                const result: SearchResult[] = [];
                let foundChat = false;
                for (const r of prev) {
                  if (r.chatId === chatId) {
                    // First time we encounter this chat, add all matches
                    if (!foundChat) {
                      result.push(...allMatches);
                      foundChat = true;
                    }
                    // Skip other matches for this chat (we've already added all)
                  } else {
                    result.push(r);
                  }
                }
                // If we didn't find the chat (shouldn't happen), add at end
                if (!foundChat) {
                  result.push(...allMatches);
                }
                return result;
              });
              setExpandedChats((prev) => {
                const next = new Set(prev);
                next.add(chatId);
                return next;
              });
            } else {
              log.warn(`No matches found for chat ${chatId} when expanding`);
            }
          } else {
            log.error("Failed to get all matches: invalid response", shapeOf(resp));
          }
        } catch (error) {
          log.error("Failed to load all matches:", error);
        } finally {
          setLoadingExpandedChats((prev) => {
            const next = new Set(prev);
            next.delete(chatId);
            return next;
          });
        }
      }
    },
    [expandedChats, searchQuery],
  );

  const handleExportSelected = useCallback(async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    await openExportModal(ids);
  }, [selectedIds, openExportModal]);

  const handleExportAll = useCallback(async () => {
    let ids: string[];
    let scopeNote: string | null = null;

    // If search results are active, export all unique chat IDs from search results
    if (searchResults && searchResults.length > 0) {
      const uniqueChatIds = new Set(searchResults.map((r) => r.chatId));
      ids = Array.from(uniqueChatIds);
      scopeNote = `Only the ${ids.length} chat(s) matching "${searchQuery}" are exported, not the whole archive.`;
    } else {
      // For paginated view, we need to fetch all matching chats
      // This is a special case - we'll fetch all chats matching the current filter
      try {
        const request: BackgroundRequest = {
          action: "getSyncedChatsMetadata",
          offset: 0,
          limit: 10000, // Large limit to get all chats
          filterProvider: filterProvider !== "all" ? filterProvider : undefined,
          filterCategory: filterCategory !== "all" ? filterCategory : undefined,
          sortBy,
          sortDirection,
        };
        const resp = await chrome.runtime.sendMessage(request);
        if (resp?.success && "data" in resp && Array.isArray(resp.data)) {
          ids = (resp.data as ChatMeta[]).map((c) => c.id);
        } else {
          ids = displayedChats.map((c) => c.id);
        }
      } catch {
        // Fallback to displayed chats if fetch fails
        ids = displayedChats.map((c) => c.id);
      }
    }

    if (ids.length === 0) return;
    await openExportModal(ids, scopeNote);
  }, [
    displayedChats,
    filterProvider,
    filterCategory,
    searchResults,
    searchQuery,
    sortBy,
    sortDirection,
    openExportModal,
  ]);

  const handleDeleteSelected = useCallback(async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (!confirm(`Delete ${ids.length} selected chat(s) from the archive?`)) return;
    await deleteChatsFromArchive(ids);
    setSelectedIds(new Set());
  }, [selectedIds, deleteChatsFromArchive]);

  // "Show fragments" after an import: every fragment, the newest sync first, from the first page.
  // The import just set the sync time of the chats it wrote, so they are at the top.
  const showFragments = useCallback(() => {
    importFocusTarget.current = "providerFilter";
    setActiveView("archive");
    setFilterProvider("fragment");
    setFilterCategory("all");
    setSortBy("lastSyncedTimestamp");
    setSortDirection("desc");
    setSearchQuery("");
    setChatPage(1);
    setImportModalOpen(false);
  }, []);

  const handleGoToChat = useCallback(
    async (chatId: string) => {
      await openChatInViewer(chatId);
    },
    [openChatInViewer],
  );

  return (
    <StatusContext.Provider value={{ text: statusText, color: statusColor, setStatus }}>
      <div className="flex h-screen bg-background">
        <Sidebar
          activeView={activeView}
          setActiveView={(view) => {
            // ARCHIVE while a walk is showing leaves it. Coming back from another view, say
            // Settings after a refusal, keeps the walk (HVN-196).
            if (view === "archive" && activeView === "archive" && walk.trail.length > 0) {
              walk.close();
            }
            setActiveView(view);
          }}
        />
        <div className="flex-1 ml-64 flex flex-col">
          <Header activeView={activeView} />

          <main className="flex-1 overflow-auto p-6 mt-16">
            {activeView === "providers" ? (
              <ProvidersView
                isActive={activeView === "providers"}
                onRefreshChats={loadChats}
                onOpenImportModal={(format) => {
                  // One write: a reset here would undo the provider's format (HVN-101)
                  importOpenerRef.current = document.activeElement as HTMLElement | null;
                  importFocusTarget.current = "opener";
                  setImportProviderFilter(format);
                  setImportModalOpen(true);
                }}
              />
            ) : activeView === "gallery" ? (
              <GalleryView />
            ) : activeView === "settings" ? (
              <SettingsView />
            ) : activeView === "manifesto" ? (
              <ManifestoView />
            ) : activeView === "starmap" ? (
              <StarmapView onOpenChatInViewer={openChatInViewer} />
            ) : walk.trail.length > 0 ? (
              <SimilarWalkView
                trail={walk.trail}
                titles={walk.titles}
                state={walk.state}
                searchQuery={searchQuery}
                selectedIds={selectedIds}
                openableById={openableById}
                onGoTo={walk.goTo}
                onClose={walk.close}
                onTableAction={handleTableAction}
                onToggleSelect={handleToggleSelect}
                onToggleSelectMultiple={handleToggleSelectMultiple}
                onExportSelected={handleExportSelected}
                onExportList={(ids, title) =>
                  openExportModal(
                    ids,
                    `Only the ${ids.length} ${ids.length === 1 ? "chat" : "chats"} similar to “${title}” are exported, not the whole archive.`,
                  )
                }
                onDeleteSelected={handleDeleteSelected}
                onEditMetadata={setMetadataModalChatId}
                onOpenSettings={() => setActiveView("settings")}
                onRetry={walk.rerun}
              />
            ) : (
              <ArchiveView
                displayedChats={displayedChats}
                totalChats={totalChats}
                searchResults={searchResults}
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                setSearchResults={setSearchResults}
                isSearching={isSearching}
                searchIndexRebuild={searchIndexRebuild}
                searchIndexIncomplete={searchIndexIncomplete}
                searchLimited={searchLimited}
                selectedIds={selectedIds}
                filterProvider={filterProvider}
                setFilterProvider={setFilterProvider}
                filterCategory={filterCategory}
                setFilterCategory={setFilterCategory}
                availableCategories={availableCategories}
                sortBy={sortBy}
                setSortBy={setSortBy}
                sortDirection={sortDirection}
                setSortDirection={setSortDirection}
                chatPage={chatPage}
                setChatPage={setChatPage}
                chatPageSize={chatPageSize}
                setChatPageSize={setChatPageSize}
                searchPage={searchPage}
                setSearchPage={setSearchPage}
                searchPageSize={searchPageSize}
                setSearchPageSize={setSearchPageSize}
                openableById={openableById}
                onImportClick={() => {
                  importOpenerRef.current = document.activeElement as HTMLElement | null;
                  importFocusTarget.current = "opener";
                  setImportModalOpen(true);
                  setImportProviderFilter(null);
                }}
                onExportSelected={handleExportSelected}
                onExportAll={handleExportAll}
                onDeleteSelected={handleDeleteSelected}
                onRefresh={loadChats}
                onTableAction={handleTableAction}
                onToggleSelect={handleToggleSelect}
                onToggleSelectMultiple={handleToggleSelectMultiple}
                onSearchResultAction={handleSearchResultAction}
                onOpenChatInProvider={openChatInProvider}
                onOpenExportModal={openExportModal}
                expandedChats={expandedChats}
                loadingExpandedChats={loadingExpandedChats}
                onExpandChat={handleExpandChat}
                showSimilar={hasEmbeddings}
              />
            )}
          </main>
        </div>
      </div>
      {undoBatch && (
        <UndoToast
          count={undoBatch.chatIds.length}
          expiresAt={undoBatch.expiresAt}
          onUndo={undoDelete}
          onDismiss={dismissUndo}
        />
      )}
      <ExportModal
        open={isExportModalOpen}
        onOpenChange={setExportModalOpen}
        exportModalIds={exportModalIds}
        exportOptions={exportOptions}
        scopeNote={exportModalScopeNote}
        onStatus={setStatus}
        onExportChatById={exportChatById}
        onClose={() => {
          setExportModalOpen(false);
          setExportModalIds(null);
          setExportModalScopeNote(null);
        }}
      />
      <ImportModal
        open={isImportModalOpen}
        onOpenChange={setImportModalOpen}
        importProviderFilter={importProviderFilter}
        onLoadChats={loadChats}
        onShowFragments={showFragments}
        onCloseAutoFocus={(event) => {
          // Radix has no trigger to return to: say where focus goes (the opener, else the filter)
          event.preventDefault();
          const target =
            importFocusTarget.current === "providerFilter"
              ? document.getElementById("filterProvider")
              : importOpenerRef.current;
          importFocusTarget.current = "opener";
          if (target?.isConnected) target.focus();
        }}
      />
      <GoToChatModal
        open={isGoToChatModalOpen}
        onOpenChange={setGoToChatModalOpen}
        onConfirm={handleGoToChat}
      />
      {metadataModalChatId && (
        <MetadataModal
          chatId={metadataModalChatId}
          chatTitle={
            displayedChats.find((c) => c.id === metadataModalChatId)?.metaTitle ||
            displayedChats.find((c) => c.id === metadataModalChatId)?.title ||
            searchResults?.find((r) => r.chatId === metadataModalChatId)?.metaTitle ||
            searchResults?.find((r) => r.chatId === metadataModalChatId)?.chatTitle ||
            walk.titles[metadataModalChatId] ||
            ""
          }
          open={!!metadataModalChatId}
          onClose={() => setMetadataModalChatId(null)}
          onMetadataSaved={(chatId, metaTitle) => {
            setDisplayedChats((prev) =>
              prev.map((c) => (c.id === chatId ? { ...c, metaTitle: metaTitle || undefined } : c)),
            );
            // A walk asks again: the titles change, and a chat given metadata may now be queued
            if (walk.trail.length > 0) walk.rerun();
          }}
        />
      )}
    </StatusContext.Provider>
  );
};

// --- Mount Application ---
const container = document.getElementById("app");
if (container) {
  const root = createRoot(container);
  root.render(<App />);
}
