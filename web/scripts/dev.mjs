// Runs the ReFind server and the Vite dev server together.
import { execFileSync } from "node:child_process";
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.server.json"], { stdio: "inherit" });
import { spawn } from "node:child_process";
const run = (cmd, args) => spawn(cmd, args, { stdio: "inherit", shell: false });
const s = run(process.execPath, ["--disable-warning=ExperimentalWarning", "build/server/index.js"]);
const v = run(process.execPath, ["node_modules/vite/bin/vite.js"]);
const stop = () => { s.kill(); v.kill(); process.exit(); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
s.on("exit", (c) => c && stop()); v.on("exit", stop);
