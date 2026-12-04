"use client";

import { useState, useEffect, useCallback } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { useAuth } from "../../src/context/AuthContext";
import { DevotionalService } from "../../src/services/devotional.service";
import type { SearchResult } from "../../src/types";
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, KeyboardAvoidingView, Platform, TouchableWithoutFeedback, Keyboard, Image } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";

export default function BuscarPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState("");
  const [submittedSearchTerm, setSubmittedSearchTerm] = useState("");
  const userId: string | undefined = user?.uid;

  useEffect(() => {
    if (!authLoading && !user) router.replace("/(auth)/login");
  }, [authLoading, user, router]);

  const { data, isError, isLoading: searching, refetch } = useQuery<{ results: SearchResult[]; total: number }>({
    queryKey: ["search", userId, "results", submittedSearchTerm],
    enabled: !!userId && submittedSearchTerm.length >= 3,
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: ({ signal }) => DevotionalService.searchUserDevotionals(queryClient, userId!, submittedSearchTerm, signal),
  });

  useFocusEffect(useCallback(() => {
    if (!userId || submittedSearchTerm.length < 3) return;
    const state = queryClient.getQueryState(["search", userId, "results", submittedSearchTerm]);
    if (state?.isInvalidated) void refetch();
  }, [queryClient, refetch, submittedSearchTerm, userId]));

  const handleSearch = () => {
    const term = searchTerm.trim();
    if (term.length < 3) return;
    if (term === submittedSearchTerm) void refetch();
    else setSubmittedSearchTerm(term);
  };

  const handleSearchTermChange = (text: string) => {
    setSearchTerm(text);
    setSubmittedSearchTerm("");
  };

  const handleResultClick = (result: SearchResult) => {
    router.push(`/${result.planId}/${result.bookId}/${result.chapterId}?title=${encodeURIComponent(result.bookTitle)}&chapter=${result.chapterNumber}`);
  };

  const results = data?.results ?? [];
  const total = data?.total ?? 0;

  if (authLoading) {
    return <View style={styles.loading}><Image source={require("../../assets/Logo. 25 [GIF].gif")} style={{ width: 80, height: 80 }} /></View>;
  }

  if (!user) return null;

  return (
    <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Text style={styles.title}>Buscar palavra</Text>

        <View style={styles.searchContainer}>
          <TextInput
            placeholder="Digite pelo menos 3 caracteres..."
            placeholderTextColor="#9CA3AF"
            value={searchTerm}
            onChangeText={handleSearchTermChange}
            onSubmitEditing={handleSearch}
            style={styles.input}
            returnKeyType="search"
          />
          <Pressable onPress={handleSearch} disabled={searchTerm.trim().length < 3 || searching} style={[styles.button, (searchTerm.trim().length < 3 || searching) && styles.buttonDisabled]}>
            <Text style={styles.buttonText}>{searching ? "Buscando..." : "Buscar"}</Text>
          </Pressable>
        </View>

        {searching && <View style={styles.loadingContainer}><Image source={require("../../assets/Logo. 25 [GIF].gif")} style={{ width: 60, height: 60 }} /></View>}
        {isError && <Text style={styles.noResults}>Não foi possível buscar. Tente novamente.</Text>}
        {!searching && !isError && submittedSearchTerm.length >= 3 && total === 0 && <Text style={styles.noResults}>Nenhum resultado para &quot;{submittedSearchTerm}&quot;</Text>}
        {total > 0 && (
          <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
            <Text style={styles.resultsCount}>{total} resultado(s)</Text>
            {results.map((result, index) => (
              <Pressable key={`${result.chapterId}-${result.answerField}-${index}`} onPress={() => handleResultClick(result)} style={styles.resultItem}>
                <Text style={styles.resultTitle}>{result.bookTitle} - Capítulo {result.chapterNumber}</Text>
                <Text style={styles.resultPlan}>{result.planName}</Text>
                <Text style={styles.resultText}>&quot;{result.matchedText}&quot;</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </TouchableWithoutFeedback>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#189E50' },
  container: { flex: 1, backgroundColor: '#189E50', padding: 16 },
  title: { fontSize: 24, fontWeight: 'bold', color: '#FFFFFF', textAlign: 'center', marginBottom: 24 },
  searchContainer: { flexDirection: 'column', gap: 8, marginBottom: 16 },
  input: { width: '100%', paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#6B7280', borderRadius: 8, fontSize: 16 },
  button: { width: '100%', paddingVertical: 10, borderRadius: 8, backgroundColor: '#189E50', borderWidth: 1, borderColor: '#FFFFFF', alignItems: 'center' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#FFFFFF', textAlign: 'center', fontWeight: 'bold', fontSize: 16 },
  loadingContainer: { paddingVertical: 32, alignItems: 'center' },
  noResults: { color: 'rgba(255,255,255,0.6)', textAlign: 'center', paddingVertical: 32 },
  results: { flex: 1, marginTop: 8 },
  resultsCount: { color: 'rgba(255,255,255,0.7)', fontSize: 14, marginBottom: 12 },
  resultItem: { padding: 16, borderRadius: 8, marginBottom: 12, backgroundColor: '#189E50', borderWidth: 1, borderColor: '#273107' },
  resultTitle: { fontWeight: 'bold', color: '#FFFFFF', fontSize: 16 },
  resultPlan: { color: 'rgba(255,255,255,0.8)', fontSize: 14, marginTop: 4 },
  resultText: { color: '#FFFFFF', fontStyle: 'italic', marginTop: 8, fontSize: 14 },
});
