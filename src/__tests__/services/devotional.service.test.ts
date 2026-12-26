import { DevotionalService } from "../../services/devotional.service";
import { QueryClient } from "@tanstack/react-query";

const firestoreMocks = jest.requireMock("firebase/firestore") as Record<string, jest.Mock>;
const { app, auth } = jest.requireMock("../../services/firebase") as {
  app: { options: { projectId: string } };
  auth: { currentUser: { getIdToken: jest.Mock } | null; emulatorConfig: object | null };
};

jest.mock("../../services/firebase", () => ({
  db: {},
  app: { options: { projectId: "pertencer-abf24" } },
  auth: { currentUser: null, emulatorConfig: null },
}));
jest.mock("firebase/firestore", () => ({
  collection: jest.fn((...args: unknown[]) => ({ collectionArgs: args })),
  doc: jest.fn((...args: unknown[]) => ({
    docArgs: args,
    id: args.length === 1 ? "new-devotional" : args[args.length - 1],
  })),
  getDocs: jest.fn(),
  getDoc: jest.fn(),
  getCountFromServer: jest.fn(),
  query: jest.fn((...args: unknown[]) => ({ queryArgs: args })),
  where: jest.fn((...args: unknown[]) => ({ whereArgs: args })),
  orderBy: jest.fn((...args: unknown[]) => ({ orderByArgs: args })),
  limit: jest.fn((value: number) => ({ limit: value })),
  addDoc: jest.fn(),
  updateDoc: jest.fn(),
  setDoc: jest.fn(),
  runTransaction: jest.fn(),
  arrayUnion: jest.fn((value: string) => ({ arrayUnion: value })),
  arrayRemove: jest.fn((value: string) => ({ arrayRemove: value })),
}));

function snapshot(docs: { id: string; data: () => Record<string, unknown> }[]) {
  return { docs, empty: docs.length === 0, size: docs.length };
}

