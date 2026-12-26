import { devotional2027, readingDays } from "./reading-day";
import { db } from "./firebase";
import { getCachedCatalog, type CatalogRecords } from "./catalog.client";
import { getTodayDateKey } from "./devotional-cache";
import type { QueryClient } from "@tanstack/react-query";
import {
  collection,
  doc,
  getDocs,
  query,
  where,
  addDoc,
  updateDoc,
  orderBy,
  getDoc,
  setDoc,
  limit,
  getCountFromServer,
  runTransaction,
  arrayUnion,
  arrayRemove,
  Query,
  QuerySnapshot,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import type {
  Banner, Book, Chapter, DevotionalProgressSnapshot, User, UserDevotional, UserBookProgress, SearchResult, Plan,
} from "../types";

export const devotionalAnswerFields = [
  "answerOne", "answerTwo", "answerThree", "answerFour", "answerFive", "answerSix",
] as const;

type SearchableDevotional = Pick<UserDevotional, "chapterId" | typeof devotionalAnswerFields[number]>;
const searchStaleTime = 5 * 60 * 1000;
const searchResultLimit = 10;

function catalogRows<T>(snapshot: { docs: QueryDocumentSnapshot[] }): T[] {
  return snapshot.docs.map(entry => ({ ...entry.data(), id: entry.id }) as T);
}

function isCatalogChapterCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

async function getTodayCatalog(today: string): Promise<CatalogRecords["today"][]> {
  const shared = await getCachedCatalog("today");
  if (shared) return shared;
  const tomorrow = new Date(`${today}T00:00:00.000Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return catalogRows(await getDocsWithTimeout(
    query(
      collection(db!, "chapters"),
      where("devotionalDate", ">=", today),
      where("devotionalDate", "<", tomorrow.toISOString().slice(0, 10)),
      orderBy("devotionalDate", "asc"),
      limit(50)
    )
  ));
}

function normalizeDone(value: unknown): boolean {
  return value === true || value === "true" || value === 1;
}

async function getDocsWithTimeout<T>(q: Query<T>, timeoutMs = 30000): Promise<QuerySnapshot<T>> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      getDocs(q),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`Firestore query timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function hasFreshDoneChapterIds(progress: Partial<UserBookProgress> | null | undefined): boolean {
  return progress?.doneChapterIdsVersion === 1 &&
    Array.isArray(progress.doneChapterIds) &&
    typeof progress.updatedAt === "string" &&
    progress.doneChapterIdsSyncedAt === progress.updatedAt;
}

function progressSnapshot(
  bookId: string,
  progress: Partial<UserBookProgress> | null | undefined
): DevotionalProgressSnapshot {
  return {
    bookId,
    doneCount: progress?.doneCount || 0,
    totalCount: progress?.totalCount || 0,
    doneChapterIds: hasFreshDoneChapterIds(progress) ? progress?.doneChapterIds : undefined,
  };
}

async function getSearchMetadata<T>(
  cache: QueryClient, userId: string, collectionName: string, id: string
): Promise<T | null> {
  if (typeof id !== "string" || !id || id === "." || id === ".." || id.includes("/")) return null;
  return cache.fetchQuery({
    queryKey: ["search", userId, "metadata", collectionName, id],
    staleTime: searchStaleTime,
    queryFn: async () => {
      const snapshot = await getDoc(doc(db!, collectionName, id));
      return snapshot.exists() ? snapshot.data() as T : null;
    },
  });
}

async function getUserDevotionalsForChapterIds(userId: string, chapterIds: string[]) {
  const uniqueChapterIds = [...new Set(chapterIds)];
  if (uniqueChapterIds.length === 0) return [];

  const snapshots = await Promise.all(
    chunkArray(uniqueChapterIds, 30).map(chapterIdChunk =>
      getDocsWithTimeout(
        query(
          collection(db!, "userDevotionals"),
          where("userId", "==", userId),
          where("chapterId", "in", chapterIdChunk)
        )
      )
    )
  );

  return snapshots.flatMap(snapshot => snapshot.docs);
}

async function syncUserBookProgress(
  userId: string,
  bookId: string,
  chapterIds: string[],
  totalCount: number,
  initialProgress: UserBookProgress | null
): Promise<UserBookProgress> {
  const progressRef = doc(db!, "userBookProgress", `${userId}_${bookId}`);
  let currentProgress = initialProgress as (UserBookProgress & Record<string, any>) | null;

  for (let attempt = 0; attempt < 3; attempt++) {
    if (hasFreshDoneChapterIds(currentProgress)) return currentProgress as UserBookProgress;

    const baselineUpdatedAt = currentProgress?.updatedAt || null;
    const userDevotionals = await getUserDevotionalsForChapterIds(userId, chapterIds);
    const doneChapterIds = [...new Set(
      userDevotionals
        .filter((devotional: any) => normalizeDone(devotional.data().done))
        .map((devotional: any) => devotional.data().chapterId as string)
    )];
    const syncedAt = new Date().toISOString();
    const progress: UserBookProgress = {
      id: `${userId}_${bookId}`,
      userId,
      bookId,
      doneCount: Math.max(doneChapterIds.length, currentProgress?.doneCount || 0),
      totalCount,
      doneChapterIds,
      doneChapterIdsVersion: 1,
      doneChapterIdsSyncedAt: syncedAt,
      updatedAt: syncedAt,
      syncedAt,
    };

    const result = await runTransaction(db!, async transaction => {
      const latestSnapshot = await transaction.get(progressRef);
      const latestProgress = latestSnapshot.exists() ? latestSnapshot.data() : null;
      if ((latestProgress?.updatedAt || null) !== baselineUpdatedAt) {
        return { committed: false, progress: latestProgress };
      }

      transaction.set(progressRef, progress, { merge: true });
      return { committed: true, progress };
    });

    if (result.committed) return progress;
    currentProgress = result.progress as (UserBookProgress & Record<string, any>) | null;
  }

  if (!currentProgress) throw new Error("Não foi possível sincronizar o progresso do livro.");
  return currentProgress as UserBookProgress;
}

export const DevotionalService = {
  async getReadingResponses(userId: string, day: Chapter[]): Promise<UserDevotional[]> {
    const rows = await getUserDevotionalsForChapterIds(userId, day.map(c => c.id));
    return rows.map(row => ({
      ...row.data(), id: row.id, done: normalizeDone(row.data().done),
    } as UserDevotional));
  },

  async saveReadingDay(
    planId: string,
    day: Chapter[],
    userId: string,
    responses: UserDevotional[],
    answers: Record<typeof devotionalAnswerFields[number], string>,
    done: boolean | undefined,
  ): Promise<{ devotional: UserDevotional; progress: DevotionalProgressSnapshot; responses: UserDevotional[] }> {
    const groups = readingDays(planId, day);
    if (!db || planId !== devotional2027 || day.length < 2 || groups.length !== 1 ||
      new Set(day.map(c => c.id)).size !== day.length) {
      throw new Error("Invalid reading day");
    }
    const chapters = groups[0];
    const bookId = chapters[0].bookId;
    const progressRef = doc(db, "userBookProgress", userId + "_" + bookId);
    const existing = new Map(responses.map(row => [row.chapterId, row]));
    const refs = chapters.map(({ id }) =>
      doc(db!, "userDevotionals", existing.get(id)?.id ?? userId.length + "_" + userId + id)
    );
    const bookRef = doc(db, "books", bookId);
    return runTransaction(db, async transaction => {
      const [book, summary, ...snapshots] = await Promise.all(
        [bookRef, progressRef, ...refs].map(ref => transaction.get(ref))
      );
      const current = summary.data();
      if (book.data()?.planId !== planId || !current || !hasFreshDoneChapterIds(current)) {
        throw new Error("Reading day needs refresh");
      }
      const completed = new Set<string>(current.doneChapterIds);
      const before = completed.size;
      const now = new Date().toISOString();
      const saved: UserDevotional[] = [];
      chapters.forEach(({ id: chapterId }, index) => {
        const old = snapshots[index].data();
        const expected = existing.get(chapterId);
        if (Boolean(expected) !== Boolean(old) || old?.updatedAt !== expected?.updatedAt ||
          (old && (old.userId !== userId || old.chapterId !== chapterId || (old.bookId && old.bookId !== bookId)))) {
          throw new Error("Reading response changed");
        }
        const isDone = done ?? completed.has(chapterId);
        if (isDone) completed.add(chapterId);
        else completed.delete(chapterId);
        const record = {
          id: refs[index].id, userId, bookId, chapterId, done: isDone,
          createdAt: old?.createdAt ?? now, updatedAt: now,
        };
        if (index === 0) {
          const primary = { ...record, ...answers };
          transaction.set(refs[index], primary, { merge: true });
          saved.push(primary);
        } else if (expected) {
          if (done !== undefined && expected.done !== done) {
            transaction.set(refs[index], record, { merge: true });
            saved.push({ ...expected, ...record });
          } else {
            saved.push(expected);
          }
        } else if (done) {
          const marker = {
            ...record, answerOne: "", answerTwo: "", answerThree: "", answerFour: "", answerFive: "", answerSix: "",
          };
          transaction.set(refs[index], marker);
          saved.push(marker);
        }
      });
      const progress = {
        bookId,
        doneCount: Math.max(completed.size, (current.doneCount ?? 0) + completed.size - before),
        totalCount: current.totalCount ?? 0,
        doneChapterIds: [...completed],
      };
      transaction.set(progressRef, {
        ...progress, doneChapterIdsSyncedAt: now, updatedAt: now, syncedAt: now,
      }, { merge: true });
      return { devotional: saved[0], progress, responses: saved };
    });
  },

  async getPlans(): Promise<Plan[]> {
    try {
      if (!db) return [];
      const plans = await getCachedCatalog("plans") ??
        catalogRows<Plan>(await getDocsWithTimeout(query(collection(db, "plan"))));
      return plans.sort((a, b) =>
        (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
        String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? ""))
      );
    } catch (e) {
      console.error("Erro ao buscar planos:", e);
      return [];
    }
  },

  async getBooks(userId: string, planId: string): Promise<Book[]> {
    try {
      if (!db) return [];
      const books = await getCachedCatalog("books", planId) ??
        catalogRows<CatalogRecords["books"]>(await getDocsWithTimeout(
          query(collection(db, "books"), where("planId", "==", planId), orderBy("createdAt", "asc"))
        ));
      if (!books.length) return [];

      const today = getTodayDateKey();
      const bookIds = new Set(books.map(book => book.id));
      const [todayChapters, progressSnapshots] = await Promise.all([
        getTodayCatalog(today),
        Promise.all(books.map(book => getDoc(doc(db!, "userBookProgress", `${userId}_${book.id}`)))),
      ]);
      const todayBookId = todayChapters.find(chapter =>
        chapter.devotionalDate?.split("T")[0] === today && bookIds.has(chapter.bookId)
      )?.bookId;

      return await Promise.all(books.map(async (book, index): Promise<Book> => {
        const snapshot = progressSnapshots[index];
        const progress = snapshot.exists() ? snapshot.data() as UserBookProgress : undefined;
        const doneCount = progress?.doneCount || 0;
        const catalogCount = isCatalogChapterCount(book.catalogChapterCount)
          ? book.catalogChapterCount
          : undefined;
        const legacyTotal = [progress?.totalCount, book.totalChapters]
          .find(total => isCatalogChapterCount(total) && total > 0);
        const totalCount = catalogCount ?? legacyTotal ?? (await getCountFromServer(
          query(collection(db!, "chapters"), where("bookId", "==", book.id))
        )).data().count;

        return {
          ...book,
          catalogChapterCount: catalogCount,
          isToday: book.id === todayBookId,
          totalChapters: totalCount,
          doneChapters: doneCount,
          donePercentage: totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0,
        };
      }));
    } catch (e) {
      console.error("Erro ao buscar livros:", e);
      return [];
    }
  },

  async getChapters(bookId: string, userId: string): Promise<Chapter[]> {
    try {
      if (!db) return [];
      const progressRef = doc(db, "userBookProgress", `${userId}_${bookId}`);
      const progressSnapshot = await getDoc(progressRef);
      const initialProgress = progressSnapshot.exists()
        ? { ...progressSnapshot.data(), id: progressSnapshot.id } as UserBookProgress
        : null;
      const shared = hasFreshDoneChapterIds(initialProgress) ? await getCachedCatalog("chapters", bookId) : null;
      const chapters = shared ?? catalogRows<CatalogRecords["chapters"]>(await getDocsWithTimeout(
        query(collection(db, "chapters"), where("bookId", "==", bookId), orderBy("number", "asc"))
      ));
      if (!chapters.length) return [];

      const progress = await syncUserBookProgress(
        userId,
        bookId,
        chapters.map(chapter => chapter.id),
        chapters.length,
        initialProgress
      );
      const doneChaptersSet = new Set(progress.doneChapterIds || []);

      const today = getTodayDateKey();
      return chapters.map(chapter => ({
        ...chapter,
        isToday: chapter.devotionalDate?.split("T")[0] === today,
        done: doneChaptersSet.has(chapter.id),
      }));
    } catch (e) {
      console.error("Erro ao buscar capítulos:", e);
      return [];
    }
  },

  async createBook(
    book: Omit<Book, "id" | "createdAt" | "updatedAt" | "isToday" | "totalChapters" | "doneChapters" | "donePercentage">
  ): Promise<string> {
    if (!db) throw new Error("Firestore not initialized");
    const newBook = await addDoc(collection(db, "books"), {
      ...book,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return newBook.id;
  },

  async createChapter(
    chapter: Omit<Chapter, "id" | "createdAt" | "updatedAt" | "done" | "isToday">
  ): Promise<string> {
    if (!db) throw new Error("Firestore not initialized");
    const newChapter = await addDoc(collection(db, "chapters"), {
      ...chapter,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return newChapter.id;
  },

  async getBanners(): Promise<Banner[]> {
    try {
      if (!db) return [];
      const snap = await getDocsWithTimeout(collection(db, "banners"));
      return snap.docs.map(d => ({ id: d.id, ...d.data() } as Banner));
    } catch (e) {
      console.error("Erro ao buscar banners:", e);
      return [];
    }
  },

  async createBanner(banner: Omit<Banner, "id" | "createdAt" | "updatedAt">): Promise<string> {
    if (!db) throw new Error("Firestore not initialized");
    const newBanner = await addDoc(collection(db, "banners"), {
      ...banner,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return newBanner.id;
  },

  async saveUserDevotional(
    data: Omit<UserDevotional, "id" | "createdAt" | "updatedAt">
  ): Promise<{ devotional: UserDevotional; progress: DevotionalProgressSnapshot | null; conflict: boolean }> {
    if (!db) throw new Error("Firestore not initialized");
    const userDevotionalRef = doc(db, "userDevotionals", `${data.userId.length}_${data.userId}${data.chapterId}`);
    const progressRef = data.bookId
      ? doc(db, "userBookProgress", `${data.userId}_${data.bookId}`)
      : null;
    const now = new Date().toISOString();
    const done = normalizeDone(data.done);

    return runTransaction(db, async transaction => {
      const existingSnapshot = await transaction.get(userDevotionalRef);
      const existingProgress = progressRef ? await transaction.get(progressRef) : null;
      const progress = data.bookId
        ? progressSnapshot(data.bookId, existingProgress?.exists() ? existingProgress.data() : null)
        : null;
      if (existingSnapshot.exists()) {
        const existing = existingSnapshot.data();
        const devotional = { ...existing, id: existingSnapshot.id, done: normalizeDone(existing.done) } as UserDevotional;
        const sameSubmission = devotional.bookId === data.bookId && devotional.done === done &&
          devotionalAnswerFields.every(field => (devotional[field] || "") === (data[field] || ""));
        return { devotional, progress, conflict: !sameSubmission };
      }

      const devotional = { ...data, id: userDevotionalRef.id, done, createdAt: now, updatedAt: now };
      transaction.set(userDevotionalRef, devotional);
      if (!progressRef || !progress) return { devotional, progress, conflict: false };

      const doneIds = progress.doneChapterIds ? new Set(progress.doneChapterIds) : undefined;
      const wasDone = doneIds?.has(data.chapterId) ?? false;
      const doneCount = Math.max(0, progress.doneCount + Number(done) - Number(wasDone));
      if (done) doneIds?.add(data.chapterId);
      else doneIds?.delete(data.chapterId);
      const doneChapterIds = doneIds ? [...doneIds] : undefined;
      transaction.set(progressRef, {
        id: progressRef.id,
        userId: data.userId,
        bookId: data.bookId,
        doneCount,
        totalCount: progress.totalCount,
        ...(doneChapterIds
          ? {
              doneChapterIds,
              doneChapterIdsVersion: 1,
              doneChapterIdsSyncedAt: now,
            }
          : {}),
        updatedAt: now,
        syncedAt: now,
      }, { merge: true });
      return { devotional, progress: { ...progress, doneCount, doneChapterIds }, conflict: false };
    });
  },

  async updateUserDevotional(
    id: string,
    updates: Partial<Omit<UserDevotional, "id" | "createdAt">>
  ): Promise<{ devotional: UserDevotional; progress: DevotionalProgressSnapshot[] }> {
    if (!db) throw new Error("Firestore not initialized");
    const userDevotionalRef = doc(db, "userDevotionals", id);
    const normalizedUpdates = {
      ...updates,
      ...(updates.done !== undefined ? { done: normalizeDone(updates.done) } : {}),
    };
    const now = new Date().toISOString();

    return runTransaction(db, async transaction => {
      const userDevotionalSnapshot = await transaction.get(userDevotionalRef);
      if (!userDevotionalSnapshot.exists()) throw new Error("Devocional do usuário não encontrado.");

      const oldData = userDevotionalSnapshot.data();
      const oldBookId = oldData.bookId as string | undefined;
      const newBookId = updates.bookId || oldBookId;
      const oldDone = normalizeDone(oldData.done);
      const newDone = updates.done === undefined ? oldDone : normalizeDone(updates.done);
      const chapterId = updates.chapterId || oldData.chapterId;
      const affectedBookIds = [...new Set([oldBookId, newBookId].filter(Boolean))] as string[];
      const progressSnapshots = await Promise.all(
        affectedBookIds.map(bookId =>
          transaction.get(doc(db!, "userBookProgress", `${oldData.userId}_${bookId}`))
        )
      );
      const progressByBookId = new Map(affectedBookIds.map((bookId, index) => [
        bookId,
        progressSnapshots[index].exists() ? progressSnapshots[index].data() : null,
      ]));

      transaction.update(userDevotionalRef, { ...normalizedUpdates, updatedAt: now });

      const progress: DevotionalProgressSnapshot[] = [];
      for (const bookId of affectedBookIds) {
        const progressRef = doc(db!, "userBookProgress", `${oldData.userId}_${bookId}`);
        const progressData = progressByBookId.get(bookId);
        const summaryIsFresh = hasFreshDoneChapterIds(progressData);
        let doneCount = progressData?.doneCount || 0;
        const wasDoneInBook = oldBookId === bookId && oldDone;
        const isDoneInBook = newBookId === bookId && newDone;
        if (wasDoneInBook && !isDoneInBook) doneCount = Math.max(0, doneCount - 1);
        if (!wasDoneInBook && isDoneInBook) doneCount += 1;

        const doneIds = summaryIsFresh ? new Set<string>(progressData?.doneChapterIds) : undefined;
        const summaryUpdates: Record<string, unknown> = {};
        if (summaryIsFresh && chapterId && wasDoneInBook && !isDoneInBook) {
          summaryUpdates.doneChapterIds = arrayRemove(chapterId);
          doneIds?.delete(chapterId);
        } else if (summaryIsFresh && chapterId && !wasDoneInBook && isDoneInBook) {
          summaryUpdates.doneChapterIds = arrayUnion(chapterId);
          doneIds?.add(chapterId);
        }
        if (summaryIsFresh) summaryUpdates.doneChapterIdsSyncedAt = now;

        transaction.set(progressRef, {
          id: progressRef.id,
          userId: oldData.userId,
          bookId,
          doneCount,
          totalCount: progressData?.totalCount || 0,
          ...(summaryIsFresh ? { ...summaryUpdates, doneChapterIdsVersion: 1 } : {}),
          updatedAt: now,
          syncedAt: now,
        }, { merge: true });
        progress.push({
          bookId,
          doneCount,
          totalCount: progressData?.totalCount || 0,
          doneChapterIds: doneIds ? [...doneIds] : undefined,
        });
      }
      const devotional = { ...oldData, ...normalizedUpdates, id, done: newDone, updatedAt: now } as UserDevotional;
      return { devotional, progress };
    });
  },

  async getUserDevotional(userId: string, chapterId: string): Promise<UserDevotional | null> {
    try {
      if (!db) return null;
      const q = query(
        collection(db, "userDevotionals"),
        where("userId", "==", userId),
        where("chapterId", "==", chapterId)
      );
      const snap = await getDocsWithTimeout(q);
      const docSnap = snap.docs[0];
      if (!docSnap) return null;

      const data = docSnap.data();

      if (!data.bookId) {
        const chapterDoc = await getDoc(doc(db, "chapters", chapterId));
        if (chapterDoc.exists()) {
          const bookId = chapterDoc.data().bookId;
          await updateDoc(docSnap.ref, {
            bookId,
            updatedAt: new Date().toISOString(),
          });
          data.bookId = bookId;
        }
      }

      return {
        id: docSnap.id,
        ...data,
        done: normalizeDone(data.done),
      } as UserDevotional;
    } catch (e) {
      console.error("Erro ao buscar devocional:", e);
      throw e;
    }
  },

  async saveUser(data: Partial<User>): Promise<string> {
    if (!db) throw new Error("Firestore not initialized");
    const docRef = await addDoc(collection(db, "users"), {
      uid: data.uid,
      name: data.displayName,
      email: data.email,
      createdAt: new Date().toISOString(),
    });
    return docRef.id;
  },

  async findUser(data: User): Promise<void> {
    if (!db) return;
    const userDocRef = doc(db, "users", data.uid);
    const userDoc = await getDoc(userDocRef);

    if (!userDoc.exists()) {
      await setDoc(userDocRef, {
        uid: data.uid,
        name: data.displayName,
        email: data.email,
        createdAt: new Date().toISOString(),
      });
    } else {
      await updateDoc(userDocRef, { name: data.displayName });
    }
  },

  async searchUserDevotionals(
    cache: QueryClient,
    userId: string,
    searchTerm: string,
    signal?: AbortSignal
  ): Promise<{ results: SearchResult[]; total: number }> {
    const term = searchTerm.trim().toLowerCase();
    if (!db || term.length < 3) return { results: [], total: 0 };

    const history = await cache.fetchQuery({
      queryKey: ["search", userId, "history"],
      staleTime: searchStaleTime,
      queryFn: async () => {
        const snapshot = await getDocsWithTimeout(
          query(collection(db!, "userDevotionals"), where("userId", "==", userId))
        );
        return snapshot.docs.map(record => record.data() as SearchableDevotional);
      },
    });

    const matches = new Map<string, Pick<SearchResult, "matchedText" | "answerField">>();
    for (const response of history) {
      if (!response.chapterId || matches.has(response.chapterId)) continue;
      for (const field of devotionalAnswerFields) {
        const answer = response[field];
        if (typeof answer !== "string") continue;
        const index = answer.toLowerCase().indexOf(term);
        if (index < 0) continue;

        const start = Math.max(0, index - 30);
        const end = Math.min(answer.length, index + term.length + 30);
        const matchedText = (start > 0 ? "..." : "") +
          answer.slice(start, end) + (end < answer.length ? "..." : "");
        matches.set(response.chapterId, { matchedText, answerField: field });
        break;
      }
    }

    const results: SearchResult[] = [];
    const matchingChapters = [...matches.entries()];
    for (let offset = 0; offset < matchingChapters.length && results.length < searchResultLimit;) {
      if (signal?.aborted) throw new Error("Busca cancelada.");
      const batch = matchingChapters.slice(offset, offset + searchResultLimit - results.length);
      offset += batch.length;

      const resolved = await Promise.all(batch.map(async ([chapterId, match]) => {
        const chapter = await getSearchMetadata<Chapter>(cache, userId, "chapters", chapterId);
        if (!chapter?.bookId || signal?.aborted) return null;
        const book = await getSearchMetadata<Book>(cache, userId, "books", chapter.bookId);
        if (!book?.planId || signal?.aborted) return null;
        const plan = await getSearchMetadata<Plan>(cache, userId, "plan", book.planId);
        if (!plan) return null;

        return {
          ...match,
          chapterId,
          bookId: chapter.bookId,
          planId: book.planId,
          bookTitle: book.title,
          planName: plan.name,
          chapterNumber: chapter.number,
          chapterTitle: chapter.title,
        };
      }));
      results.push(...resolved.filter(result => result !== null));
    }
    return { results, total: results.length };
  },
};
