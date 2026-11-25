// Markdown documents of explicitly registered project folders, read-only.
// - Only folders the user registered (private config file) are read; there is no general home-directory access.
// - Only regular .md/.markdown files. Hidden entries, symlinks, settings/credential/personal names and
//   secret-looking content are skipped. Files are opened read-only and never written or chmod-ed.
// - Documents are addressed by opaque ids, never by a path the caller sends.
import { createHash } from "node:crypto";
import { constants, mkdirSync } from "node:fs";
import { lstat, open, opendir, readFile, realpath, rename, writeFile, chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import {
  checkRange,
  DOC_ID_RE,
  PROJECT_NAME_RE,
  REVISION_RE,
  sliceLines,
  splitLines,
  summarize,
  type DocCard,
  type ExcludeReason,
  type LinesResponse,
  type ProjectInfo,
} from "../shared/projects.ts";

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_DOCS = 2000;
const MAX_DEPTH = 12;
const MD_EXT = new Set([".md", ".markdown"]);
const SKIP_DIRS = new Set(["node_modules", "@eaDir", "#recycle", "#snapshot", "$RECYCLE.BIN", "System Volume Information", "lost+found"]);
/** Names that suggest settings, credentials or personal material (checked on every folder and file name). */
const SENSITIVE_NAME =
  /(credential|secret|passw(?:or)?d|passwd|token|api[-_ ]?key|private|personal|(?:^|[^a-z])env(?:[^a-z]|$)|^config(?:[^a-z]|$)|^settings|개인|비밀|비번|자격\s*증명|설정|일기|diary)/i;
/** Content that looks like a key or token: the whole file is left out. */
const SECRET_CONTENT =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bAKIA[0-9A-Z]{16}\b|\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAIza[0-9A-Za-z_-]{35}\b/;
const SYSTEM_DIRS = ["/proc", "/sys", "/dev", "/etc", "/root", "/boot", "/run", "/var", "/usr", "/bin", "/sbin", "/lib", "/lib64", "/snap"];

export class ProjectError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Project {
  name: string;
  root: string;
}
interface Config {
  version: 1;
  projects: Project[];
}

/** A legal file or folder name to serve: decodable, no control characters, not absurdly long. */
export function legalName(name: string): boolean {
  return (
    name.length > 0 &&
    Buffer.byteLength(name) <= 255 &&
    name !== "." &&
    name !== ".." &&
    !name.includes("/") &&
    !name.includes("\\") &&
    !name.includes("�") &&
    !/[\x00-\x1f\x7f]/.test(name) &&
    !/[\uD800-\uDFFF]/.test(name.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ""))
  );
}
export const sensitiveName = (name: string) => SENSITIVE_NAME.test(name.normalize("NFC").replace(/\.(md|markdown)$/i, ""));
export const secretLike = (text: string) => SECRET_CONTENT.test(text);

export const docIdOf = (project: string, rel: string) => "d" + createHash("sha256").update(`${project}\0${rel}`).digest("hex").slice(0, 20);
export const revisionOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/**
 * Check a folder the user wants to register. Returns its real absolute path.
 * Refuses the filesystem root, the home folder itself and anything above it, system folders,
 * hidden or sensitive-looking folders, symlinks (anywhere in the path), and ReFind's own data folder.
 */
