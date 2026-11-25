// Register project folders for the Markdown cards and the MCP server. This is the only way to add a folder:
// the web app and the MCP server can read the list but never change it.
//   npm run project -- add <name> <absolute folder path>
//   npm run project -- list
//   npm run project -- remove <name>
import { dataPaths } from "./paths.ts";
import { addProject, DocIndex, readConfig, removeProject } from "./projects.ts";

const paths = dataPaths();
const [cmd, ...args] = process.argv.slice(2);

async function main() {
  if (cmd === "add" && args.length === 2) {
    const p = await addProject(paths.projectsFile, args[0], args[1], { dataDir: paths.dataDir });
    const s = await new DocIndex(paths.projectsFile, { dataDir: paths.dataDir }).scan(p);
    console.log(`등록함: ${p.name} → ${p.root}`);
    console.log(`Markdown 문서 ${s.docs.length}개${Object.keys(s.excluded).length ? ` · 제외 ${JSON.stringify(s.excluded)}` : ""}`);
    return;
  }
  if (cmd === "list" && !args.length) {
    const cfg = await readConfig(paths.projectsFile);
    if (!cfg.projects.length) console.log("등록한 프로젝트가 없어요.");
    for (const p of cfg.projects) console.log(`${p.name}\t${p.root}`);
    return;
  }
  if (cmd === "remove" && args.length === 1) {
    console.log((await removeProject(paths.projectsFile, args[0])) ? `뺐어요: ${args[0]} (폴더와 파일은 그대로예요)` : `없는 이름이에요: ${args[0]}`);
    return;
  }
  console.error("사용법: npm run project -- add <이름> <폴더 절대 경로> | list | remove <이름>");
  process.exitCode = 2;
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
