import { randomUUID } from "expo-crypto";
import * as SecureStore from "expo-secure-store";

interface StoredValue {
  generation: string;
  count: number;
}

const chunkSize = 400;
let queuedOperation = Promise.resolve();

function serialized<T>(operation: () => Promise<T>): Promise<T> {
  const result = queuedOperation.then(operation);
  queuedOperation = result.then(() => {}, () => {});
  return result;
}

function storageKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9.-]/gu, character => `_${character.codePointAt(0)?.toString(16)}_`);
}

async function readIndex(key: string): Promise<StoredValue | null> {
  const value = await SecureStore.getItemAsync(key);
  const index = value?.match(/^([a-zA-Z0-9-]+):(\d{1,4})$/);
  return index ? { generation: index[1], count: Number(index[2]) } : null;
}

function chunkKeys(key: string, index: StoredValue): string[] {
  return Array.from({ length: index.count }, (_, i) => `${key}.${index.generation}.${i}`);
}

async function removeChunks(key: string, index: StoredValue | null): Promise<void> {
  if (index) await Promise.allSettled(chunkKeys(key, index).map(name => SecureStore.deleteItemAsync(name)));
}

export const firebaseAuthStorage = {
  getItem(key: string): Promise<string | null> {
    return serialized(async () => {
      const name = storageKey(key);
      const index = await readIndex(name);
      if (!index) return null;
      const chunks = await Promise.all(chunkKeys(name, index).map(part => SecureStore.getItemAsync(part)));
      return chunks.some(part => part === null) ? null : chunks.join("");
    });
  },

  setItem(key: string, value: string): Promise<void> {
    return serialized(async () => {
      const name = storageKey(key);
      const previous = await readIndex(name);
      const codePoints = Array.from(value);
      const next = { generation: randomUUID(), count: Math.ceil(codePoints.length / chunkSize) };

      try {
        for (const [index, part] of chunkKeys(name, next).entries()) {
          const offset = index * chunkSize;
          await SecureStore.setItemAsync(part, codePoints.slice(offset, offset + chunkSize).join(""));
        }
        await SecureStore.setItemAsync(name, `${next.generation}:${next.count}`);
      } catch (error) {
        await removeChunks(name, next);
        throw error;
      }
      await removeChunks(name, previous);
    });
  },

  removeItem(key: string): Promise<void> {
    return serialized(async () => {
      const name = storageKey(key);
      const index = await readIndex(name);
      await SecureStore.deleteItemAsync(name);
      await removeChunks(name, index);
    });
  },
};