export async function checkRoot(path: string, opts: { home?: string; dataDir?: string } = {}): Promise<string> {
  if (typeof path !== "string" || !path || path.length > 4096) throw new ProjectError(400, "폴더 경로가 필요해요");
  if (!isAbsolute(path)) throw new ProjectError(400, "절대 경로로 적어 주세요");
  const abs = resolve(path);
  const st = await lstat(abs).catch(() => null);
  if (!st) throw new ProjectError(400, "폴더가 없어요");
  if (st.isSymbolicLink()) throw new ProjectError(400, "심볼릭 링크는 등록할 수 없어요. 실제 폴더 경로를 적어 주세요");
  if (!st.isDirectory()) throw new ProjectError(400, "폴더가 아니에요");
  const real = await realpath(abs);
  if (real !== abs) throw new ProjectError(400, `경로 중간에 심볼릭 링크가 있어요. 실제 경로(${real})를 적어 주세요`);
  const home = resolve(opts.home ?? homedir());
  if (real === sep) throw new ProjectError(400, "파일 시스템 전체는 등록할 수 없어요");
  if (real === home || home.startsWith(real + sep)) throw new ProjectError(400, "홈 폴더나 그 위 폴더는 등록할 수 없어요. 프로젝트 폴더 하나를 골라 주세요");
  if (SYSTEM_DIRS.some((d) => real === d || real.startsWith(d + sep))) throw new ProjectError(400, "시스템 폴더는 등록할 수 없어요");
  const parts = real.split(sep).filter(Boolean);
  if (parts.some((p) => p.startsWith("."))) throw new ProjectError(400, "숨김 폴더 안은 등록할 수 없어요");
  if (parts.some((p) => sensitiveName(p))) throw new ProjectError(400, "설정·자격 증명·개인 자료로 보이는 폴더는 등록할 수 없어요");
  if (opts.dataDir) {
    const d = resolve(opts.dataDir);
    if (real === d || real.startsWith(d + sep) || d.startsWith(real + sep)) throw new ProjectError(400, "ReFind 데이터 폴더와 겹치는 폴더는 등록할 수 없어요");
  }
  return real;
}

// ---- private config

export async function readConfig(file: string): Promise<Config> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (e: any) {
    if (e.code === "ENOENT") return { version: 1, projects: [] };
    throw new ProjectError(500, "프로젝트 설정 파일을 읽지 못했어요");
  }
  let x: any;
  try {
    x = JSON.parse(raw);
  } catch {
    throw new ProjectError(500, "프로젝트 설정 파일 형식이 잘못됐어요");
  }
  const list = Array.isArray(x?.projects) ? x.projects : [];
  const projects = list.filter((p: any) => typeof p?.name === "string" && PROJECT_NAME_RE.test(p.name) && typeof p.root === "string" && isAbsolute(p.root));
  return { version: 1, projects: projects.map((p: any) => ({ name: p.name, root: p.root })) };
}

async function writeConfig(file: string, cfg: Config) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, file);
}

export async function addProject(file: string, name: string, path: string, opts: { home?: string; dataDir?: string } = {}): Promise<Project> {
  if (!PROJECT_NAME_RE.test(name)) throw new ProjectError(400, "이름은 영문·숫자·한글·_- 로 1~40자예요");
  const root = await checkRoot(path, opts);
  const cfg = await readConfig(file);
  if (cfg.projects.some((p) => p.name === name)) throw new ProjectError(400, `이미 있는 이름이에요: ${name}`);
  if (cfg.projects.some((p) => p.root === root)) throw new ProjectError(400, "이미 등록한 폴더예요");
  cfg.projects.push({ name, root });
  await writeConfig(file, cfg);
  return { name, root };
}

export async function removeProject(file: string, name: string): Promise<boolean> {
  const cfg = await readConfig(file);
  const next = cfg.projects.filter((p) => p.name !== name);
  if (next.length === cfg.projects.length) return false;
  await writeConfig(file, { version: 1, projects: next });
  return true;
}

// ---- reading documents

export interface DocFile {
  docId: string;
  project: string;
  /** path inside the project, "/"-separated, NFC (display) */
  path: string;
  /** absolute path with the names the disk gave */
  abs: string;
  root: string;
}
interface Loaded {
  revision: string;
  text: string;
  bytes: number;
  mtimeMs: number;
}
type ReadResult = { ok: true; doc: Loaded } | { ok: false; reason: ExcludeReason };

