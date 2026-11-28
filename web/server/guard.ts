// Request checks that keep other web pages out of this server.
// - Writes: a page on another site can make the browser send a "simple" POST (text/plain or a form)
//   without asking first. Writes therefore need Sec-Fetch-Site same-origin/none (when the browser sends it)
//   and, for POST, a JSON body or the file upload header — both force the browser's CORS check.
// - Host: a site that re-points its own domain name to this computer (DNS rebinding) would otherwise be
//   able to read answers. Only IP addresses, localhost, this computer's name, *.local, *.ts.net and
//   names listed in ALLOWED_HOSTS are accepted.
import { hostname } from "node:os";
import { isIP } from "node:net";
import type { IncomingHttpHeaders } from "node:http";

export type Refusal = { status: number; error: string };

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function writeRefusal(method: string | undefined, headers: IncomingHttpHeaders): Refusal | null {
  const m = (method || "GET").toUpperCase();
  if (READ_METHODS.has(m)) return null;
  const site = headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") return { status: 403, error: "다른 사이트에서 보낸 요청은 받지 않아요" };
  if (m === "POST") {
    const type = String(headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json" && headers["x-file-name"] === undefined) return { status: 415, error: "JSON으로 보내 주세요" };
  }
  return null;
}

/** Host header without the port, lower-cased; IPv6 brackets removed. */
function hostOnly(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(1, h.indexOf("]") > 0 ? h.indexOf("]") : undefined);
  const i = h.lastIndexOf(":");
  return i > 0 && h.indexOf(":") === i ? h.slice(0, i) : h;
}

export function hostAllowed(host: string | undefined, extra: string[] = [], machine = hostname()): boolean {
  if (!host) return false;
  const h = hostOnly(host).replace(/\.$/, "");
  if (!h) return false;
  if (isIP(h)) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".ts.net")) return true;
  if (h === machine.toLowerCase()) return true;
  return extra.map((x) => x.trim().toLowerCase()).filter(Boolean).includes(h);
}

export const allowedHostsFromEnv = () => (process.env.ALLOWED_HOSTS || "").split(",");

/** Host names that only a program on this computer uses (tests, tools): no Tailscale identity needed. */
const LOCAL_NAMES = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Who may use the app when it is reached through Tailscale Serve. Serve adds `Tailscale-User-Login`
 * (and removes any copy the client sent), so a request carrying a Tailscale name must come from one of
 * the allowed logins. Requests without it are only accepted on a local address (the server listens on
 * 127.0.0.1, so they come from this computer). An empty list switches the check off.
 */
export function identityRefusal(headers: IncomingHttpHeaders, allowed: string[], remote = "", lan: string[] = []): Refusal | null {
  const logins = allowed.map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!logins.length) return null;
  const login = headers["tailscale-user-login"];
  const who = (Array.isArray(login) ? login[0] : login)?.trim().toLowerCase();
  if (who) return logins.includes(who) ? null : { status: 403, error: "이 Tailscale 계정으로는 열 수 없어요" };
  const host = hostOnly(String(headers.host || "")).replace(/\.$/, "");
  if (LOCAL_NAMES.has(host)) return null;
  // the home network, when the owner chose to open it (ALLOWED_LAN, e.g. "192.168.0.")
  const from = remote.replace(/^::ffff:/, "");
  if (lan.map((x) => x.trim()).some((prefix) => prefix && from.startsWith(prefix))) return null;
  return { status: 403, error: "Tailscale 주소로 열어 주세요" };
}

export const allowedLoginsFromEnv = () => (process.env.ALLOWED_TAILSCALE_USERS || "").split(",");
export const allowedLanFromEnv = () => (process.env.ALLOWED_LAN || "").split(",");
