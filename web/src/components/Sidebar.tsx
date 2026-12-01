import { SunDim, CalendarDays, HardDrive, Home, Inbox, Monitor, Moon, Orbit, PanelLeftClose, PanelLeftOpen, PenLine, Plus, Search, Settings, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import type { Health, NasStatus } from "../../shared/types";
import { SidebarNotes } from "./Notes";
import type { ThemePref } from "./ui";

export type SideNav = "home" | "all" | "folders" | "calendar" | "map" | null;

/**
 * The one sidebar (replaces the dock, the file explorer and the tab row): find, a new memo, the three places
 * (home, library, calendar, map), then every memo grouped by project.
 */
export default function Sidebar({ current, noteId, onHome, onLibrary, onCalendar, onMap, onSearch, onNew, onNewInFolder, creating, onPick, onCollapse, health, nas, onNas, theme, pickTheme, drawer }: {
  current: SideNav; noteId: string | null; onHome: () => void; onLibrary: () => void; onCalendar: () => void; onMap: () => void; onSearch: () => void;
  onNew: () => void; onNewInFolder:(folderId:string)=>void; creating: boolean; onPick: (id: string, newTab?: boolean) => void; onCollapse: () => void;
  health: Health | null; nas: NasStatus | null; onNas: () => void; theme: ThemePref; pickTheme: (t: ThemePref) => void; drawer: boolean;
}) {
  const [settings, setSettings] = useState(false);
  // the settings menu closes on Esc wherever the focus is, and when the screen changes under it
  useEffect(() => {
    if (!settings) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setSettings(false); };
    const away = () => setSettings(false);
    addEventListener("keydown", esc);
    addEventListener("hashchange", away);
    addEventListener("refind:navigated", away);
    return () => { removeEventListener("keydown", esc); removeEventListener("hashchange", away); removeEventListener("refind:navigated", away); };
  }, [settings]);
  const [createFolder, setCreateFolder] = useState(0);
  const files = nas?.configured ? nas.roots.reduce((n, r) => n + r.files, 0) : 0; // the same count the library and the NAS folders show
  const place = (key: SideNav, label: string, Icon: typeof Home, run: () => void, extra?: string) => (
    <button type="button" className="rf-nav" aria-current={current === key ? "page" : undefined} onClick={run}>
      <Icon size={18} strokeWidth={1.8} />{label}{extra && <span className="rf-nav-c">{extra}</span>}
    </button>
  );
  return (
    <aside className={"rf-side" + (drawer ? " drawer" : "")} aria-label="사이드바">
      <div className="rf-brand">
        <button type="button" onClick={onHome} aria-label="ReFind 홈">re<b>find</b></button>
        <button type="button" className="rf-icon" title="사이드바 접기 (Ctrl B)" aria-label="사이드바 접기" onClick={onCollapse}><PanelLeftClose size={17} /></button>
      </div>
      <button type="button" className="rf-find" onClick={onSearch} aria-label="검색과 명령 (Ctrl K)"><Search size={17} />찾기<kbd>Ctrl K</kbd></button>
      <button type="button" className="rf-new" onClick={onNew} disabled={creating} aria-label="새 메모"><Plus size={18} />새 메모</button>
      <nav className="rf-places" aria-label="작업 공간">
        {place("home", "홈", Home, onHome)}
        {place("all", "자료함", Inbox, onLibrary)}
        {place("folders", "NAS", HardDrive, onNas, files ? files.toLocaleString() : undefined)}
        {place("calendar", "일정", CalendarDays, onCalendar)}
        {place("map", "기억 탐색", Orbit, onMap)}
      </nav>
      <div className="rf-side-sec rf-note-section">
        <span>메모</span>
        <button type="button" className="rf-icon" aria-label="메모 폴더 만들기" title="메모 폴더 만들기"
          onClick={() => setCreateFolder((n) => n+1)}><Plus size={16} /></button>
      </div>
      <div className="rf-side-notes scroll-thin"><SidebarNotes byProject activeId={noteId} onPick={onPick}
        createFolder={createFolder} onNewInFolder={onNewInFolder} creatingNote={creating} /></div>
      <div className="rf-side-foot">
        <span className="rf-side-status">
          <span className="rf-dot" data-off={health && !health.karakeep ? "" : undefined} />
          {health ? (health.karakeep ? "연결됨" : "저장소 연결 끊김") : "확인 중"}
        </span>
        <div className="relative">
          <button type="button" className="rf-icon" title="설정" aria-label="설정" aria-expanded={settings} onClick={() => setSettings((o) => !o)}><Settings size={17} /></button>
          {settings && <>
            <button className="desk-menu-scrim" aria-label="설정 닫기" tabIndex={-1} onClick={() => setSettings(false)} />
            <div className="desk-menu rf-settings" role="menu" aria-label="설정" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setSettings(false); } }}>
              <p>화면 색</p>
              {([["dark", "어둡게", Moon], ["dim", "덜 밝게", SunDim], ["light", "밝게", Sun], ["system", "기기 설정에 맞춤", Monitor]] as const).map(([v, l, I]) =>
                <button key={v} role="menuitemradio" aria-checked={theme === v} onClick={() => { pickTheme(v); setSettings(false); }}><I size={15} />{l}</button>)}
            </div>
          </>}
        </div>
      </div>
    </aside>
  );
}

/** Primary mobile actions and a drawer for folders, calendar, map, and settings. */
export function BottomBar({ current, onHome, onNotes, onNew, onLibrary, onNas, onSearch, onMenu, menuOpen, creating }: {
  onMenu: () => void;
  menuOpen: boolean;
  current: "home" | "notes" | "all" | "folders" | null; onHome: () => void; onNotes: () => void; onNew: () => void; onLibrary: () => void; onNas: () => void; onSearch: () => void; creating: boolean;
}) {
  const tab = (key: string, label: string, Icon: typeof Home, run: () => void) => (
    <button type="button" aria-current={current === key ? "page" : undefined} onClick={run}><Icon size={22} strokeWidth={1.8} />{label}</button>
  );
  return (
    <nav className="rf-bottom" aria-label="아래 탭">
      {tab("home", "홈", Home, onHome)}
      {tab("notes", "메모", PenLine, onNotes)}
      <button type="button" className="rf-bottom-new" aria-label="새 메모" onClick={onNew} disabled={creating}><i><Plus size={26} /></i></button>
      {tab("all", "자료함", Inbox, onLibrary)}
      {tab("folders", "NAS", HardDrive, onNas)}
      {tab("search", "찾기", Search, onSearch)}
      <button type="button" onClick={onMenu} aria-label="사이드바 열기" aria-expanded={menuOpen}>
        <PanelLeftOpen size={21} strokeWidth={1.8} />메뉴
      </button>
    </nav>
  );
}

