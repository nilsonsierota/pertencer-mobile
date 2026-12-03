import { db } from "./firebase";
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
} from "firebase/firestore";
import type { Banner, Book, Chapter, User, UserDevotional, UserBookProgress, SearchResult, Plan } from "../types";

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

function hasFreshDoneChapterIds(progress: Record<string, any> | null | undefined): boolean {
  return progress?.doneChapterIdsVersion === 1 &&
    Array.isArray(progress.doneChapterIds) &&
    progress.doneChapterIdsSyncedAt === progress.updatedAt;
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
  async getPlans(): Promise<Plan[]> {
    try {
      if (!db) return [];
      const ref = collection(db, "plan");
      const snap = await getDocsWithTimeout(query(ref));
      return snap.docs.map(d => ({ id: d.id, ...d.data() } as Plan));
    } catch (e) {
      console.error("Erro ao buscar planos:", e);
      return [];
    }
  },

  async getBooks(userId: string, planId: string): Promise<Book[]> {
    try {
      if (!db) return [];
      const booksSnap = await getDocsWithTimeout(
        query(collection(db, "books"), where("planId", "==", planId), orderBy("createdAt", "asc"))
      );
      if (booksSnap.empty) return [];

      const bookDocs = booksSnap.docs;
      const bookIds = bookDocs.map(d => d.id);

      const now = new Date();
      now.setHours(now.getHours() - 4);
      const today = now.toISOString().split("T")[0];
      const tomorrowDate = new Date(`${today}T00:00:00.000Z`);
      tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
      const tomorrow = tomorrowDate.toISOString().split("T")[0];

      let todayBookId: string | null = null;
      const todayChaptersSnap = await getDocsWithTimeout(
        query(
          collection(db, "chapters"),
          where("devotionalDate", ">=", today),
          where("devotionalDate", "<", tomorrow),
          orderBy("devotionalDate", "asc"),
          limit(50)
        )
      );
      const todayChapter = todayChaptersSnap.docs.find(d => {
        const chapterDate = d.data().devotionalDate?.split("T")[0];
        return chapterDate === today && bookIds.includes(d.data().bookId);
      });
      if (todayChapter) {
        todayBookId = todayChapter.data().bookId;
      }

      const progressSnapshots = await Promise.all(
        bookIds.map(bookId => getDoc(doc(db!, "userBookProgress", `${userId}_${bookId}`)))
      );
      const progressByBookId = new Map<string, UserBookProgress>();
      progressSnapshots.forEach((progressSnapshot, index) => {
        if (progressSnapshot.exists()) {
          progressByBookId.set(bookIds[index], {
            ...progressSnapshot.data(),
            id: progressSnapshot.id,
          } as UserBookProgress);
        }
      });

      const booksNeedingCount = bookDocs.filter((bookDoc, index) => {
        const progressTotal = progressByBookId.get(bookIds[index])?.totalCount;
        const storedTotal = (bookDoc.data() as Book).totalChapters;
        return !(typeof progressTotal === "number" && progressTotal > 0) &&
          !(typeof storedTotal === "number" && storedTotal > 0);
      });
      const chapterCounts = await Promise.all(booksNeedingCount.map(async bookDoc => {
        const countSnapshot = await getCountFromServer(
          query(collection(db!, "chapters"), where("bookId", "==", bookDoc.id))
        );
        return [bookDoc.id, countSnapshot.data().count] as const;
      }));
      const countByBookId = new Map(chapterCounts);

      return bookDocs.map((bookDoc, index) => {
        const bookId = bookDoc.id;
        const bookData = bookDoc.data() as Book;
        const progress = progressByBookId.get(bookId);
        const doneCount = progress?.doneCount || 0;
        const progressTotal = progress?.totalCount;
        const totalCount = (typeof progressTotal === "number" && progressTotal > 0
          ? progressTotal
          : bookData.totalChapters) || countByBookId.get(bookId) || 0;

        return {
          ...bookData,
          id: bookId,
          isToday: bookId === todayBookId,
          totalChapters: totalCount,
          doneChapters: doneCount,
          donePercentage: totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0,
        } as Book;
      });
    } catch (e) {
      console.error("Erro ao buscar livros:", e);
      return [];
    }
  },

  async getChapters(bookId: string, userId: string): Promise<Chapter[]> {
    try {
      if (!db) return [];
      const chaptersSnap = await getDocsWithTimeout(
        query(collection(db, "chapters"), where("bookId", "==", bookId), orderBy("number", "asc"))
      );

      const now = new Date();
      now.setHours(now.getHours() - 4);
      const today = now.toISOString().split("T")[0];

      const progressRef = doc(db, "userBookProgress", `${userId}_${bookId}`);
      const progressSnapshot = await getDoc(progressRef);
      const initialProgress = progressSnapshot.exists()
        ? { ...progressSnapshot.data(), id: progressSnapshot.id } as UserBookProgress
        : null;
      const progress = await syncUserBookProgress(
        userId,
        bookId,
        chaptersSnap.docs.map(chapterDoc => chapterDoc.id),
        chaptersSnap.size,
        initialProgress
      );
      const doneChaptersSet = new Set(progress.doneChapterIds || []);

      return chaptersSnap.docs.map(d => {
        const data = d.data();
        const isToday = data.devotionalDate?.split("T")[0] === today;
        const done = doneChaptersSet.has(d.id);
        return { id: d.id, ...data, isToday, done } as Chapter;
      });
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
  ): Promise<string> {
    if (!db) throw new Error("Firestore not initialized");
    const userDevotionalRef = doc(collection(db, "userDevotionals"));
    const progressRef = data.bookId
      ? doc(db, "userBookProgress", `${data.userId}_${data.bookId}`)
      : null;
    const now = new Date().toISOString();
    const done = normalizeDone(data.done);

    await runTransaction(db, async transaction => {
      const progressSnapshot = progressRef ? await transaction.get(progressRef) : null;
      const progressData = progressSnapshot?.exists() ? progressSnapshot.data() : null;
      const summaryIsFresh = hasFreshDoneChapterIds(progressData);
      transaction.set(userDevotionalRef, { ...data, done, createdAt: now, updatedAt: now });

      if (!progressRef) return;
      transaction.set(progressRef, {
        id: progressRef.id,
        userId: data.userId,
        bookId: data.bookId,
        doneCount: (progressData?.doneCount || 0) + (done ? 1 : 0),
        totalCount: progressData?.totalCount || 0,
        ...(summaryIsFresh
          ? {
              ...(done ? { doneChapterIds: arrayUnion(data.chapterId) } : {}),
              doneChapterIdsVersion: 1,
              doneChapterIdsSyncedAt: now,
            }
          : {}),
        updatedAt: now,
        syncedAt: now,
      }, { merge: true });
    });

    return userDevotionalRef.id;
  },

  async updateUserDevotional(
    id: string,
    updates: Partial<Omit<UserDevotional, "id" | "createdAt">>
  ): Promise<void> {
    if (!db) throw new Error("Firestore not initialized");
    const userDevotionalRef = doc(db, "userDevotionals", id);
    const normalizedUpdates = {
      ...updates,
      ...(updates.done !== undefined ? { done: normalizeDone(updates.done) } : {}),
    };
    const now = new Date().toISOString();

    await runTransaction(db, async transaction => {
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

      for (const bookId of affectedBookIds) {
        const progressRef = doc(db!, "userBookProgress", `${oldData.userId}_${bookId}`);
        const progressData = progressByBookId.get(bookId);
        const summaryIsFresh = hasFreshDoneChapterIds(progressData);
        let doneCount = progressData?.doneCount || 0;
        const wasDoneInBook = oldBookId === bookId && oldDone;
        const isDoneInBook = newBookId === bookId && newDone;
        if (wasDoneInBook && !isDoneInBook) doneCount = Math.max(0, doneCount - 1);
        if (!wasDoneInBook && isDoneInBook) doneCount += 1;

        const summaryUpdates: Record<string, any> = {};
        if (summaryIsFresh && chapterId && wasDoneInBook && !isDoneInBook) {
          summaryUpdates.doneChapterIds = arrayRemove(chapterId);
        } else if (summaryIsFresh && chapterId && !wasDoneInBook && isDoneInBook) {
          summaryUpdates.doneChapterIds = arrayUnion(chapterId);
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
      }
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
      return null;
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

  async searchUserDevotionals(userId: string, searchTerm: string): Promise<{ results: SearchResult[]; total: number }> {
    try {
      if (!db) return { results: [], total: 0 };
      const searchLower = searchTerm.toLowerCase();

      const devotionalsSnap = await getDocsWithTimeout(
        query(collection(db, "userDevotionals"), where("userId", "==", userId))
      );

      if (devotionalsSnap.empty) return { results: [], total: 0 };

      const chapterIds = [...new Set(devotionalsSnap.docs.map(d => d.data().chapterId))];

      const chunks = chunkArray(chapterIds, 30);
      const chaptersSnapshots = await Promise.all(
        chunks.map(chunk =>
          getDocsWithTimeout(
            query(collection(db!, "chapters"), where("__name__", "in", chunk))
          )
        )
      );
      const chaptersMap = new Map<string, Record<string, any>>();
      for (const snap of chaptersSnapshots) {
        for (const d of snap.docs) {
          chaptersMap.set(d.id, { ...d.data(), id: d.id });
        }
      }

      const [booksSnap, plansSnap] = await Promise.all([
        getDocsWithTimeout(collection(db, "books")),
        getDocsWithTimeout(collection(db, "plan")),
      ]);

      const booksMap = new Map(booksSnap.docs.map(d => [d.id, { ...d.data(), id: d.id } as Record<string, any>]));
      const plansMap = new Map(plansSnap.docs.map(d => [d.id, d.data() as Record<string, any>]));

      const results: SearchResult[] = [];
      const foundChapters = new Set<string>();

      for (const devotionalDoc of devotionalsSnap.docs) {
        if (results.length >= 10) break;

        const data = devotionalDoc.data();
        if (foundChapters.has(data.chapterId)) continue;

        const chapterData = chaptersMap.get(data.chapterId);
        if (!chapterData) continue;

        const bookData = booksMap.get(chapterData.bookId);
        if (!bookData) continue;

        const planData = plansMap.get(bookData.planId);
        if (!planData) continue;

        const answerOne = data.answerOne;
        if (answerOne && answerOne.toLowerCase().includes(searchLower)) {
          const index = answerOne.toLowerCase().indexOf(searchLower);
          const start = Math.max(0, index - 30);
          const end = Math.min(answerOne.length, index + searchTerm.length + 30);
          const matchedText = (start > 0 ? "..." : "") +
            answerOne.slice(start, end) +
            (end < answerOne.length ? "..." : "");

          results.push({
            chapterId: data.chapterId,
            bookId: chapterData.bookId,
            planId: bookData.planId,
            bookTitle: bookData.title,
            planName: planData.name,
            chapterNumber: chapterData.number,
            chapterTitle: chapterData.title,
            matchedText,
            answerField: "answerOne",
          });
          foundChapters.add(data.chapterId);
          continue;
        }

        const otherAnswers = [
          { field: "answerTwo", value: data.answerTwo },
          { field: "answerThree", value: data.answerThree },
          { field: "answerFour", value: data.answerFour },
          { field: "answerFive", value: data.answerFive },
          { field: "answerSix", value: data.answerSix },
        ];

        for (const answer of otherAnswers) {
          if (results.length >= 10) break;
          if (foundChapters.has(data.chapterId)) break;

          if (answer.value && answer.value.toLowerCase().includes(searchLower)) {
            const index = answer.value.toLowerCase().indexOf(searchLower);
            const start = Math.max(0, index - 30);
            const end = Math.min(answer.value.length, index + searchTerm.length + 30);
            const matchedText = (start > 0 ? "..." : "") +
              answer.value.slice(start, end) +
              (end < answer.value.length ? "..." : "");

            results.push({
              chapterId: data.chapterId,
              bookId: chapterData.bookId,
              planId: bookData.planId,
              bookTitle: bookData.title,
              planName: planData.name,
              chapterNumber: chapterData.number,
              chapterTitle: chapterData.title,
              matchedText,
              answerField: answer.field,
            });
            foundChapters.add(data.chapterId);
            break;
          }
        }
      }

      return { results, total: foundChapters.size };
    } catch (e) {
      console.error("Erro ao buscar devocionais:", e);
      return { results: [], total: 0 };
    }
  },
};
