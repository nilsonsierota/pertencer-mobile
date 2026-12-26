import type { Chapter } from "../types";

export const devotional2027 = "KDM6VrRSJd3u1NLsLUdJ";

export function readingDays(planId: string, chapters: Chapter[]): Chapter[][] {
  if (planId !== devotional2027) return chapters.map(chapter => [chapter]);
  const groups = new Map<string, Chapter[]>();
  for (const chapter of chapters) {
    const date = typeof chapter.devotionalDate === "string" ? chapter.devotionalDate.split("T")[0] : "";
    const time = Date.parse(date);
    const valid = /^2027-\d{2}-\d{2}$/.test(date) && Number.isFinite(time) &&
      new Date(time).toISOString().slice(0, 10) === date;
    const key = valid ? JSON.stringify([chapter.bookId, date]) : chapter.id;
    const group = groups.get(key);
    if (group) group.push(chapter);
    else groups.set(key, [chapter]);
  }
  return Array.from(groups.values(), group => group.sort((a, b) => a.number - b.number));
}

export function readingLabel(day: Chapter[]): string {
  const numbers = day.map(chapter => chapter.number);
  if (numbers.length === 1) return String(numbers[0]);
  return numbers.slice(0, -1).join(", ") + " e " + numbers[numbers.length - 1];
}

export async function loadPassages<T extends { verses: unknown[] }>(
  numbers: number[],
  load: (number: number) => Promise<T | null>,
): Promise<T[] | null> {
  const results: (T | null)[] = await Promise.all(numbers.map(load));
  return results.every((result): result is T => Boolean(result?.verses.length)) ? results : null;
}