/** Open read-only without following a symlink at the last step, check it is still a regular file in the project. */
async function readExact(f: DocFile): Promise<ReadResult> {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  let fh;
  try {
    fh = await open(f.abs, flags | (constants.O_NOATIME ?? 0)).catch((e) => {
      if (e.code === "EPERM" && constants.O_NOATIME) return open(f.abs, flags); // O_NOATIME needs file ownership
      throw e;
    });
  } catch (e: any) {
    return { ok: false, reason: e.code === "ELOOP" ? "symlink" : "unreadable" };
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) return { ok: false, reason: "unreadable" };
    if (st.size > MAX_FILE_BYTES) return { ok: false, reason: "tooLarge" };
    // a folder on the way could have been swapped for a link after the walk
    const real = await realpath(f.abs).catch(() => null);
    if (!real || !real.startsWith(f.root + sep)) return { ok: false, reason: "symlink" };
    const buf = await fh.readFile();
    if (buf.length > MAX_FILE_BYTES) return { ok: false, reason: "tooLarge" };
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf);
    } catch {
      return { ok: false, reason: "notUtf8" };
    }
    if (secretLike(text)) return { ok: false, reason: "secretLike" };
    return { ok: true, doc: { revision: revisionOf(buf), text, bytes: buf.length, mtimeMs: st.mtimeMs } };
  } finally {
    await fh.close();
  }
}

export interface Scan {
  docs: DocFile[];
  excluded: Partial<Record<ExcludeReason, number>>;
}

export class DocIndex {
  /** text cache for listing and search; key changes whenever the file is replaced or written */
  private cache = new Map<string, { key: string; r: ReadResult }>();
  readonly configFile: string;
  readonly opts: { home?: string; dataDir?: string };
  constructor(configFile: string, opts: { home?: string; dataDir?: string } = {}) {
    this.configFile = configFile;
    this.opts = opts;
  }

  async config() {
    return readConfig(this.configFile);
  }

  /** Registered projects, each re-checked (a folder can disappear or be replaced by a link). */
  async projects(): Promise<{ project: Project; info: ProjectInfo }[]> {
    const cfg = await this.config();
    const out = [];
    for (const p of cfg.projects) {
      let problem: string | null = null;
      try {
        const real = await checkRoot(p.root, this.opts);
        if (real !== p.root) problem = "등록한 경로가 바뀌었어요";
      } catch (e) {
        problem = (e as Error).message;
      }
      out.push({ project: p, info: { name: p.name, available: !problem, problem } });
    }
    return out;
  }

  async project(name: string): Promise<Project> {
    if (!PROJECT_NAME_RE.test(name)) throw new ProjectError(400, "프로젝트 이름이 잘못됐어요");
    const p = (await this.projects()).find((x) => x.project.name === name);
    if (!p) throw new ProjectError(404, "등록하지 않은 프로젝트예요");
    if (!p.info.available) throw new ProjectError(409, p.info.problem!);
    return p.project;
  }

  /** Walk one project folder: Markdown files only, nothing hidden, linked or sensitive. */
  async scan(p: Project): Promise<Scan> {
    const docs: DocFile[] = [];
    const excluded: Scan["excluded"] = {};
    const skip = (r: ExcludeReason) => (excluded[r] = (excluded[r] || 0) + 1);
    const walk = async (dir: string, rel: string, depth: number) => {
      if (depth > MAX_DEPTH) return;
      let d;
      try {
        d = await opendir(dir);
      } catch {
        return skip("unreadable");
      }
      const names: string[] = [];
      for await (const ent of d) names.push(ent.name);
      names.sort();
      for (const name of names) {
        if (SKIP_DIRS.has(name)) continue;
        const full = join(dir, name);
        const isMd = MD_EXT.has(extname(name).toLowerCase());
        const ls = await lstat(full).catch(() => null);
        if (!ls) {
          // a name that isn't valid UTF-8 comes back with U+FFFD and can't be opened by that name
          if (isMd && !legalName(name)) skip("badName");
          continue;
        }
        if (!ls.isDirectory() && !isMd) continue; // other files are simply not documents
        if (name.startsWith(".")) {
          skip("hidden");
          continue;
        }
        if (ls.isSymbolicLink()) {
          skip("symlink");
          continue;
        }
        if (!legalName(name)) {
          skip("badName");
          continue;
        }
        if (sensitiveName(name)) {
          skip("sensitiveName");
          continue;
        }
        const relPath = rel ? `${rel}/${name}` : name;
        if (ls.isDirectory()) await walk(full, relPath, depth + 1);
        else if (ls.isFile()) {
          if (ls.size > MAX_FILE_BYTES) {
            skip("tooLarge");
            continue;
          }
          if (docs.length >= MAX_DOCS) {
            skip("limit");
            continue;
          }
          docs.push({ docId: docIdOf(p.name, relPath), project: p.name, path: relPath.normalize("NFC"), abs: full, root: p.root });
        }
      }
    };
    await walk(p.root, "", 0);
    return { docs, excluded };
  }

