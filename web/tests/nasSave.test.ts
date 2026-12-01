import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NAS_SAVE_DIR, NasSaver } from "../server/nasSave.ts";

const note = (id: string, title: string, body: string) => ({ id, title, body });
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "rf-nassave-"));
  const share = join(dir, "share");
  mkdirSync(share);
  const saver = new NasSaver(new DatabaseSync(":memory:"), [{ name: "학교NAS", path: share }]);
  return { dir, share, saver, folder: join(share, NAS_SAVE_DIR) };
}

describe("NasSaver", () => {
  it("writes the note into the ReFind folder of the chosen NAS root", async () => {
    const { saver, folder } = setup();
    const r = await saver.save(note("n1", "기말 보고서", "본문"), "학교NAS", "txt");
    expect(r).toEqual({ path: `학교NAS/${NAS_SAVE_DIR}/기말 보고서.txt`, replaced: false });
    expect(readFileSync(join(folder, "기말 보고서.txt"), "utf8")).toBe("기말 보고서\r\n\r\n본문\r\n");
  });
  it("saving the same note again updates its own file, even after a rename", async () => {
    const { saver, folder } = setup();
    await saver.save(note("n1", "초안", "1"), "학교NAS", "md");
    const r = await saver.save(note("n1", "초안", "2"), "학교NAS", "md");
    expect(r.replaced).toBe(true);
    expect(readFileSync(join(folder, "초안.md"), "utf8")).toBe("# 초안\n\n2\n");
    expect(readdirSync(folder)).toEqual(["초안.md"]); // no temp files left behind
  });
  it("never overwrites a file it did not write: another note with the same title gets (2)", async () => {
    const { saver, folder } = setup();
    mkdirSync(folder);
    writeFileSync(join(folder, "회의.txt"), "사람이 만든 파일");
    const r = await saver.save(note("n2", "회의", "새 메모"), "학교NAS", "txt");
    expect(r.path.endsWith("회의 (2).txt")).toBe(true);
    expect(readFileSync(join(folder, "회의.txt"), "utf8")).toBe("사람이 만든 파일");
  });
  it("refuses an unknown root and a ReFind folder that is a link out of the NAS", async () => {
    const { saver, share, dir } = setup();
    await expect(saver.save(note("n1", "a", "b"), "다른NAS", "txt")).rejects.toThrow("없는 NAS");
    mkdirSync(join(dir, "outside"));
    symlinkSync(join(dir, "outside"), join(share, NAS_SAVE_DIR));
    await expect(saver.save(note("n1", "a", "b"), "학교NAS", "txt")).rejects.toThrow("NAS 밖");
    expect(readdirSync(join(dir, "outside"))).toEqual([]);
  });
  it("lists the roots and remembers where each note was saved", async () => {
    const { saver } = setup();
    expect(await saver.targets("n1")).toEqual([{ name: "학교NAS", saved: [] }]);
    await saver.save(note("n1", "초안", "1"), "학교NAS", "md");
    expect((await saver.targets("n1"))[0].saved.map((s) => s.path)).toEqual([`학교NAS/${NAS_SAVE_DIR}/초안.md`]);
  });
});
