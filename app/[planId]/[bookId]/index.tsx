"use client";

import { readingDate, readingDays, readingLabel } from "../../../src/services/reading-day";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useEffect } from "react";
import { useAuth } from "../../../src/context/AuthContext";
import { DevotionalService } from "../../../src/services/devotional.service";
import { getDevotionalStaleTime } from "../../../src/services/devotional-cache";
import type { Book, Chapter } from "../../../src/types";
import { View, Text, ScrollView, Pressable, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loading } from "../../../src/components/Loading";

export default function ChapterListPage() {
  const router = useRouter();
  const searchParams = useLocalSearchParams<{ title?: string }>();
  const title = searchParams.title;
  const params = useLocalSearchParams<{ planId: string; bookId: string }>();
  const planId = params.planId;
  const bookId = params.bookId;
  const { user, loading: authLoading } = useAuth();
  const queryClient = useQueryClient();

  const { data: chapters = [], isLoading } = useQuery<Chapter[]>({
    queryKey: ["chapters", bookId, user?.uid],
    enabled: !!user?.uid && !!bookId && !authLoading,
    staleTime: query => getDevotionalStaleTime(query.state.dataUpdatedAt),
    gcTime: 1000 * 60 * 60 * 24,
    retry: false,
    queryFn: () => DevotionalService.getChapters(bookId, user!.uid),
  });

  useEffect(() => {
    if (!user?.uid || !bookId || chapters.length === 0) return;
    const booksKey = ["books", planId, user.uid];
    const booksState = queryClient.getQueryState<Book[]>(booksKey);
    const book = booksState?.data?.find(entry => entry.id === bookId);
    const doneCount = chapters.filter(chapter => chapter.done).length;
    if (!book || doneCount <= book.doneChapters) return;
    queryClient.setQueryData<Book[]>(booksKey, currentBooks => currentBooks?.map(entry =>
      entry.id === bookId
        ? {
            ...entry,
            doneChapters: doneCount,
            donePercentage: entry.totalChapters > 0 ? Math.round((doneCount / entry.totalChapters) * 100) : 0,
          }
        : entry
    ), { updatedAt: booksState?.dataUpdatedAt });
  }, [bookId, chapters, planId, queryClient, user?.uid]);

  if (authLoading || isLoading) {
    return <Loading />;
  }

  const days = readingDays(planId, chapters);
  const grouped = days.some(day => day.length > 1);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.backButton}>
          <Text style={styles.backText}>{"< Livros"}</Text>
        </Pressable>
      </View>
      <View style={styles.titleContainer}>
        <Text style={styles.title}>{title?.toUpperCase()}</Text>
      </View>
      <ScrollView style={styles.list}>
        <View style={styles.grid}>
          {days.map(day => {
            const chapter = day[0];
            const date = grouped ? readingDate(chapter) : null;
            const isToday = day.some(item => item.isToday);
            const isDone = day.every(item => item.done);
            let bgColor = styles.chapterDefault;
            let borderStyle = styles.chapterBorderDefault;
            if (isToday && isDone) {
              bgColor = styles.chapterDone;
              borderStyle = styles.chapterBorderToday;
            } else if (isToday) {
              bgColor = styles.chapterDefault;
              borderStyle = styles.chapterBorderToday;
            } else if (isDone) {
              bgColor = styles.chapterDone;
              borderStyle = styles.chapterBorderDone;
            }

            const bookKey = title ? title.toString().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") : "";
            return (
              <Pressable key={chapter.id}
                onPress={() => router.push(`/${planId}/${bookId}/${chapter.id}?title=${encodeURIComponent(title||'')}&chapter=${chapter.number}&bookKey=${encodeURIComponent(bookKey)}`)}
                style={[styles.chapterButton, grouped && styles.dayButton, bgColor, borderStyle]}>
                <Text style={[styles.chapterNumber, isDone && styles.chapterNumberDone]}>{readingLabel(day)}</Text>
                {date && <Text style={[styles.readingDate, isDone && styles.chapterNumberDone]}>{date}</Text>}
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#189E50' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  backButton: { padding: 8 },
  backText: { color: '#FFFFFF', fontSize: 14 },
  titleContainer: { width: '100%', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40 },
  title: { fontSize: 24, fontWeight: 'bold', color: '#FFFFFF', textAlign: 'center', marginTop: 32, marginBottom: 24 },
  list: { flex: 1, padding: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12 },
  chapterButton: { width: 50, height: 50, borderRadius: 4, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  dayButton: { width: 130, height: "auto", minHeight: 60, padding: 6, gap: 2 },
  chapterDefault: { backgroundColor: '#6C7278' },
  chapterDone: { backgroundColor: '#189E50' },
  chapterBorderDefault: { borderColor: '#FFFFFF' },
  chapterBorderToday: { borderColor: '#c2410c', borderWidth: 2 },
  chapterBorderDone: { borderColor: '#FFFFFF' },
  chapterNumber: { fontWeight: 'bold', fontSize: 16, color: '#FFFFFF' },
  readingDate: { fontSize: 12, fontWeight: '500', fontVariant: ['tabular-nums'], color: '#FFFFFF' },
  chapterNumberDone: { color: '#000000' },
});