  /** Read through the cache (file identity + size + times). Use readFresh for answers that must be exact. */
  private async readCached(f: DocFile): Promise<ReadResult> {
    const st = await lstat(f.abs).catch(() => null);
    if (!st || !st.isFile()) return { ok: false, reason: st?.isSymbolicLink() ? "symlink" : "unreadable" };
    const key = `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
    const hit = this.cache.get(f.abs);
    if (hit && hit.key === key) return hit.r;
    const r = await readExact(f);
    this.cache.set(f.abs, { key, r });
    return r;
  }

  /** All readable documents of one or all projects, with their text. */
  async load(name?: string): Promise<{ files: { f: DocFile; doc: Loaded }[]; excluded: Scan["excluded"] }> {
    const ps = name ? [await this.project(name)] : (await this.projects()).filter((x) => x.info.available).map((x) => x.project);
    const files: { f: DocFile; doc: Loaded }[] = [];
    const excluded: Scan["excluded"] = {};
    for (const p of ps) {
      const s = await this.scan(p);
      for (const [k, v] of Object.entries(s.excluded)) excluded[k as ExcludeReason] = (excluded[k as ExcludeReason] || 0) + v;
      for (const f of s.docs) {
        const r = await this.readCached(f);
        if (r.ok) files.push({ f, doc: r.doc });
        else excluded[r.reason] = (excluded[r.reason] || 0) + 1;
      }
    }
    return { files, excluded };
  }

  async cards(name: string): Promise<{ docs: DocCard[]; excluded: Scan["excluded"] }> {
    const { files, excluded } = await this.load(name);
    const docs = files.map(({ f, doc }) => ({
      docId: f.docId,
      project: f.project,
      path: f.path,
      revision: doc.revision,
      lineCount: splitLines(doc.text).length,
      bytes: doc.bytes,
      modifiedAt: new Date(doc.mtimeMs).toISOString(),
      ...summarize(doc.text, f.path.split("/").pop()!.replace(/\.(md|markdown)$/i, "")),
    }));
    return { docs, excluded };
  }

  /** Find a document by id among the current files of all available projects. */
  async find(docId: unknown): Promise<DocFile> {
    if (typeof docId !== "string" || !DOC_ID_RE.test(docId)) throw new ProjectError(400, "invalid docId");
    for (const { project, info } of await this.projects()) {
      if (!info.available) continue;
      const f = (await this.scan(project)).docs.find((d) => d.docId === docId);
      if (f) return f;
    }
    throw new ProjectError(404, "unknown docId: the document is not in a registered project (any more). Search again.");
  }

  /** Current revision of each document id (null when gone). Used to show whether a logged read still matches. */
  async revisions(ids: string[]): Promise<Map<string, { path: string; revision: string }>> {
    const want = new Set(ids);
    const out = new Map<string, { path: string; revision: string }>();
    if (!want.size) return out;
    const { files } = await this.load();
    for (const { f, doc } of files) if (want.has(f.docId)) out.set(f.docId, { path: f.path, revision: doc.revision });
    return out;
  }

  /** Read the file now (no cache) and return its revision and lines. */
  async readFresh(docId: unknown): Promise<{ f: DocFile; doc: Loaded; lines: string[] }> {
    const f = await this.find(docId);
    const r = await readExact(f);
    if (!r.ok) throw new ProjectError(409, `the document can't be served (${r.reason})`);
    return { f, doc: r.doc, lines: splitLines(r.doc.text) };
  }

