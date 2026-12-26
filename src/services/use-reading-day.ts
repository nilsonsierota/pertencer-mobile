import { useQuery } from "@tanstack/react-query";
import { getDevotionalStaleTime } from "./devotional-cache";
import { DevotionalService } from "./devotional.service";
import { devotional2027, readingDays } from "./reading-day";
import type { Chapter, UserDevotional } from "../types";

export interface Reading {
  day: Chapter[];
  responses: UserDevotional[];
}

export function useReadingDay(userId: string, bookId: string, chapterId: string) {
  const catalog = useQuery({
    queryKey: ["chapters", bookId, userId],
    queryFn: () => DevotionalService.getChapters(bookId, userId),
    staleTime: query => getDevotionalStaleTime(query.state.dataUpdatedAt),
    retry: false,
  });
  const day = readingDays(devotional2027, catalog.data ?? []).find(group =>
    group.some(chapter => chapter.id === chapterId && chapter.bookId === bookId)
  );
  const grouped = Boolean(day && day.length > 1);
  const responses = useQuery({
    queryKey: ["readingResponses", userId, bookId, day?.map(chapter => chapter.id)],
    queryFn: () => DevotionalService.getReadingResponses(userId, day ?? []),
    enabled: grouped,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  return {
    loading: catalog.isLoading || responses.isLoading,
    retry: () => day ? responses.refetch() : catalog.refetch(),
    reading: day && (!grouped || responses.data)
      ? { day, responses: responses.data ?? [] } : null,
  };
}
