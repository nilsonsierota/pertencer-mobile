import { fetch } from "expo/fetch";
import { app, auth } from "./firebase";
import type { Book, Chapter, Plan } from "../types";

export interface CatalogRecords {
  plans: Plan;
  books: Omit<Book, "isToday" | "doneChapters" | "donePercentage">;
  chapters: Omit<Chapter, "content" | "done" | "isToday">;
  today: Pick<Chapter, "id" | "bookId" | "devotionalDate">;
}

const catalogUrl = "https://www.xn--meditaopertencer-jnb5e.com.br/api/catalog";
const catalogProject = "pertencer-abf24";
const timeoutMs = 5000;

export async function getCachedCatalog<T extends keyof CatalogRecords>(
  kind: T,
  id?: string
): Promise<CatalogRecords[T][] | null> {
  if (app?.options.projectId !== catalogProject || !auth) return null;
  const session = auth;
  const controller = new AbortController();
  const params = new URLSearchParams({ kind });
  if (id) params.set("id", id);
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function loadCatalog() {
    const user = session.currentUser;
    if (!user || session.emulatorConfig) return null;
    const token = await user.getIdToken();
    if (controller.signal.aborted || session.currentUser !== user) return null;

    const response = await fetch(`${catalogUrl}?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const rows: unknown = await response.json();
    if (session.currentUser !== user || !Array.isArray(rows) ||
      !rows.every(row => typeof row?.id === "string" && row.id.length > 0)) return null;
    return rows as CatalogRecords[T][];
  }

  try {
    return await Promise.race([
      loadCatalog(),
      new Promise<null>(resolve => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
