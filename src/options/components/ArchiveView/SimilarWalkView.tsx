import { parseEntities } from "parse-entities";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Card, CardContent } from "../../../components/ui/card";
import type { SimilarChatListItem } from "../../../types/messaging";
import type { WalkState } from "../../hooks/useSimilarWalk";
import { closenessOf, crumbsOf } from "../../similarWalk";
import { ICONS, Icon } from "../../utils";
import { ChatTableHeader } from "./ChatTableHeader";
import { ChatTableRow } from "./ChatTableRow";
import { Pagination } from "./Pagination";

interface SimilarWalkViewProps {
  trail: string[];
  titles: Record<string, string>;
  state: WalkState | null;
  /** The search under the walk, if any: the first crumb goes back to its results. */
  searchQuery: string;
  selectedIds: Set<string>;
  openableById: Record<string, boolean>;
  onGoTo: (index: number) => void;
  onClose: () => void;
  onTableAction: (action: string, id: string) => void;
  onToggleSelect: (id: string, checked: boolean) => void;
  onToggleSelectMultiple: (ids: string[], checked: boolean) => void;
  onExportSelected: () => void;
  onExportList: (ids: string[], title: string) => void;
  onDeleteSelected: () => void;
  onEditMetadata: (chatId: string) => void;
  onOpenSettings: () => void;
  onRetry: () => void;
}

const titleText = (title: string | undefined) => parseEntities(title || "") || "(Untitled)";

/**
 * The archive showing the chats nearest to one chat (HVN-196): a trail of the chats walked
 * through, the list of neighbours as archive rows, and a way back. Nothing here calls an endpoint.
 */
