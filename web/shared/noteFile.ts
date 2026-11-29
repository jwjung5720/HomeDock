// A note as a file to download: a safe file name from its title, and the text (title on top, then the body).

/** characters Windows, macOS and phones refuse in file names, and control characters */
const BAD = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

export function noteFile(title: string, body: string, ext: "txt" | "md", date = new Date()): { name: string; text: string } {
  const clean = title.replace(BAD, " ").replace(/\s+/g, " ").trim().replace(/^\.+|\.+$/g, "").slice(0, 80).trim();
  const day = date.toLocaleDateString("sv-SE"); // 2026-11-29
  const name = `${clean || `메모 ${day}`}.${ext}`;
  const head = title.trim();
  const text = (head ? (ext === "md" ? `# ${head}` : head) + "\n\n" : "") + body.replace(/\s+$/, "") + "\n";
  // Notepad on older Windows shows "\n"-only text as one line
  return { name, text: ext === "txt" ? text.replace(/\r?\n/g, "\r\n") : text };
}