describe("DevotionalService Firestore progress", () => {
  const originalFetch = global.fetch;


  it("saves one reflection, preserves previous answers and counts each chapter once", async () => {
    const plan = "KDM6VrRSJd3u1NLsLUdJ";
    const bookId = "devocional-2027-salmos";
    const day = [1, 2, 3].map(number => ({
      id: String(number), number, bookId, title: "", devotionalDate: "2027-01-01",
      done: false, isToday: true, createdAt: "", updatedAt: "",
    }));
    const previous = {
      id: "legacy", userId: "u", bookId, chapterId: "2", done: true,
      answerOne: "anterior", answerTwo: "", answerThree: "", answerFour: "", answerFive: "",
      createdAt: "old", updatedAt: "old",
    };
    const documents = new Map<string, Record<string, unknown>>([
      [bookId, { planId: plan }],
      ["legacy", previous],
      ["u_" + bookId, { doneCount: 1, totalCount: 150, doneChapterIds: ["2"], doneChapterIdsVersion: 1,
        updatedAt: "old", doneChapterIdsSyncedAt: "old" }],
    ]);
    const transaction = {
      get: async ({ id }: { id: string }) => ({
        id, exists: () => documents.has(id), data: () => documents.get(id),
      }),
      set: ({ id }: { id: string }, data: Record<string, unknown>) =>
        documents.set(id, { ...documents.get(id), ...data }),
    };
    const save = async (done?: boolean) => {
      firestoreMocks.runTransaction.mockImplementationOnce(
        async (_db, callback) => callback(transaction as never)
      );
      const responses = [...documents.values()].filter(row => row.chapterId);
      return DevotionalService.saveReadingDay(plan, day, "u", responses as unknown as typeof previous[], {
        answerOne: "dia", answerTwo: "2", answerThree: "3", answerFour: "4", answerFive: "5", answerSix: "6",
      }, done);
    };
    expect((await save()).progress.doneCount).toBe(1);
    expect(documents.has("1_u3")).toBe(false);
    expect((await save(true)).progress.doneCount).toBe(3);
    expect((await save(true)).progress.doneCount).toBe(3);
    expect(documents.get("1_u1")?.answerOne).toBe("dia");
    expect(documents.get("legacy")?.answerOne).toBe("anterior");
    expect(documents.get("1_u3")?.answerOne).toBeFalsy();
    expect((await save(false)).progress.doneCount).toBe(0);
    expect(documents.get("legacy")?.answerOne).toBe("anterior");
    documents.get("u_" + bookId)!.doneChapterIdsVersion = 0;
    await expect(save(true)).rejects.toThrow();
    expect(documents.get("1_u1")?.done).toBe(false);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    app.options.projectId = "pertencer-abf24";
    auth.currentUser = null;
    auth.emulatorConfig = null;
    global.fetch = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  function useCatalog(responses: Record<string, unknown>) {
    const getIdToken = jest.fn().mockResolvedValue("test-token");
    auth.currentUser = { getIdToken };
    jest.mocked(global.fetch).mockImplementation(async (url) => {
      const kind = String(url).match(/[?&]kind=([^&]+)/)?.[1] ?? "";
      return { ok: true, json: async () => responses[kind] } as Response;
    });
  }

  it("uses the authenticated shared catalog and applies the plan order", async () => {
    useCatalog({ plans: [{ id: "2027", order: 3 }, { id: "2025", order: 1 }, { id: "2026", order: 2 }] });
    expect((await DevotionalService.getPlans()).map(plan => plan.id)).toEqual(["2025", "2026", "2027"]);
    expect(global.fetch).toHaveBeenCalledWith(
      "https://www.xn--meditaopertencer-jnb5e.com.br/api/catalog?kind=plans",
      expect.objectContaining({ headers: { Authorization: "Bearer test-token" }, redirect: "error" })
    );
    expect(firestoreMocks.getDocs).not.toHaveBeenCalled();
  });

  it("falls back to Firestore for malformed catalog data", async () => {
    useCatalog({ plans: { error: "unavailable" } });
    firestoreMocks.getDocs.mockResolvedValueOnce(snapshot([{ id: "plan-a", data: () => ({ name: "2026" }) }]));
    expect(await DevotionalService.getPlans()).toEqual([{ id: "plan-a", name: "2026" }]);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it.each(["other project", "auth emulator"])("keeps %s credentials away from the shared catalog", async (environment) => {
    const getIdToken = jest.fn().mockResolvedValue("test-token");
    if (environment === "other project") app.options.projectId = "demo-pertencer";
    auth.currentUser = { getIdToken };
    auth.emulatorConfig = environment === "auth emulator" ? {} : null;
    firestoreMocks.getDocs.mockResolvedValueOnce(snapshot([{ id: "plan-a", data: () => ({ name: "2026" }) }]));

    expect(await DevotionalService.getPlans()).toEqual([{ id: "plan-a", name: "2026" }]);
    expect(getIdToken).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("reads only the private summary when the shared book and chapter lists are available", async () => {
    useCatalog({
      books: [{ id: "book-a", title: "Salmos", catalogChapterCount: 2 }],
      today: [],
      chapters: [{ id: "chapter-a", number: 1 }, { id: "chapter-b", number: 2 }],
    });
    firestoreMocks.getDoc.mockResolvedValue({
      id: "user-a_book-a",
      exists: () => true,
      data: () => ({
        doneCount: 1,
        totalCount: 1,
        doneChapterIds: ["chapter-b"],
        doneChapterIdsVersion: 1,
        doneChapterIdsSyncedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
    });
    const books = await DevotionalService.getBooks("user-a", "plan-a");
    const chapters = await DevotionalService.getChapters("book-a", "user-a");

    expect(books[0]).toMatchObject({ doneChapters: 1, totalChapters: 2, donePercentage: 50 });
    expect(chapters.map(chapter => chapter.done)).toEqual([false, true]);
    expect(firestoreMocks.getDoc).toHaveBeenCalledTimes(2);
    expect(firestoreMocks.getDocs).not.toHaveBeenCalled();
    expect(firestoreMocks.getCountFromServer).not.toHaveBeenCalled();
    expect(firestoreMocks.runTransaction).not.toHaveBeenCalled();
  });

  it("loads book progress without reading the user's full devotional history", async () => {
    firestoreMocks.getDocs
      .mockResolvedValueOnce(snapshot([
        { id: "book-a", data: () => ({ title: "Salmos", planId: "plan-a", totalChapters: 2 }) },
      ]))
      .mockResolvedValueOnce(snapshot([]));
    firestoreMocks.getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({ doneCount: 1, totalCount: 2 }),
    });

    const books = await DevotionalService.getBooks("user-a", "plan-a");

    expect(books[0]).toMatchObject({ doneChapters: 1, totalChapters: 2, donePercentage: 50 });
    expect(firestoreMocks.getDocs).toHaveBeenCalledTimes(2);
    expect(firestoreMocks.getCountFromServer).not.toHaveBeenCalled();
  });

  it("uses an aggregate chapter count when neither book nor progress has one", async () => {
    firestoreMocks.getDocs
      .mockResolvedValueOnce(snapshot([
        { id: "book-a", data: () => ({ title: "Salmos", planId: "plan-a" }) },
      ]))
      .mockResolvedValueOnce(snapshot([]));
    firestoreMocks.getDoc.mockResolvedValue({
      id: "user-a_book-a",
      exists: () => false,
    });
    firestoreMocks.getCountFromServer.mockResolvedValue({ data: () => ({ count: 150 }) });

    const books = await DevotionalService.getBooks("user-a", "plan-a");

    expect(books[0]).toMatchObject({ totalChapters: 150, doneChapters: 0, donePercentage: 0 });
    expect(firestoreMocks.getCountFromServer).toHaveBeenCalledTimes(1);
  });

  it("uses the per-book done chapter summary when opening a book", async () => {
    firestoreMocks.getDocs.mockResolvedValue(snapshot([
      { id: "chapter-a", data: () => ({ number: 1, devotionalDate: "2026-01-01" }) },
      { id: "chapter-b", data: () => ({ number: 2, devotionalDate: "2026-01-02" }) },
    ]));
    firestoreMocks.getDoc.mockResolvedValue({
      id: "user-a_book-a",
      exists: () => true,
      data: () => ({
        doneCount: 1,
        totalCount: 2,
        doneChapterIds: ["chapter-b"],
        doneChapterIdsVersion: 1,
        doneChapterIdsSyncedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
    });

    const chapters = await DevotionalService.getChapters("book-a", "user-a");

    expect(chapters.map(chapter => chapter.done)).toEqual([false, true]);
    expect(firestoreMocks.getDocs).toHaveBeenCalledTimes(1);
  });

  it("migrates only answers for chapters in the opened book", async () => {
    const transaction = { get: jest.fn().mockResolvedValue({ exists: () => false }), set: jest.fn() };
    firestoreMocks.getDocs
      .mockResolvedValueOnce(snapshot([
        { id: "chapter-a", data: () => ({ number: 1, devotionalDate: "2026-01-01" }) },
        { id: "chapter-b", data: () => ({ number: 2, devotionalDate: "2026-01-02" }) },
      ]))
      .mockResolvedValueOnce(snapshot([
        { id: "answer-b", data: () => ({ chapterId: "chapter-b", done: true }) },
      ]));
    firestoreMocks.getDoc.mockResolvedValue({ id: "user-a_book-a", exists: () => false });
    firestoreMocks.runTransaction.mockImplementation(async (_db, callback) => callback(transaction));

    const chapters = await DevotionalService.getChapters("book-a", "user-a");

    expect(chapters.map(chapter => chapter.done)).toEqual([false, true]);
    expect(firestoreMocks.getDocs).toHaveBeenCalledTimes(2);
    expect(firestoreMocks.where).toHaveBeenCalledWith("chapterId", "in", ["chapter-a", "chapter-b"]);
    expect(transaction.set).toHaveBeenCalledWith(
      expect.objectContaining({ id: "user-a_book-a" }),
      expect.objectContaining({ doneCount: 1, totalCount: 2, doneChapterIds: ["chapter-b"] }),
      { merge: true }
    );
  });

  it("saves a devotional and its per-book progress in one transaction", async () => {
    const transaction = { get: jest.fn().mockResolvedValue({ exists: () => false }), set: jest.fn() };
    firestoreMocks.runTransaction.mockImplementation(async (_db, callback) => callback(transaction));
    const saved = await DevotionalService.saveUserDevotional({
      userId: "user-a",
      bookId: "book-a",
      chapterId: "chapter-a",
      answerOne: "Resposta",
      answerTwo: "",
      answerThree: "",
      answerFour: "",
      answerFive: "",
      done: true,
    });

    expect(saved).toMatchObject({
      devotional: { id: "6_user-achapter-a", done: true },
      progress: { bookId: "book-a", doneCount: 1 },
      conflict: false,
    });
    expect(firestoreMocks.runTransaction).toHaveBeenCalledTimes(1);
    expect(transaction.set).toHaveBeenCalledTimes(2);
    expect(transaction.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "user-a_book-a" }),
      expect.objectContaining({ userId: "user-a", bookId: "book-a", doneCount: 1 }),
      { merge: true }
    );
    expect(firestoreMocks.getDocs).not.toHaveBeenCalled();
  });

  it("does not overwrite a concurrent first save from the site", async () => {
    const transaction = {
      get: jest.fn()
        .mockResolvedValueOnce({
          id: "6_user-achapter-a",
          exists: () => true,
          data: () => ({ answerOne: "Resposta que já existe", done: true }),
        })
        .mockResolvedValueOnce({ exists: () => true, data: () => ({ doneCount: 1 }) }),
      set: jest.fn(),
    };
    firestoreMocks.runTransaction.mockImplementation(async (_db, callback) => callback(transaction));

    const saved = await DevotionalService.saveUserDevotional({
      userId: "user-a", bookId: "book-a", chapterId: "chapter-a",
      answerOne: "Outra resposta", answerTwo: "", answerThree: "", answerFour: "", answerFive: "", done: true,
    });

    expect(saved).toMatchObject({ devotional: { answerOne: "Resposta que já existe" }, conflict: true });
    expect(transaction.set).not.toHaveBeenCalled();
  });

  it("reuses search history across terms and reads metadata only for matches", async () => {
    const cache = new QueryClient();
    firestoreMocks.getDocs.mockResolvedValueOnce(snapshot([
      { id: "answer-old", data: () => ({ chapterId: "old/id", answerOne: "amor" }) },
      { id: "answer-a", data: () => ({ chapterId: "chapter-a", answerTwo: "amor e bondade" }) },
      { id: "answer-b", data: () => ({ chapterId: "chapter-b", answerOne: "perdão" }) },
    ]));
    firestoreMocks.getDoc
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ bookId: "book-a", number: 1, title: "Salmo 1" }) })
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ planId: "plan-a", title: "Salmos" }) })
      .mockResolvedValueOnce({ exists: () => true, data: () => ({ name: "2026" }) });

    try {
      expect((await DevotionalService.searchUserDevotionals(cache, "user-a", "amor")).results[0])
        .toMatchObject({ chapterId: "chapter-a", answerField: "answerTwo", planName: "2026" });
      expect((await DevotionalService.searchUserDevotionals(cache, "user-a", "bondade")).total).toBe(1);
      expect(firestoreMocks.getDocs).toHaveBeenCalledTimes(1);
      expect(firestoreMocks.getDoc).toHaveBeenCalledTimes(3);
    } finally {
      cache.clear();
    }
  });

  it("updates the answer and removes completed progress in the same transaction", async () => {
    const transaction = {
      get: jest.fn()
        .mockResolvedValueOnce({
          exists: () => true,
          data: () => ({ userId: "user-a", bookId: "book-a", chapterId: "chapter-a", done: true }),
        })
        .mockResolvedValueOnce({
          exists: () => true,
          data: () => ({
            doneCount: 1,
            totalCount: 2,
            doneChapterIds: ["chapter-a"],
            doneChapterIdsVersion: 1,
            doneChapterIdsSyncedAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          }),
        }),
      set: jest.fn(),
      update: jest.fn(),
    };
    firestoreMocks.runTransaction.mockImplementation(async (_db, callback) => callback(transaction));

    await DevotionalService.updateUserDevotional("answer-a", { done: false, answerOne: "Atualizado" });

    expect(transaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: "answer-a" }),
      expect.objectContaining({ done: false, answerOne: "Atualizado" })
    );
    expect(transaction.set).toHaveBeenCalledWith(
      expect.objectContaining({ id: "user-a_book-a" }),
      expect.objectContaining({ doneCount: 0, doneChapterIds: { arrayRemove: "chapter-a" } }),
      { merge: true }
    );
    expect(firestoreMocks.runTransaction).toHaveBeenCalledTimes(1);
  });
});
