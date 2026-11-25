// stdio MCP server for Claude Code: `node build/server/mcp.js`.
// stdout carries only protocol messages; anything else goes to stderr. Reads no .env.local and no credentials.
import { AccessLog } from "./mcplog.ts";
import { createMcp, serveStdio } from "./mcpcore.ts";
import { dataPaths } from "./paths.ts";
import { DocIndex } from "./projects.ts";

const paths = dataPaths();
const index = new DocIndex(paths.projectsFile, { dataDir: paths.dataDir });
const log = new AccessLog(paths.logFile);
const { handle } = createMcp(index, log);

process.stdout.on("error", () => process.exit(0)); // client went away
serveStdio(handle, process.stdin, process.stdout).then(() => {
  log.close();
  process.exit(0);
});
