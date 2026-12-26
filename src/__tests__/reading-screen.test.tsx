import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ChapterListPage from "../../app/[planId]/[bookId]";
import QuestionsPage from "../../app/[planId]/[bookId]/[chapterId]";
import { DevotionalService } from "../services/devotional.service";

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
const mockBookId = "devocional-2027-salmos";
const mockChapters = [1, 2, 3, 4].map(number => ({
  id: String(number), number, bookId: mockBookId, done: false, isToday: number <= 3,
  devotionalDate: number <= 3 ? "2027-01-01" : "2027-01-02",
}));

jest.mock("react-native", () => ({
  View: "View", Text: "Text", Pressable: "Pressable", ScrollView: "ScrollView",
  TextInput: "TextInput", KeyboardAvoidingView: "KeyboardAvoidingView", Image: "Image",
  Platform: { OS: "android" }, StyleSheet: { create: (styles: unknown) => styles, flatten: (style: unknown) => style },
  Modal: "Modal", TouchableOpacity: "TouchableOpacity", ActivityIndicator: "ActivityIndicator",
  Alert: { alert: jest.fn() },
}));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: "View" }));
jest.mock("react-native-webview", () => ({ WebView: "WebView" }));
jest.mock("../../assets/Logo. 25 [GIF].gif", () => 1);
jest.mock("expo-print", () => ({}));
jest.mock("expo-sharing", () => ({}));
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({
    planId: "KDM6VrRSJd3u1NLsLUdJ", bookId: mockBookId, chapterId: "3", title: "SALMOS", chapter: "3",
  }),
}));
jest.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: { uid: "reader" } }) }));
jest.mock("../services/devotional.service", () => ({
  devotionalAnswerFields: ["answerOne", "answerTwo", "answerThree", "answerFour", "answerFive", "answerSix"],
  DevotionalService: {
    getChapters: jest.fn(async () => mockChapters),
    getReadingResponses: jest.fn(async () => [{ chapterId: "3", answerOne: "Anterior" }]),
    saveReadingDay: jest.fn(async () => ({
      devotional: { chapterId: "1", done: true }, responses: [],
      progress: { bookId: mockBookId, doneCount: 3, doneChapterIds: ["1", "2", "3"] },
    })),
  },
}));
jest.mock("../services/bible.service", () => ({
  BIBLE_VERSIONS: [{ id: "acf" }],
  BibleService: {
    getSavedVersion: async () => ({ id: "acf" }),
    getChapter: async (_book: string, chapter: number) => ({
      chapter, bookName: "Salmos", verses: [{ verse: 1, text: "Versículo " + chapter }],
    }),
  },
}));

it("groups only the first three chapters, displays all passages and saves one reflection", async () => {
  const client = new QueryClient();
  client.setQueryData(["chapters", mockBookId, "reader"], mockChapters);
  const screen = render(<QueryClientProvider client={client}><ChapterListPage /></QueryClientProvider>);
  expect(screen.getByText("1, 2 e 3")).toBeTruthy();
  expect(screen.getByText("02/01")).toBeTruthy();
  fireEvent.press(screen.getByText("01/01"));
  expect(mockRouter.push).toHaveBeenCalledWith(expect.stringContaining("/devocional-2027-salmos/1?"));
  expect(screen.getByText("4")).toBeTruthy();
  screen.rerender(<QueryClientProvider client={client}><QuestionsPage /></QueryClientProvider>);
  await screen.findByText("Anterior");
  expect(screen.getByText("SALMOS 1, 2 e 3")).toBeTruthy();
  expect(JSON.stringify(screen.toJSON())).toMatch(/Versículo 1.*Versículo 2.*Versículo 3/);
  const fields = screen.getAllByPlaceholderText("Escreva...");
  expect(fields).toHaveLength(6);
  fields.forEach(field => fireEvent.changeText(field, "Dia"));
  fireEvent.press(screen.getByText("Terminei de responder"));
  fireEvent.press(screen.getByText("Salvar"));
  await waitFor(() => expect(DevotionalService.saveReadingDay).toHaveBeenCalledTimes(1));
  expect(client.getQueryData<typeof mockChapters>(["chapters", mockBookId, "reader"])?.map(c => c.done))
    .toEqual([true, true, true, false]);
  screen.unmount();
  client.clear();
});
