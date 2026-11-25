// stdio MCP server for Claude Code: `node build/server/mcp.js`.
// stdout carries only protocol messages; anything else goes to stderr. Reads no .env.local and no credentials.
// Never logs queries or document/note text.
import { AccessLog } from "./mcplog.ts";
import { createMcp, serveStdio } from "./mcpcore.ts";
import { NoteStore } from "./notes.ts";
import { dataPaths } from "./paths.ts";
import { DocIndex } from "./projects.ts";

const paths = dataPaths();
const index = new DocIndex(paths.projectsFile, { dataDir: paths.dataDir });
const log = new AccessLog(paths.logFile);
// the notes file is made by the web app; until then there are simply no notes
let notes: NoteStore | null = null;
const getNotes = () => (notes ??= NoteStore.openIfExists(paths.notesFile));
const { handle } = createMcp(index, log, getNotes);

process.stdout.on("error", () => process.exit(0)); // client went away
serveStdio(handle, process.stdin, process.stdout).then(() => {
  log.close();
  notes?.close();
  process.exit(0);
});
