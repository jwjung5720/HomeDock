import { BookOpen, CalendarDays, FolderTree, HardDrive, Library, Loader2, Menu, Plus, Search, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AskResult, Health, Item, Job, Kind, NasStatus } from "../shared/types.ts";
import { api, askApi, locateApi, nasApi } from "./api.ts";
import { locate } from "../shared/locate.ts";
import AskHeader from "./components/AskHeader.tsx";
import Folders from "./components/Folders.tsx";
import Projects from "./components/Projects.tsx";
import Sentence, { type Place } from "./components/Sentence.tsx";
import AddDialog from "./components/AddDialog.tsx";
import Detail from "./components/Detail.tsx";
import Compare from "./components/Compare.tsx";
import Home, { isoDay } from "./components/Home.tsx";
import JobsPopup from "./components/JobsPopup.tsx";
import ResultCard from "./components/ResultCard.tsx";
import { KIND } from "./components/ui.tsx";

// URL hash keeps the search, filter and open item across reloads: #q=...&kind=...&open=...
function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  const k = h.get("kind");
  const day = h.get("day");
  const q = h.get("q") || "";
  return {
    mode: (h.get("mode") === "sentence" ? "sentence" : "word") as Mode,
    at: /^\d+-\d+$/.test(h.get("at") || "") ? { start: +h.get("at")!.split("-")[0], end: +h.get("at")!.split("-")[1], rev: h.get("rev") || "" } : null,
    view: (h.get("view") === "folders" ? "folders" : h.get("view") === "projects" ? "projects" : h.get("view") === "all" || q || k ? "all" : "home") as View,
    loc: h.get("root") ? { root: h.get("root")!, dir: h.get("dir") || "" } : null,
    day: day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : isoDay(new Date()),
    q,
    kind: (k && k in KIND ? k : null) as Kind | null,
    open: h.get("open"),
  };
}
type View = "home" | "all" | "folders" | "projects";
type Mode = "word" | "sentence";
function writeHash(s: { view: View; day: string; q: string; kind: Kind | null; open: string | null; loc: { root: string; dir: string } | null; mode: Mode; place: Place | null }) {
  const h = new URLSearchParams();
  if (s.mode === "sentence") h.set("mode", "sentence");
  if (s.view !== "home") h.set("view", s.view);
  if (s.view === "folders" && s.loc) {
    h.set("root", s.loc.root);
    if (s.loc.dir) h.set("dir", s.loc.dir);
  }
  if (s.view === "home" && s.day !== isoDay(new Date())) h.set("day", s.day);
  if (s.q) h.set("q", s.q);
  if (s.kind) h.set("kind", s.kind);
  if (s.open) h.set("open", s.open);
  if (s.open && s.place) {
    h.set("at", `${s.place.hit.start}-${s.place.hit.end}`);
    h.set("rev", s.place.revision);
  }
  const next = h.toString();
  if (location.hash.slice(1) !== next) history.replaceState(null, "", next ? "#" + next : location.pathname);
}

