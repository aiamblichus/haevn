import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BackgroundRequest,
  FindSimilarChatsResponse,
  SimilarChatListItem,
  SimilarChatsRefusalCode,
  SimilarChatTarget,
} from "../../types/messaging";
import { log } from "../../utils/logger";
import { parseWalkHash, stepTrail, walkHash } from "../similarWalk";

export type WalkState =
  | { status: "loading"; chatId: string }
  | {
      status: "ready";
      chatId: string;
      chat: SimilarChatTarget;
      similar: SimilarChatListItem[];
    }
  | {
      status: "refused";
      chatId: string;
      code: SimilarChatsRefusalCode;
      message: string;
      chat?: SimilarChatTarget;
    };

export interface SimilarWalk {
  /** The chats walked through, oldest first; the last is the one whose neighbours are listed. */
  trail: string[];
  state: WalkState | null;
  /** Titles of chats on the trail, as far as they are known. */
  titles: Record<string, string>;
  /** Show the chats similar to this one: the first step from the archive, or the next one. */
  step: (chatId: string) => void;
  /** Go back to an earlier step of the trail. */
  goTo: (index: number) => void;
  /** Leave the walk for the archive (or the search results under it). */
  close: () => void;
  /** Take deleted chats out of the list; one emptied that way is asked for again. */
  removeChats: (chatIds: string[]) => void;
  /** Ask again for the current chat, keeping the list on screen meanwhile. */
  rerun: () => void;
}

/**
 * The similar-chats walk of the archive (HVN-196). The trail is in the URL hash, so a reload keeps
 * it and browser Back steps back; each step asks the service worker for the current chat's
 * neighbours. Nothing here calls an endpoint.
 */
export function useSimilarWalk(): SimilarWalk {
  const [trail, setTrail] = useState<string[]>(() => parseWalkHash(window.location.hash));
  const [state, setState] = useState<WalkState | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [rerunKey, setRerunKey] = useState(0);
  const current = trail.length > 0 ? trail[trail.length - 1] : undefined;
  const stateRef = useRef(state);
  stateRef.current = state;

  // Browser Back and Forward, and a hash typed by hand
  useEffect(() => {
    const onNavigate = () => setTrail(parseWalkHash(window.location.hash));
    window.addEventListener("popstate", onNavigate);
    window.addEventListener("hashchange", onNavigate);
    return () => {
      window.removeEventListener("popstate", onNavigate);
      window.removeEventListener("hashchange", onNavigate);
    };
  }, []);

  const navigate = useCallback((next: string[]) => {
    const { pathname, search } = window.location;
    window.history.pushState(null, "", `${pathname}${search}${walkHash(next)}`);
    setTrail(next);
  }, []);

  const step = useCallback(
    (chatId: string) => navigate(stepTrail(parseWalkHash(window.location.hash), chatId)),
    [navigate],
  );
  const goTo = useCallback(
    (index: number) => navigate(parseWalkHash(window.location.hash).slice(0, index + 1)),
    [navigate],
  );
  const close = useCallback(() => navigate([]), [navigate]);

  // Ask for the current chat's neighbours. A rerun for the same chat keeps the list on screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: rerunKey asks again on purpose
  useEffect(() => {
    if (!current) {
      setState(null);
      return;
    }
    let cancelled = false;
    const shown = stateRef.current;
    if (!shown || shown.chatId !== current || shown.status !== "ready") {
      setState({ status: "loading", chatId: current });
    }
    const request: BackgroundRequest = { action: "findSimilarChats", chatId: current };
    chrome.runtime
      .sendMessage(request)
      .then((resp: FindSimilarChatsResponse | undefined) => {
        if (cancelled) return;
        if (!resp) {
          setState({
            status: "refused",
            chatId: current,
            code: "INTERNAL",
            message: "No response from the background. Reload the page and try again.",
          });
          return;
        }
        if (resp.chat) {
          const chat = resp.chat;
          setTitles((prev) => ({ ...prev, [chat.id]: chat.title }));
        }
        setState(
          resp.success
            ? { status: "ready", chatId: current, chat: resp.chat, similar: resp.similar }
            : {
                status: "refused",
                chatId: current,
                code: resp.errorCode,
                message: resp.error,
                chat: resp.chat,
              },
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        log.error("[Options] findSimilarChats failed", err);
        setState({
          status: "refused",
          chatId: current,
          code: "INTERNAL",
          message: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [current, rerunKey]);

  // Neighbours' titles are known from the list; earlier steps after a reload are not
  useEffect(() => {
    if (state?.status !== "ready") return;
    setTitles((prev) => {
      const next = { ...prev };
      for (const item of state.similar) next[item.id] = item.metaTitle || item.title;
      return next;
    });
  }, [state]);

  const missingTitles = trail.filter((id) => id !== current && !(id in titles)).join(",");
  useEffect(() => {
    if (!missingTitles) return;
    const chatIds = missingTitles.split(",");
    chrome.runtime
      .sendMessage({ action: "getMetadataForChats", chatIds } as BackgroundRequest)
      .then((resp) => {
        const found = (resp?.success ? resp.data : {}) as Record<string, { title?: string }>;
        setTitles((prev) => {
          const next = { ...prev };
          // An id with no metadata title gets "" so it is not asked for again
          for (const id of chatIds) next[id] = found?.[id]?.title || next[id] || "";
          return next;
        });
      })
      .catch(() => {});
  }, [missingTitles]);

  const removeChats = useCallback((chatIds: string[]) => {
    const shown = stateRef.current;
    if (shown?.status !== "ready") return;
    const gone = new Set(chatIds);
    const similar = shown.similar.filter((item) => !gone.has(item.id));
    if (similar.length === shown.similar.length) return;
    if (similar.length === 0) {
      // Every neighbour deleted: ask again, so the list fills from the chats still here
      setState({ status: "loading", chatId: shown.chatId });
      setRerunKey((k) => k + 1);
      return;
    }
    setState({ ...shown, similar });
  }, []);

  // Leaving the walk (Close, the Archive crumb, or browser Back) gives focus back to the Similar
  // button it started from, when that row is on screen, else to the search box
  const startedFrom = useRef<string | undefined>(trail[0]);
  useEffect(() => {
    if (trail.length > 0) {
      startedFrom.current = trail[0];
      return;
    }
    const from = startedFrom.current;
    if (!from) return;
    startedFrom.current = undefined;
    requestAnimationFrame(() => {
      const button = document.querySelector<HTMLElement>(
        `[data-similar-for="${CSS.escape(from)}"]`,
      );
      (button ?? document.getElementById("archiveSearch"))?.focus();
    });
  }, [trail]);

  const rerun = useCallback(() => setRerunKey((k) => k + 1), []);

  return { trail, state, titles, step, goTo, close, removeChats, rerun };
}