export const SimilarWalkView = ({
  trail,
  titles,
  state,
  searchQuery,
  selectedIds,
  openableById,
  onGoTo,
  onClose,
  onTableAction,
  onToggleSelect,
  onToggleSelectMultiple,
  onExportSelected,
  onExportList,
  onDeleteSelected,
  onEditMetadata,
  onOpenSettings,
  onRetry,
}: SimilarWalkViewProps) => {
  const current = trail[trail.length - 1];
  const currentTitle = titleText(
    (state && "chat" in state ? state.chat?.title : undefined) || titles[current],
  );
  // A chat the archive does not hold has no title to show: the heading says only what this is
  const heading =
    state?.status === "refused" && state.code === "NOT_FOUND" && !state.chat
      ? "Similar chats"
      : `Similar to ${currentTitle}`;
  const similar: SimilarChatListItem[] = state?.status === "ready" ? state.similar : [];
  const backLabel = searchQuery ? "Back to search" : "Back to archive";

  // Each step puts focus on the heading, so the keyboard starts again from the top of the list
  // and a screen reader says where it is
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (current) headingRef.current?.focus();
  }, [current]);

  // Each chat's list starts at its first page. A list shortened by a delete keeps a page in range.
  const [pageSize, setPageSize] = useState(25);
  const [paging, setPaging] = useState({ chatId: current, page: 1 });
  const lastPage = Math.max(1, Math.ceil(similar.length / pageSize));
  const page = paging.chatId === current ? Math.min(paging.page, lastPage) : 1;
  const shown = similar.slice((page - 1) * pageSize, page * pageSize);
  const shownIds = shown.map((c) => c.id);
  // As in the archive, a selection does not follow to another page
  const turnTo = (next: number) => {
    onToggleSelectMultiple(shownIds, false);
    setPaging({ chatId: current, page: next });
  };

  const isAllSelected = shown.length > 0 && shown.every((c) => selectedIds.has(c.id));
  const top = similar.length > 0 ? similar[0].score : 0;
  const crumbs = useMemo(() => crumbsOf(trail.slice(0, -1)), [trail]);

  return (
    // Inline-size containment: a long title must truncate, not widen the page. The page's flex
    // column takes its least width from its content, and these rows, unlike the archive's
    // virtualized ones, are in the flow.
    <div className="flex flex-col h-full min-w-0 [contain:inline-size]">
      <div className="space-y-2 mb-4 flex-shrink-0">
        {/* The trail, then the heading, each with the full width; the list's actions sit
            beside the short line under the heading */}
        <nav aria-label="Similar chats trail">
          <ol className="flex flex-wrap items-center gap-x-1 gap-y-1 text-sm text-muted-foreground min-w-0">
            <li>
              <button
                type="button"
                className="hover:text-foreground hover:underline"
                onClick={onClose}
              >
                {searchQuery ? `Search “${searchQuery}”` : "Archive"}
              </button>
            </li>
            {crumbs.map((crumb) =>
              "gap" in crumb ? (
                <li key="gap" className="flex items-center gap-1">
                  <span aria-hidden="true">›</span>
                  <span title={`${crumb.gap} more steps`}>…</span>
                </li>
              ) : (
                <li key={`${crumb.index}-${crumb.id}`} className="flex items-center gap-1 min-w-0">
                  <span aria-hidden="true">›</span>
                  <button
                    type="button"
                    className="max-w-[14rem] truncate hover:text-foreground hover:underline"
                    title={titleText(titles[crumb.id])}
                    onClick={() => onGoTo(crumb.index)}
                  >
                    {titles[crumb.id] === undefined ? "…" : titleText(titles[crumb.id])}
                  </button>
                </li>
              ),
            )}
            <li aria-hidden="true">›</li>
          </ol>
        </nav>
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-lg font-semibold text-foreground truncate outline-none"
          title={currentTitle}
        >
          {heading}
        </h2>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="grow basis-64 min-w-0 text-xs text-muted-foreground">
            Closest first, compared by their metadata on this computer.
          </p>
          <div className="flex gap-2 flex-wrap">
            {current && (
              <Button
                variant="outline"
                size="sm"
                title="Open in Viewer"
                onClick={() => onTableAction("open_viewer", current)}
              >
                <Icon icon={ICONS.open_viewer} svgClass="w-4 h-4 mr-2" />
                Open
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={selectedIds.size === 0}
              onClick={onExportSelected}
            >
              Export Selected
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={similar.length === 0}
              onClick={() =>
                onExportList(
                  similar.map((c) => c.id),
                  currentTitle,
                )
              }
            >
              Export List
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={selectedIds.size === 0}
              onClick={onDeleteSelected}
            >
              Delete Selected
            </Button>
            <Button size="sm" variant="outline" onClick={onClose}>
              <Icon icon={ICONS.clear} svgClass="w-4 h-4 mr-2" />
              {backLabel}
            </Button>
          </div>
        </div>
      </div>

      {!state || state.status === "loading" ? (
        <div className="flex-1 min-h-0 flex items-center justify-center">
          <div role="status" className="flex flex-col items-center gap-3">
            <div className="relative w-8 h-8">
              <div className="absolute inset-0 border-4 border-haevn-teal/20 rounded-full"></div>
              <div className="absolute inset-0 border-4 border-transparent border-t-haevn-teal rounded-full animate-spin"></div>
            </div>
            <p className="text-sm text-haevn-teal-light font-medium">FINDING SIMILAR CHATS...</p>
          </div>
        </div>
      ) : state.status === "refused" ? (
        <Refusal
          state={state}
          backLabel={backLabel}
          onClose={onClose}
          onEditMetadata={onEditMetadata}
          onOpenSettings={onOpenSettings}
          onRetry={onRetry}
        />
      ) : similar.length === 0 ? (
        <div role="status" className="text-sm text-muted-foreground">
          No other chat has an embedding made by the same model and endpoint as this one yet. Others
          are added as the embedding queue reaches them.
        </div>
      ) : (
        <Card className="flex-1 flex flex-col min-h-0">
          <CardContent className="p-0 flex-1 flex flex-col min-h-0">
            <div className="flex-shrink-0">
              <ChatTableHeader
                isAllSelected={isAllSelected}
                onSelectAll={(checked) => onToggleSelectMultiple(shownIds, checked)}
                titleLabel="Closeness and title"
                dateFromXl
              />
            </div>
            <ul
              key={`${current}-${page}-${pageSize}`}
              aria-label={`Chats similar to ${currentTitle}`}
              className="flex-1 min-h-0 overflow-y-auto"
            >
              {shown.map((chat) => {
                const isOpenWebUI = (chat.source || "").includes("openwebui");
                return (
                  <li key={chat.id}>
                    <ChatTableRow
                      chat={chat}
                      isSelected={selectedIds.has(chat.id)}
                      onToggleSelect={onToggleSelect}
                      onAction={onTableAction}
                      canOpenProvider={
                        isOpenWebUI
                          ? !!chat.params?.openwebui_origin || !!openableById[chat.id]
                          : true
                      }
                      showSimilar
                      closeness={{ score: chat.score, fraction: closenessOf(chat.score, top) }}
                    />
                  </li>
                );
              })}
            </ul>
            <div className="flex-shrink-0 p-2 border-t">
              <Pagination
                page={page}
                pageSize={pageSize}
                total={similar.length}
                onPageChange={turnTo}
                onPageSizeChange={(size) => {
                  setPageSize(size);
                  turnTo(1);
                }}
              />
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};

/** Why there is no list, and the one thing to do about it. */
const Refusal = ({
  state,
  backLabel,
  onClose,
  onEditMetadata,
  onOpenSettings,
  onRetry,
}: {
  state: Extract<WalkState, { status: "refused" }>;
  backLabel: string;
  onClose: () => void;
  onEditMetadata: (chatId: string) => void;
  onOpenSettings: () => void;
  onRetry: () => void;
}) => {
  const message =
    state.code === "NOT_FOUND"
      ? "This chat is not in the archive any more. If you have just deleted it, Undo brings it back."
      : state.code === "INTERNAL" || state.code === "BAD_REQUEST"
        ? `Could not find similar chats: ${state.message}`
        : state.message;
  return (
    <div
      role="status"
      className="rounded-md border border-primary/50 bg-primary/10 px-3 py-2 text-sm text-foreground space-y-2"
    >
      <p>{message}</p>
      <div className="flex flex-wrap gap-2">
        {state.code === "NO_METADATA" && (
          <Button variant="outline" onClick={() => onEditMetadata(state.chatId)}>
            <Icon icon={ICONS.tag} svgClass="w-4 h-4 mr-2" />
            Edit Metadata
          </Button>
        )}
        {(state.code === "EMBEDDINGS_OFF" || state.code === "NO_EMBEDDING") && (
          <Button variant="outline" onClick={onOpenSettings}>
            <Icon icon={ICONS.settings} svgClass="w-4 h-4 mr-2" />
            Open Settings
          </Button>
        )}
        {state.code !== "NOT_FOUND" && (
          <Button variant="outline" onClick={onRetry}>
            Try Again
          </Button>
        )}
        {state.code === "NOT_FOUND" && (
          <Button variant="outline" onClick={onClose}>
            {backLabel}
          </Button>
        )}
      </div>
    </div>
  );
};
