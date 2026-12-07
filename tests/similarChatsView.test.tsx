import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { ChatTableRow } from "../src/options/components/ArchiveView/ChatTableRow";
import { SimilarWalkView } from "../src/options/components/ArchiveView/SimilarWalkView";
import type { WalkState } from "../src/options/hooks/useSimilarWalk";
import { registerAllProviders } from "../src/providers/index";

// HVN-196: what the archive draws for Similar Chats. The rows offer it only when asked to (the
// archive holds an embedding), and each state of the list says what it is.

beforeAll(() => {
  registerAllProviders();
  (
    globalThis as unknown as { chrome: { runtime: { getURL: (p: string) => string } } }
  ).chrome.runtime.getURL = (path: string) => `chrome-extension://test/${path}`;
});

const noop = () => {};

function walkMarkup(state: WalkState | null, trail = ["t"], searchQuery = ""): string {
  return renderToStaticMarkup(
    <SimilarWalkView
      trail={trail}
      titles={{ a: "First step" }}
      state={state}
      searchQuery={searchQuery}
      selectedIds={new Set()}
      openableById={{}}
      onGoTo={noop}
      onClose={noop}
      onTableAction={noop}
      onToggleSelect={noop}
      onToggleSelectMultiple={noop}
      onExportSelected={noop}
      onExportList={noop}
      onDeleteSelected={noop}
      onEditMetadata={noop}
      onOpenSettings={noop}
      onRetry={noop}
    />,
  );
}

const chat = { id: "t", source: "claude", title: "Target chat" };

describe("the archive row's Similar Chats button", () => {
  const row = (showSimilar: boolean) =>
    renderToStaticMarkup(
      <ChatTableRow
        chat={{ id: "c1", source: "claude", title: "A chat" }}
        isSelected={false}
        onToggleSelect={noop}
        onAction={noop}
        showSimilar={showSimilar}
      />,
    );

  it("is there when the archive holds an embedding, and marks its chat for focus", () => {
    expect(row(true)).toContain('title="Similar Chats"');
    expect(row(true)).toContain('data-similar-for="c1"');
  });

  it("is absent otherwise, and the row is drawn as before", () => {
    expect(row(false)).not.toContain("Similar Chats");
    expect(row(false)).toContain("gap-1");
    expect(row(false)).not.toContain("hidden xl:flex");
  });
});

describe("the similar-chats view", () => {
  it("says it is looking while the list loads", () => {
    const html = walkMarkup({ status: "loading", chatId: "t" });
    expect(html).toContain('role="status"');
    expect(html).toContain("FINDING SIMILAR CHATS");
  });

  it("lists the neighbours closest first, each with a closeness bar against the closest", () => {
    const html = walkMarkup({
      status: "ready",
      chatId: "t",
      chat,
      similar: [
        { id: "a", source: "claude", title: "Near", score: 0.8 },
        { id: "b", source: "chatgpt", title: "Farther", score: 0.4 },
      ],
    });
    expect(html).toContain("Similar to Target chat");
    expect(html.indexOf("Near")).toBeLessThan(html.indexOf("Farther"));
    expect(html).toContain('aria-label="Closeness 0.80"');
    expect(html).toContain("width:100%");
    expect(html).toContain("width:50%");
    // Each row can be followed again
    expect(html).toContain('data-similar-for="a"');
    // The date gives way to the title below 1280px (HVN-194), in the list only
    expect(html).toContain("hidden xl:flex");
    expect(html).toContain("hidden xl:table-cell");
  });

  it("has its own sentence for an empty list", () => {
    const html = walkMarkup({ status: "ready", chatId: "t", chat, similar: [] });
    expect(html).toContain("No other chat has an embedding made by the same model and endpoint");
  });

  it("offers the metadata editor for a chat with no metadata", () => {
    const html = walkMarkup({
      status: "refused",
      chatId: "t",
      code: "NO_METADATA",
      message: "This chat has no metadata yet, so it has no embedding.",
      chat,
    });
    expect(html).toContain("This chat has no metadata yet");
    expect(html).toContain("Edit Metadata");
    expect(html).toContain("Similar to Target chat");
  });

  it("sends a user to Settings when embeddings are off or not made yet, with the service's words", () => {
    for (const code of ["EMBEDDINGS_OFF", "NO_EMBEDDING"] as const) {
      const html = walkMarkup({ status: "refused", chatId: "t", code, message: `Why: ${code}` });
      expect(html).toContain(`Why: ${code}`);
      expect(html).toContain("Open Settings");
      expect(html).not.toContain("Edit Metadata");
    }
  });

  it("words a deleted chat itself, and points at Undo", () => {
    const html = walkMarkup({
      status: "refused",
      chatId: "t",
      code: "NOT_FOUND",
      message: "Chat not found: t",
    });
    expect(html).toContain("not in the archive any more");
    expect(html).toContain("Undo");
    expect(html).not.toContain("Chat not found: t");
    expect(html).toContain(">Similar chats</h2>");
  });

  it("shows the trail with a way back to the archive, or to the search under it", () => {
    const html = walkMarkup({ status: "loading", chatId: "t" }, ["a", "t"]);
    expect(html).toContain('aria-label="Similar chats trail"');
    expect(html).toContain(">Archive<");
    expect(html).toContain("First step");
    expect(html).toContain("Back to archive");

    const fromSearch = walkMarkup({ status: "loading", chatId: "t" }, ["t"], "pasta");
    expect(fromSearch).toContain("Search “pasta”");
    expect(fromSearch).toContain("Back to search");
  });
});

describe("a long list of neighbours", () => {
  it("shows the first page of 25 and says how many there are", () => {
    const similar = Array.from({ length: 60 }, (_, i) => ({
      id: `n${i}`,
      source: "claude",
      title: `Neighbour ${i}`,
      score: 0.9 - i / 100,
    }));
    const markup = walkMarkup({ status: "ready", chatId: "t", chat, similar });
    expect(markup.match(/<li><div/g)).toHaveLength(25);
    expect(markup).toContain("Neighbour 24<");
    expect(markup).not.toContain("Neighbour 25<");
    expect(markup.replaceAll("<!-- -->", "")).toContain("1-25 of 60");
  });
});