  /**
   * Lines of a document. With `revision`, a changed document answers `stale` instead of lines,
   * because line numbers from the old revision may point at different text now.
   */
  async lines(
    docId: unknown,
    from: unknown,
    to: unknown,
    revision?: unknown,
  ): Promise<({ status: "ok" } & LinesResponse) | { status: "stale"; docId: string; project: string; path: string; requestedRevision: string; currentRevision: string }> {
    if (revision !== undefined && (typeof revision !== "string" || !REVISION_RE.test(revision))) throw new ProjectError(400, "invalid revision");
    const { f, doc, lines } = await this.readFresh(docId);
    if (revision !== undefined && revision !== doc.revision)
      return { status: "stale", docId: f.docId, project: f.project, path: f.path, requestedRevision: revision as string, currentRevision: doc.revision };
    const r = checkRange(from, to, lines.length);
    if (typeof r === "string") throw new ProjectError(400, r);
    const s = sliceLines(lines, r);
    return {
      status: "ok",
      docId: f.docId,
      project: f.project,
      path: f.path,
      revision: doc.revision,
      lineCount: lines.length,
      from: r.from,
      to: s.to,
      clamped: r.clamped,
      nextFrom: s.nextFrom ?? (r.clamped && r.to < lines.length && s.to === r.to ? r.to + 1 : null),
      lines: s.lines,
    };
  }

  /** Plain substring search over paths and lines (NFC, case-insensitive). No embeddings, no LLM. */
  async search(query: string, opts: { project?: string; limit?: number } = {}) {
    const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20);
    const hits = await this.searchScored(query, opts);
    hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return hits.slice(0, limit).map(({ score: _s, ...h }) => h);
  }

  /** All matching documents with their score (MCP merges these with matching notes). */
  async searchScored(query: string, opts: { project?: string } = {}) {
    const terms = [...new Set(query.normalize("NFC").toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);
    if (!terms.length) return [];
    const { files } = await this.load(opts.project);
    const hits = [];
    for (const { f, doc } of files) {
      const lines = splitLines(doc.text);
      const lower = lines.map((l) => l.normalize("NFC").toLowerCase());
      const path = f.path.toLowerCase();
      let score = 0;
      const matched = new Set<string>();
      const matches: { line: number; text: string }[] = [];
      for (const t of terms) {
        if (path.includes(t)) {
          score += 3;
          matched.add(t);
        }
      }
      for (let i = 0; i < lower.length; i++) {
        const ts = terms.filter((t) => lower[i].includes(t));
        if (!ts.length) continue;
        ts.forEach((t) => matched.add(t));
        score += ts.length;
        if (matches.length < 5) matches.push({ line: i + 1, text: snippet(lines[i], lower[i].indexOf(ts[0])) });
      }
      if (!matched.size) continue;
      score += matched.size * 10; // documents with more of the terms first
      const first = matches[0]?.line ?? 1;
      const from = Math.max(1, first - 5);
      hits.push({
        docId: f.docId,
        project: f.project,
        path: f.path,
        title: summarize(doc.text, f.path).title,
        revision: doc.revision,
        lineCount: lines.length,
        matchedTerms: terms.filter((t) => matched.has(t)),
        matches,
        suggestedRange: { from, to: Math.min(lines.length, from + 39) },
        score,
      });
    }
    return hits;
  }
}

function snippet(line: string, at: number): string {
  if (line.length <= 160) return line;
  const s = Math.max(0, Math.min(at - 40, line.length - 160));
  return (s > 0 ? "…" : "") + line.slice(s, s + 160) + (s + 160 < line.length ? "…" : "");
}
