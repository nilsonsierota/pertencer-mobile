import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { getDevotionalStaleTime, updateDevotionalProgressCache } from "../../services/devotional-cache";
import type { UserDevotional } from "../../types";

it("expires the daily highlights at midnight in Campo Grande", () => {
  expect(getDevotionalStaleTime(Date.parse("2026-12-04T03:59:00Z"))).toBe(60_000);
  expect(getDevotionalStaleTime(Date.parse("2026-12-04T04:00:00Z"))).toBe(24 * 60 * 60 * 1000);
});

it("restarts an in-flight list refresh after applying the committed progress", async () => {
  const client = new QueryClient();
  const chapter = { id: "chapter-a", done: false };
  const chaptersKey = ["chapters", "book-a", "user-a"];
  const refreshed = [{ ...chapter, done: true }, { id: "chapter-b", done: false }];
  client.setQueryData(chaptersKey, [chapter]);
  const queryFn = jest.fn()
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce(refreshed);
  const observer = new QueryObserver(client, { queryKey: chaptersKey, queryFn, staleTime: Infinity });
  const unsubscribe = observer.subscribe(() => {});
  const refresh = observer.refetch();

  try {
    await updateDevotionalProgressCache(client, {
      userId: "user-a", planId: "plan-a", bookId: "book-a", chapterId: "chapter-a",
      devotional: { id: "answer-a", done: true } as UserDevotional,
      progress: { bookId: "book-a", doneCount: 1, totalCount: 2, doneChapterIds: ["chapter-a"] },
    });
    await refresh;
    expect(queryFn).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(chaptersKey)).toEqual(refreshed);
  } finally {
    unsubscribe();
    client.clear();
  }
});

it("updates only the saved user's views with committed progress and preserves cache age", async () => {
  const client = new QueryClient();
  const today = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const updatedAt = Date.now() - 10_000;
  const chaptersKey = ["chapters", "book-a", "user-a"];
  const booksKey = ["books", "plan-a", "user-a"];
  const otherUserKey = ["chapters", "book-a", "user-b"];
  const chapter = { id: "chapter-a", done: false, devotionalDate: today, isToday: true };
  const book = { id: "book-a", doneChapters: 0, catalogChapterCount: 2, totalChapters: 2, donePercentage: 0 };
  const devotional = { id: "answer-a", chapterId: "chapter-a", userId: "user-a", done: true } as UserDevotional;
  const historyKey = ["search", "user-a", "history"];
  const otherHistoryKey = ["search", "user-b", "history"];
  client.setQueryData(chaptersKey, [chapter], { updatedAt });
  client.setQueryData(booksKey, [book], { updatedAt });
  client.setQueryData(otherUserKey, [chapter]);
  client.setQueryData(historyKey, []);
  client.setQueryData(otherHistoryKey, []);

  try {
    await updateDevotionalProgressCache(client, {
      userId: "user-a", planId: "plan-a", bookId: "book-a", chapterId: "chapter-a", devotional,
      progress: { bookId: "book-a", doneCount: 1, totalCount: 1, doneChapterIds: ["chapter-a"] },
    });
    expect(client.getQueryData(chaptersKey)).toEqual([{ ...chapter, done: true }]);
    expect(client.getQueryData(booksKey)).toEqual([{ ...book, doneChapters: 1, donePercentage: 50 }]);
    expect(client.getQueryData(otherUserKey)).toEqual([chapter]);
    expect(client.getQueryData(["userDevotional", "user-a", "chapter-a"])).toEqual(devotional);
    expect(client.getQueryState(chaptersKey)?.dataUpdatedAt).toBe(updatedAt);
    expect(client.getQueryState(booksKey)?.dataUpdatedAt).toBe(updatedAt);
    expect(client.getQueryState(historyKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(otherHistoryKey)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});
