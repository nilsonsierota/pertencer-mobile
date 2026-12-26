import { firebaseAuthStorage } from "../../services/firebase-auth-storage";
import * as SecureStore from "expo-secure-store";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

jest.mock("expo-crypto", () => ({
  randomUUID: jest.fn(() => `test-${Math.random().toString(36).slice(2)}`),
}));

const items = new Map<string, string>();
const key = "firebase:authUser:[DEFAULT]";

beforeEach(() => {
  items.clear();
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async name => items.get(name) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (name, value) => {
    if (!/^[\w.-]+$/.test(name) || Buffer.byteLength(value) > 2048) throw new Error("SecureStore limit");
    items.set(name, value);
  });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async name => { items.delete(name); });
});

it("persists and removes a session that exceeds a single keychain entry", async () => {
  const session = JSON.stringify({ token: "🙂".repeat(900) });
  await firebaseAuthStorage.setItem(key, session);
  expect(await firebaseAuthStorage.getItem(key)).toBe(session);
  await firebaseAuthStorage.removeItem(key);
  expect(await firebaseAuthStorage.getItem(key)).toBeNull();
  expect(items.size).toBe(0);
});

it("keeps the previous session if committing the next session index fails", async () => {
  await firebaseAuthStorage.setItem(key, "previous");
  const itemsBefore = items.size;
  jest.mocked(SecureStore.setItemAsync)
    .mockImplementationOnce(async (name, value) => { items.set(name, value); })
    .mockRejectedValueOnce(new Error("storage unavailable"));
  await expect(firebaseAuthStorage.setItem(key, "next")).rejects.toThrow("storage unavailable");
  expect(await firebaseAuthStorage.getItem(key)).toBe("previous");
  expect(items.size).toBe(itemsBefore);
});
