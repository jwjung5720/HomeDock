import { legacyMark } from "./legacyMarks.ts";
import { parseEvidenceHash } from "./evidence.ts";

// A note as a file to download: a safe file name from its title, and the text (title on top, then the body).

/** characters Windows, macOS and phones refuse in file names, and control characters */
const BAD = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

export function noteFile(title: string, body: string, ext: "txt" | "md", date = new Date()): { name: string; text: string } {
  const clean = title.replace(BAD, " ").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "").slice(0, 80).trim();
  const day = date.toLocaleDateString("sv-SE"); // 2026-11-29
  const name = `${clean || `메모 ${day}`}.${ext}`;
  body = exportBody(body, ext === "md");
  const head = title.trim();
  const text = (head ? (ext === "md" ? `# ${head}` : head) + "\n\n" : "") + body.replace(/\s+$/, "") + "\n";
  // Notepad on older Windows shows "\n"-only text as one line
  return { name, text: ext === "txt" ? text.replace(/\r?\n/g, "\r\n") : text };
}

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const EVIDENCE = /\[([^\]\n]{0,300})\]\((#open=[^)\s]+)\)/y;
const MEMO = /\[([^\]\n]{0,300})\]\(#view=notes&note=n[0-9a-f]{20}\)/y;
const IN_APP = /#open=|#view=notes&note=/;
const LEGACY = /<u>|<mark>|data-refind-color="/;
const WRAPPER = /<(\/?)(u|mark|span)(?:[ \t]+[^<>\r\n]*)?>/iy;

/**
 * In-app evidence links ("[문서 · 4쪽](#open=…)") mean nothing outside ReFind: each real one becomes "(출처: 문서 · 4쪽)",
 * and a link to another memo keeps its name as "이름(ReFind 메모)".
 * Markdown code is copied as written (fenced and indented blocks, inline code), and so is a backslash-escaped
 * "\[", so an example of the link syntax in a spec or how-to note survives. Everything else stays byte for byte.
 * (Plain scanning, no Markdown library: the server runs on Node's own modules.)
 */
export function evidenceAsText(body: string): string {
  return exportBody(body, false);
}

function exportBody(body: string, stripLegacyMarks: boolean): string {
  const hasLinks = IN_APP.test(body);
  stripLegacyMarks = stripLegacyMarks && LEGACY.test(body);
  if (!hasLinks && !stripLegacyMarks) return body;
  const lines = body.split(/(?<=\n)/);
  let out = "";
  let fence: { ch: string; len: number; quoted: boolean } | null = null;
  let blankBefore = true, inIndented = false;
  let para = ""; // a run of ordinary lines: inline code may span them
  const flush = () => {
    out += inline(para, stripLegacyMarks);
    para = "";
  };
  for (const line of lines) {
    const text = line.replace(/\r?\n$/, "");
    const quotedBody = text.replace(/^(?: {0,3}>[ \t]?)+/, "");
    if (fence?.quoted && quotedBody === text) fence = null;
    if (fence) {
      out += line;
      const m = (fence.quoted ? quotedBody : text).match(FENCE);
      if (m && m[1][0] === fence.ch && m[1].length >= fence.len && !m[2].trim()) fence = null;
      continue;
    }
    const open = quotedBody.match(FENCE);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      flush();
      fence = { ch: open[1][0], len: open[1].length, quoted: quotedBody !== text };
      out += line;
      blankBefore = inIndented = false;
      continue;
    }
    const blank = !text.trim();
    if (!blank && (blankBefore || inIndented) && /^( {4}|\t)/.test(text) && !para) {
      out += line; // indented code block
      inIndented = true;
      blankBefore = false;
      continue;
    }
    if (blank) {
      flush();
      out += line;
      blankBefore = true;
      continue;
    }
    inIndented = false;
    blankBefore = false;
    para += line;
  }
  flush();
  return out;
}

/** Rewrite links and legacy formatting outside code and escapes. */
function inline(s: string, stripLegacyMarks: boolean): string {
  if (!IN_APP.test(s) && !(stripLegacyMarks && LEGACY.test(s))) return s;
  let out = "";
  const wrappers: { name: string; start: number; length: number; legacy: boolean }[] = [];
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === "\\") {
      out += s.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === "`") {
      let n = 1;
      while (s[i + n] === "`") n++;
      const ticks = "`".repeat(n);
      // the span ends at the next run of exactly as many backticks; without one the backticks are plain text
      let j = i + n, end = -1;
      while ((j = s.indexOf(ticks, j)) >= 0) {
        if (s[j + n] !== "`" && s[j - 1] !== "`") { end = j + n; break; }
        while (s[j] === "`") j++;
      }
      if (end > 0) {
        out += s.slice(i, end);
        i = end;
      } else {
        out += ticks;
        i += n;
      }
      continue;
    }
    if (stripLegacyMarks && c === "<") {
      WRAPPER.lastIndex = i;
      const tag = WRAPPER.exec(s);
      if (tag) {
        const [raw, closing, name] = tag;
        const scope = wrappers.at(-1);
        if (!closing) wrappers.push({ name: name.toLowerCase(), start: out.length, length: raw.length, legacy: legacyMark(raw) !== null });
        else if (scope?.name === name.toLowerCase()) {
          wrappers.pop();
          if (scope.legacy) {
            out = out.slice(0, scope.start) + out.slice(scope.start + scope.length);
            i += raw.length;
            continue;
          }
        }
        out += raw;
        i += raw.length;
        continue;
      }
    }
    if (c === "!" && s[i + 1] === "[") {
      // keep image syntax (![alt](...)) untouched so it is not rewritten as a memo or evidence link
      out += "![";
      i += 2;
      continue;
    }
    if (c === "[") {
      EVIDENCE.lastIndex = i;
      const m = EVIDENCE.exec(s);
      if (m && !m[1].includes("`") && parseEvidenceHash(m[2])) {
        out += `(출처: ${m[1]})`;
        i += m[0].length;
        continue;
      }
      // a link to another memo opens nothing outside ReFind: its name stays, marked as a memo
      MEMO.lastIndex = i;
      const n = MEMO.exec(s);
      if (n && !n[1].includes("`")) {
        out += `${n[1]}(ReFind 메모)`;
        i += n[0].length;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}
