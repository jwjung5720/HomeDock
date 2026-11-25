// Where ReFind keeps the private project list and the MCP read log.
// The MCP server is started by Claude Code from any folder, so paths come from this file's location, not the cwd.
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The web folder: the nearest folder above this module with a package.json (works from server/ and build/server/). */
export function webRoot(from = dirname(fileURLToPath(import.meta.url))): string {
  let d = resolve(from);
  while (!existsSync(join(d, "package.json"))) {
    const up = dirname(d);
    if (up === d) return resolve(from, "..");
    d = up;
  }
  return d;
}

export function dataPaths(env: NodeJS.ProcessEnv = process.env) {
  const dataDir = resolve(env.REFIND_DATA_DIR || join(webRoot(), "server/data"));
  return {
    dataDir,
    /** private: which folders are projects (written only by `npm run project`) */
    projectsFile: resolve(env.REFIND_PROJECTS_FILE || join(dataDir, "projects.json")),
    /** MCP read log: ids, revisions and line numbers only */
    logFile: resolve(env.REFIND_MCP_LOG || join(dataDir, "mcp-log.db")),
    /** notes written in ReFind (the web app creates it; the MCP server only opens it when it exists) */
    notesFile: resolve(env.REFIND_NOTES_DB || join(dataDir, "notes.db")),
  };
}
