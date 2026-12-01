// "내일 3시 팀플 회의", "다음주 금 과제 마감", "12/9 발표" → a to-do title plus the day and time it names.
// Only clear, common Korean phrasings are read; anything uncertain is left in the title.

export interface When { title: string; date: string | null; time: string | null; said: string[] }

const DAYS = "일월화수목금토";
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

export function parseWhen(input: string, today: Date): When {
  let text = ` ${input} `;
  const said: string[] = [];
  let date: Date | null = null;
  let time: string | null = null;
  const take = (re: RegExp, f: (m: RegExpExecArray) => boolean) => {
    const m = re.exec(text);
    if (m && f(m)) { said.push(m[0].trim()); text = text.slice(0, m.index) + " " + text.slice(m.index + m[0].length); }
  };
  // relative days
  take(/(?<=\s)(오늘|내일|모레|글피)(?=\s|$)/, (m) => { date = addDays(today, { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 }[m[1] as "오늘"]); return true; });
  // a bare 일/월/금 is too ambiguous (할 일, 월간): a weekday needs 요일, or 이번주 / 다음주 in front
  if (!date) take(/(?<=\s)(?:(이번\s?주|다음\s?주|다다음\s?주)\s*([일월화수목금토])(?:요일)?|()([일월화수목금토])요일)(?=\s|$)/, (m) => {
    const week = m[1], want = DAYS.indexOf(m[2] ?? m[4]);
    const weekShift = !week ? 0 : /다다음/.test(week) ? 2 : /다음/.test(week) ? 1 : 0;
    const monday = addDays(today, -((today.getDay() + 6) % 7));
    let d = addDays(monday, ((want + 6) % 7) + weekShift * 7);
    if (!week && d < addDays(today, 0)) d = addDays(d, 7); // a weekday on its own means the next one
    date = d;
    return true;
  });
  // 12월 9일 / 12/9 / 12.9
  if (!date) take(/(?<=\s)(\d{1,2})\s?(?:월\s?(\d{1,2})\s?일|[./](\d{1,2}))(?=\s|$|[^\d])/, (m) => {
    const month = Number(m[1]), day = Number(m[2] ?? m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    let d = new Date(today.getFullYear(), month - 1, day);
    if (d < addDays(today, -60)) d = new Date(today.getFullYear() + 1, month - 1, day); // "1월 5일" said in December
    date = d;
    return true;
  });
  // times: 15:30 / 오후 3시 반 / 3시 20분 / 아침 9시
  take(/(?<=\s)(오전|오후|아침|저녁|밤|낮)?\s*(\d{1,2})(?::(\d{2})|\s?시(?:\s?(반|\d{1,2}\s?분))?)(?=\s|$)/, (m) => {
    let h = Number(m[2]);
    const min = m[3] ? Number(m[3]) : m[4] === "반" ? 30 : m[4] ? Number(m[4].replace(/\D/g, "")) : 0;
    if (h > 23 || min > 59) return false;
    const pm = m[1] === "오후" || m[1] === "저녁" || m[1] === "밤" || (m[1] === "낮" && h < 6);
    if (pm && h < 12) h += 12;
    if (!m[1] && !m[3] && h >= 1 && h <= 7) h += 12; // "3시" for a class or meeting means 15:00
    time = `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    return true;
  });
  const title = text.replace(/\s+/g, " ").trim();
  return { title: title || input.trim(), date: date ? iso(date) : null, time, said };
}
