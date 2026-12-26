import { readingDate, readingDays, readingLabel, loadPassages } from "../../services/reading-day";

const plan = "KDM6VrRSJd3u1NLsLUdJ";
const chapter = (number: number, date = "2027-01-01", bookId = "devocional-2027-salmos") => ({
  number, devotionalDate: date, bookId, id: String(number), done: number === 1, isToday: true,
  createdAt: "", updatedAt: "", title: "",
});

it("groups only the same day and book, with the lowest number first", () => {
  const chapters = [chapter(1), chapter(3), chapter(2, "2027-01-01T04:00:00Z"),
    chapter(4, "2027-01-02"), chapter(5, "2027-01-01", "pv")];
  const days = readingDays(plan, chapters);
  expect(days.map(readingLabel)).toEqual(["1, 2 e 3", "4", "5"]);
  expect(days[0][0].id).toBe("1");
  expect(days[0].every(c => c.done)).toBe(false);
  expect(readingDays(plan, [chapter(1), chapter(3)]).map(readingLabel)).toEqual(["1 e 3"]);
});

it("keeps every other book separate even when the dates match", () => {
  for (const book of ["proverbios", "mateus", "marcos", "lucas", "joao", "other"]) {
    const chapters = [1, 2, 3].map(n => chapter(n, "2027-01-01", "devocional-2027-" + book));
    expect(readingDays(plan, chapters).map(readingLabel)).toEqual(["1", "2", "3"]);
  }
});

it("leaves all older plans and missing or invalid dates separate", () => {
  for (const id of ["jCquYPalPCDfDKchRge8", "qz7sj4uXQlyc0ZrU3SB3", "other"]) {
    expect(readingDays(id, [chapter(1), chapter(2)]).map(readingLabel)).toEqual(["1", "2"]);
  }
  for (const date of ["", "2027-02-30", "2026-01-01", "invalid"]) {
    expect(readingDays(plan, [chapter(1, date), chapter(2, date)])).toHaveLength(2);
  }
});

it("formats the calendar day without shifting dates across time zones", () => {
  expect(readingDate(chapter(1, "2027-01-01T00:00:00Z"))).toBe("01/01");
  expect(readingDate(chapter(2, "2027-03-15T23:30:00-04:00"))).toBe("15/03");
  for (const date of ["2026-01-01", "2027-02-29", "", "invalid"]) {
    expect(readingDate(chapter(3, date))).toBeNull();
  }
});

it("keeps all four readings in order and rejects an incomplete Bible response", async () => {
  const numbers = [11, 12, 13, 14];
  expect(readingLabel(numbers.map(n => chapter(n)))).toBe("11, 12, 13 e 14");
  const load = async (n: number) => ({ chapter: n, verses: [{ verse: 1 }] });
  expect((await loadPassages(numbers, load))?.map(c => c.chapter)).toEqual(numbers);
  expect(await loadPassages(numbers, n => n === 12 ? Promise.resolve(null) : load(n))).toBeNull();
});
