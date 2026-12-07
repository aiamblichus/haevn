/**
 * The similar-chats walk (HVN-196) lives in the archive's URL hash: `#similar=A,B,C` is a walk
 * that started at A and is now showing the chats similar to C. A reload keeps it, browser Back
 * steps back through it, and the viewer links to `options.html#similar=<id>`.
 */

const KEY = "similar=";

/** The trail a hash holds, oldest first; empty when the hash holds none. */
export function parseWalkHash(hash: string): string[] {
  const body = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!body.startsWith(KEY)) return [];
  const ids: string[] = [];
  for (const part of body.slice(KEY.length).split(",")) {
    if (!part) continue;
    try {
      ids.push(decodeURIComponent(part));
    } catch {
      // A hand-typed hash with a broken escape: leave that step out
    }
  }
  return ids;
}

/** The hash for a trail: "" for none, so the archive's URL is plain again. */
export function walkHash(trail: string[]): string {
  return trail.length === 0 ? "" : `#${KEY}${trail.map(encodeURIComponent).join(",")}`;
}

/**
 * The trail after stepping to a chat. A chat already on the trail cuts it back to that chat, so
 * walking in a circle does not grow the trail.
 */
export function stepTrail(trail: string[], chatId: string): string[] {
  const at = trail.indexOf(chatId);
  return at === -1 ? [...trail, chatId] : trail.slice(0, at + 1);
}

/**
 * The trail's earlier steps as the crumbs show them: all of them up to four, else the first, a gap
 * with the number left out, and the last two.
 */
export function crumbsOf(
  earlier: string[],
): Array<{ id: string; index: number } | { gap: number }> {
  if (earlier.length <= 4) return earlier.map((id, index) => ({ id, index }));
  const last = earlier.length - 1;
  return [
    { id: earlier[0], index: 0 },
    { gap: earlier.length - 3 },
    { id: earlier[last - 1], index: last - 1 },
    { id: earlier[last], index: last },
  ];
}

/**
 * How long a neighbour's closeness bar is, from 0 to 1: its cosine against the closest one in the
 * list, from zero. The cosine itself depends on the embedding model (one model's unrelated chats
 * score 0.2, another's 0.7), so the list's own top is the only scale that means the same thing
 * everywhere.
 */
export function closenessOf(score: number, top: number): number {
  if (!(top > 0) || !(score > 0)) return 0;
  return Math.min(1, score / top);
}
