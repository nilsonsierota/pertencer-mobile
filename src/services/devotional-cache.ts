import type { QueryClient } from "@tanstack/react-query";
import type { Book, Chapter, DevotionalProgressSnapshot, UserDevotional } from "../types";

const campoGrandeOffset = 4 * 60 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;
export const devotionalResponseStaleTime = 5 * 60 * 1000;

export function getTodayDateKey(timestamp = Date.now()): string {
  return new Date(timestamp - campoGrandeOffset).toISOString().slice(0, 10);
}

export function getDevotionalStaleTime(updatedAt: number): number {
  const startOfDay = Date.parse(`${getTodayDateKey(updatedAt)}T00:00:00.000Z`) + campoGrandeOffset;
  return startOfDay + dayMs - updatedAt;
}

interface ProgressCacheUpdate {
  userId: string;
  planId: string;
  bookId: string;
  chapterId: string;
  devotional: UserDevotional;
  progress: DevotionalProgressSnapshot | null;
}

export async function updateDevotionalProgressCache(client: QueryClient, input: ProgressCacheUpdate): Promise<void> {
  const booksKey = ["books", input.planId, input.userId];
  const chaptersKey = ["chapters", input.bookId, input.userId];
  const responseKey = ["userDevotional", input.userId, input.chapterId];
  const historyKey = ["search", input.userId, "history"];
  const resultsKey = ["search", input.userId, "results"];
  const booksWereFetching = client.getQueryState(booksKey)?.fetchStatus === "fetching";
  const chaptersWereFetching = client.getQueryState(chaptersKey)?.fetchStatus === "fetching";

  await Promise.all([booksKey, chaptersKey, responseKey, historyKey, resultsKey].map(queryKey =>
    client.cancelQueries({ queryKey, exact: queryKey !== resultsKey })
  ));

  const booksState = client.getQueryState<Book[]>(booksKey);
  const chaptersState = client.getQueryState<Chapter[]>(chaptersKey);
  const today = getTodayDateKey();
  const dayChanged = Boolean(booksState?.dataUpdatedAt && getTodayDateKey(booksState.dataUpdatedAt) !== today);
  const completed = input.progress?.doneChapterIds ? new Set(input.progress.doneChapterIds) : null;
  const progress = input.progress;

  if (booksState?.data && progress) {
    client.setQueryData<Book[]>(booksKey, books => books?.map(book => {
      if (book.id !== progress.bookId) return book;
      const totalChapters = book.catalogChapterCount ??
        (progress.totalCount > 0 ? progress.totalCount : book.totalChapters);
      return {
        ...book,
        totalChapters,
        doneChapters: progress.doneCount,
        donePercentage: totalChapters > 0 ? Math.round((progress.doneCount / totalChapters) * 100) : 0,
      };
    }), { updatedAt: booksState.dataUpdatedAt });
  }

  if (chaptersState?.data) {
    client.setQueryData<Chapter[]>(chaptersKey, chapters => chapters?.map(chapter => ({
      ...chapter,
      isToday: chapter.devotionalDate?.split("T")[0] === today,
      done: completed ? completed.has(chapter.id) : chapter.id === input.chapterId ? input.devotional.done : chapter.done,
    })), { updatedAt: chaptersState.dataUpdatedAt });
  }

  client.setQueryData(responseKey, input.devotional);
  void client.invalidateQueries({ queryKey: historyKey, exact: true, refetchType: "none" });
  void client.invalidateQueries({ queryKey: resultsKey, refetchType: "none" });
  if (!completed || chaptersWereFetching || chaptersState?.isInvalidated) {
    void client.invalidateQueries({ queryKey: chaptersKey, exact: true });
  }
  if (dayChanged || !progress || booksWereFetching || booksState?.isInvalidated) {
    void client.invalidateQueries({ queryKey: booksKey, exact: true });
  }
}
