import { DevotionalService } from "../../services/devotional.service";

const firestoreMocks = jest.requireMock("firebase/firestore") as Record<string, jest.Mock>;

jest.mock("../../services/firebase", () => ({ db: {} }));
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
  beforeEach(() => {
    jest.clearAllMocks();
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
    const id = await DevotionalService.saveUserDevotional({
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

    expect(id).toBe("new-devotional");
    expect(firestoreMocks.runTransaction).toHaveBeenCalledTimes(1);
    expect(transaction.set).toHaveBeenCalledTimes(2);
    expect(transaction.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "user-a_book-a" }),
      expect.objectContaining({ userId: "user-a", bookId: "book-a", doneCount: 1 }),
      { merge: true }
    );
    expect(firestoreMocks.getDocs).not.toHaveBeenCalled();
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
