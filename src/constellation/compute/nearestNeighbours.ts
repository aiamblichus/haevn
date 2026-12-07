import type { ConstellationVector } from "../core/types";

/** One chat's closeness to the chat asked about: cosine similarity, from -1 (opposite) to 1 (same way). */
export interface ChatSimilarity {
  chatId: string;
  score: number;
}

function norm(vector: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < vector.length; i++) sum += vector[i] * vector[i];
  return Math.sqrt(sum);
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The `k` candidates nearest to `target` by cosine similarity, closest first (HVN-196).
 *
 * The target itself and every id in `exclude` are left out before the cut, so `k` is what comes
 * back whenever `k` candidates remain. Only candidates of the target's dimensionality are compared;
 * the caller is expected to have kept to one embedding model already. A zero vector has no
 * direction, so it scores 0 against everything. Ties are ordered by chat id, so one archive always
 * gives the same list. No browser APIs: the starmap worker calls this with the vectors it read.
 */
export function nearestNeighbours(
  target: ConstellationVector,
  candidates: readonly ConstellationVector[],
  k: number,
  exclude: ReadonlySet<string> = new Set(),
): ChatSimilarity[] {
  const dim = target.vector.length;
  const targetNorm = norm(target.vector);
  const scored: ChatSimilarity[] = [];

  for (const candidate of candidates) {
    if (candidate.chatId === target.chatId || exclude.has(candidate.chatId)) continue;
    if (candidate.vector.length !== dim) continue;

    let dot = 0;
    for (let i = 0; i < dim; i++) dot += target.vector[i] * candidate.vector[i];
    const candidateNorm = norm(candidate.vector);
    const score = targetNorm === 0 || candidateNorm === 0 ? 0 : dot / (targetNorm * candidateNorm);
    scored.push({ chatId: candidate.chatId, score });
  }

  scored.sort((a, b) => b.score - a.score || compareIds(a.chatId, b.chatId));
  return scored.slice(0, Math.max(0, k));
}