export default function App() {
  const init = useMemo(readHash, []);
  const [view, setView] = useState<View>(init.view);
  const [day, setDay] = useState(init.day);
  const [mode, setMode] = useState<Mode>(init.mode);
  const [place, setPlace] = useState<Place | null>(null);
  const [compare, setCompare] = useState<{ a: string; b: string } | null>(null); // 비슷한 글 근거
  const [mapFocus, setMapFocus] = useState<string | null>(null);
  const [lastKey, setLastKey] = useState<string | null>(null);
  const [loc, setLoc] = useState(init.loc);
  const [nas, setNas] = useState<NasStatus | null>(null);
  const [q, setQ] = useState(init.q); // submitted query
  const [input, setInput] = useState(init.q);
  const [kind, setKind] = useState<Kind | null>(init.kind);
  const [open, setOpen] = useState<string | null>(init.open);
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState("");
  const [adding, setAdding] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobsMode, setJobsMode] = useState<"open" | "min" | "closed">("min");
  const [health, setHealth] = useState<Health | null>(null);
  const [rail, setRail] = useState(() => {
    try {
      return localStorage.getItem("refind-side") === "rail";
    } catch {
      return false;
    }
  });
  const [drawer, setDrawer] = useState(false);
  const qRef = useRef<HTMLInputElement>(null);
  const closeDetail = useCallback(() => {
    setOpen(null);
    setPlace(null);
  }, []);

  useEffect(() => writeHash({ view, day, q, kind, open, loc, mode, place }), [view, day, q, kind, open, loc, mode, place]);
  // reload with #open=…&at=start-end&rev=… → rebuild the chosen place, only if the document is unchanged
  const [restoring, setRestoring] = useState(!!(init.open && init.at));
  useEffect(() => {
    if (!init.open || !init.at) return;
    const at = init.at;
    locateApi
      .text(init.open)
      .then((r) => {
        if (!r.text || r.revision !== at.rev) return;
        const hit = locate(r.text, r.text.slice(at.start, at.end), 1000).hits.find((x) => x.start === at.start);
        if (hit) setPlace({ itemId: init.open!, revision: r.revision, hit });
      })
      .finally(() => setRestoring(false));
  }, [init]);
  // NAS status: often while indexing, rarely otherwise
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const tick = () =>
      nasApi.status().then(
        (s) => {
          setNas(s);
          t = setTimeout(tick, s.working ? 2000 : 30000);
        },
        () => (t = setTimeout(tick, 30000)),
      );
    tick();
    return () => clearTimeout(t);
  }, []);

  const [asked, setAsked] = useState<AskResult | null>(null);
  const load = useCallback(() => {
    setErr("");
    const fail = (e: Error) => {
      setItems([]);
      setErr(e.message);
    };
    if (q && mode === "sentence") {
      setAsked(null);
      setItems([]);
      return; // the Sentence view loads its own results
    }
    if (!q) {
      setAsked(null);
      api.items("").then(setItems, fail);
      return;
    }
    // a search box query is read as a question: terms + filters → numbered evidence
    askApi(q).then((r) => {
      setAsked(r);
      setItems(r.evidence.map((e) => e.item));
    }, fail);
  }, [q, mode]);
  const hl = asked ? asked.plan.terms.join(" ") : q; // what to highlight in originals
  useEffect(() => {
    setItems(null);
    load();
  }, [load]);
  useEffect(() => {
    api.health().then(setHealth, () => setHealth({ karakeep: false, ai: false }));
  }, []);

  // processing popup: poll while something is running, refresh results when a job ends
  const runningRef = useRef(0);
  const pollJobs = useCallback(() => {
    api.jobs().then((js) => {
      const recent = js.filter((j) => Date.now() - Date.parse(j.startedAt) < 6 * 3600_000);
      const running = recent.filter((j) => j.state === "running").length;
      if (running < runningRef.current) load();
      runningRef.current = running;
      setJobs(recent);
    }, () => {});
  }, [load]);
  useEffect(() => {
    pollJobs();
    const t = setInterval(pollJobs, 2000);
    return () => clearInterval(t);
  }, [pollJobs]);

  const toggleSide = useCallback(() => {
    if (innerWidth < 768) setDrawer((d) => !d);
    else
      setRail((r) => {
        try {
          localStorage.setItem("refind-side", r ? "open" : "rail");
        } catch {}
        return !r;
      });
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        qRef.current?.focus();
        qRef.current?.select();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b" && !(e.target as HTMLElement).matches("input,textarea")) {
        e.preventDefault();
        toggleSide();
      }
      if (e.key === "Escape") setDrawer(false);
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [toggleSide]);

  const shown = (items || []).filter((i) => !kind || i.kind === kind);
  const counts = (items || []).reduce<Record<string, number>>((a, i) => ((a[i.kind] = (a[i.kind] || 0) + 1), a), {});
  const isRail = rail && !drawer;

  const menuBtn = (label: string) => (
    <button onClick={toggleSide} title={`${label} (Ctrl B)`} aria-label={label} className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
      <Menu className="h-5 w-5" />
    </button>
  );
  const pick = (k: Kind | null) => {
    setKind(k);
    setView("all");
    setDrawer(false);
  };
  const goHome = () => {
    setView("home");
    setDrawer(false);
  };
  const navBtn = (on: boolean, label: string, Icon: typeof Search, onClick: () => void, extra?: React.ReactNode) =>
    isRail ? (
      <button key={label} onClick={onClick} title={label} aria-label={label} className={`grid h-10 w-10 place-items-center rounded-md ${on ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent"}`}>
        <Icon className="h-5 w-5" />
      </button>
    ) : (
      <button key={label} onClick={onClick} className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm ${on ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
        <Icon className="h-[18px] w-[18px]" />
        <span className="flex-1 text-left">{label}</span>
        {extra}
      </button>
    );

  return (
    <div className="flex h-full">
      {drawer && <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setDrawer(false)} />}
      <aside
        className={`${drawer ? "fixed inset-y-0 left-0 z-40 flex w-72 shadow-xl" : "hidden md:flex"} ${isRail ? "w-[60px]" : drawer ? "" : "w-60"} shrink-0 flex-col border-r border-border bg-background`}
      >
        <div className="flex h-14 shrink-0 items-center gap-2 px-3">
          {menuBtn(isRail ? "메뉴 펼치기" : "메뉴 접기")}
          {!isRail && <span className="text-[15px] font-semibold tracking-tight">ReFind</span>}
        </div>
        <nav className={`scroll-thin flex-1 overflow-auto pb-4 ${isRail ? "flex flex-col items-center gap-1 px-2" : "px-3"}`}>
          {navBtn(view === "home", "홈", CalendarDays, goHome)}
          {navBtn(view === "all" && !kind && !q, "모든 자료", Library, () => {
            setQ("");
            setInput("");
            pick(null);
          })}
          {navBtn(view === "folders", "폴더", FolderTree, () => {
            setView("folders");
            setDrawer(false);
          })}
          {navBtn(view === "projects", "프로젝트 문서", BookOpen, () => {
            setView("projects");
            setDrawer(false);
          })}
          {isRail ? <div className="my-2 h-px w-6 bg-border" /> : <div className="mt-6 px-3 pb-1 text-xs font-medium text-muted-foreground">종류</div>}
          {(["image", "pdf", "text", "link"] as Kind[]).map((k) => navBtn(view === "all" && kind === k, KIND[k].label, KIND[k].Icon, () => pick(k), <span className="text-xs tabular-nums">{counts[k] || 0}</span>))}
          {!isRail && (
            <>
              <div className="mt-6 px-3 text-xs font-medium text-muted-foreground">AI 분류</div>
              <p className="mt-1 flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5" />
                AI 연결 전
              </p>
            </>
          )}
        </nav>
        <div className={`space-y-1 border-t border-border ${isRail ? "p-2" : "p-3"}`}>
          {nas?.configured && (
            <button
              onClick={() => {
                setView("folders");
                setDrawer(false);
              }}
              title={nas.roots.every((r) => r.online) ? "NAS 연결됨" : "NAS 연결 끊김"}
              className={`flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left hover:bg-accent ${isRail ? "justify-center" : ""}`}
            >
              <HardDrive className="h-4 w-4 text-muted-foreground" />
              {!isRail && (
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium">NAS · {nas.roots.map((r) => r.name).join(", ")}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {nas.working ? `읽는 중 ${nas.working.done}/${nas.working.total}` : `${nas.roots.reduce((a, r) => a + r.indexed, 0).toLocaleString()}개 색인 · 읽기 전용`}
                  </span>
                </span>
              )}
              <span className={`h-2 w-2 rounded-full ${nas.roots.every((r) => r.online) ? "bg-ok" : "bg-bad"}`} />
            </button>
          )}
          <div title={health?.karakeep ? "Karakeep 연결됨" : "Karakeep 연결 안 됨"} className={`flex items-center gap-2.5 rounded-md px-2 py-2 ${isRail ? "justify-center" : ""}`}>
            <HardDrive className="h-4 w-4 text-muted-foreground" />
            {!isRail && (
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium">저장소 · Karakeep</span>
                <span className="block text-[11px] text-muted-foreground">{health ? (health.karakeep ? "연결됨" : "연결 안 됨") : "확인 중"}</span>
              </span>
            )}
            <span className={`h-2 w-2 rounded-full ${health?.karakeep ? "bg-ok" : "bg-bad"}`} />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background px-3 sm:px-4">
          <span className="md:hidden">{menuBtn("메뉴 열기")}</span>
          <form
            role="search"
            className="relative max-w-2xl flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              setOpen(null);
              setQ(input.trim());
              setView("all");
            }}
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={qRef}
              value={input}
              data-mode={mode}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && e.nativeEvent.isComposing && e.preventDefault()}
              placeholder={mode === "sentence" ? "복사한 문장을 붙여넣으세요 · 그 문장이 나오는 곳을 모두 찾아요" : "무엇을 찾고 있었나요? 기억나는 대로 물어보세요"}
              aria-label="검색"
              className="h-10 w-full rounded-lg border border-border bg-muted/50 pl-9 pr-16 text-sm outline-none placeholder:text-muted-foreground focus:bg-background focus:ring-2 focus:ring-foreground/15"
            />
            {input ? (
              <button type="button" onClick={() => { setInput(""); setQ(""); qRef.current?.focus(); }} className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-accent" aria-label="검색어 지우기">
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-border bg-background px-1.5 font-mono text-[10px] text-muted-foreground sm:block">Ctrl K</kbd>
            )}
          </form>
          <div role="radiogroup" aria-label="찾는 방식" className="flex shrink-0 rounded-lg border border-border bg-muted/50 p-0.5 text-xs">
            {(["word", "sentence"] as Mode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => {
                  setMode(m);
                  qRef.current?.focus();
                }}
                className={`h-8 rounded-md px-2.5 ${mode === m ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
              >
                {m === "word" ? "단어" : "문장"}
              </button>
            ))}
          </div>
          <span className="flex-1 max-sm:hidden" />
          <button onClick={() => setAdding(true)} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90">
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">넣기</span>
          </button>
        </header>

        <main className={`scroll-thin min-h-0 flex-1 bg-page ${view === "folders" ? "overflow-hidden" : "overflow-auto"}`}>
          {view === "folders" ? (
            <Folders status={nas} loc={loc} setLoc={setLoc} onOpen={setOpen} />
          ) : view === "projects" ? (
            <Projects />
          ) : view === "all" && q && mode === "sentence" ? (
            <Sentence
              q={q}
              lastKey={lastKey}
              onPick={(p, key) => {
                setLastKey(key);
                setPlace(p);
                setOpen(p.itemId);
              }}
            />
          ) : view === "home" ? (
            <Home day={day} setDay={setDay} onOpen={setOpen} onAll={() => pick(null)} mapFocus={mapFocus} selected={open} onCompare={(a, b) => setCompare({ a, b })} />
          ) : (
          <div className="mx-auto max-w-6xl p-4 sm:p-6">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{q || "최근 넣은 것"}</h1>
              {items && (
                <span className="text-sm text-muted-foreground">
                  {q ? `원본 ${shown.length}개` : `${shown.length}개`}
                  {kind && ` · ${KIND[kind].label}만`}
                </span>
              )}
            </div>
            {q && asked && <AskHeader r={asked} onOpen={setOpen} />}
            {err && <p className="mt-6 rounded-lg border border-bad/40 bg-bad/5 p-4 text-sm text-bad">{err}</p>}
            {!items && (
              <div className="grid place-items-center py-24 text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            )}
            {items && !err && !shown.length && (
              <div className="py-20 text-center text-sm text-muted-foreground">
                {q ? (
                  <>
                    “{q}”와 맞는 원본이 없어요.
                    <br />
                    다른 단어로 찾거나{kind ? " 종류 필터를 풀어 보세요" : " 띄어쓰기를 바꿔 보세요"}.
                  </>
                ) : (
                  <>
                    아직 넣은 게 없어요.{" "}
                    <button onClick={() => setAdding(true)} className="font-medium text-foreground underline underline-offset-4">
                      넣기
                    </button>
                  </>
                )}
              </div>
            )}
            {!!shown.length && (
              <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {shown.map((it, i) => (
                  <ResultCard key={it.id} item={it} n={asked?.evidence.find((e) => e.item.id === it.id)?.n} onOpen={() => setOpen(it.id)} />
                ))}
              </div>
            )}
          </div>
          )}
        </main>
      </div>

      {open && !restoring && (
        <Detail
          id={open}
          q={hl}
          place={place}
          onClose={closeDetail}
          onMap={(id) => {
            closeDetail();
            setView("home");
            setMapFocus(id);
          }}
          onCompare={(a, b) => setCompare({ a, b })}
        />
      )}
      {compare && (
        <Compare
          a={compare.a}
          b={compare.b}
          onClose={() => setCompare(null)}
          onPlace={(p) => {
            setCompare(null);
            setPlace(p);
            setOpen(p.itemId);
          }}
        />
      )}
      {adding && (
        <AddDialog
          onClose={() => setAdding(false)}
          onAdded={() => {
            setJobsMode("open");
            pollJobs();
          }}
        />
      )}
      <JobsPopup jobs={jobs} nas={nas?.working || null} mode={jobsMode} setMode={setJobsMode} />
    </div>
  );
}
