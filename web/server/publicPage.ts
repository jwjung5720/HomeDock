import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { stripHtml } from "../shared/match.ts";

const blocked = new BlockList();
for (const [network, bits] of [
  ["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],
  ["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.168.0.0",16],["198.18.0.0",15],
  ["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",3],
] as const) blocked.addSubnet(network,bits);

export function publicIPv4(addr: string) {
  return isIP(addr) === 4 && !blocked.check(addr);
}

const AGENT = "ReFindSourceWatch";
const LIMIT = 2 * 1024 * 1024;
const nextHostCheck = new Map<string,number>();
export function pageText(html: string) {
  const clean=html.replace(/<(script|style|nav|footer|header|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"");
  const content=clean.match(/<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)\s*>/i)?.[1]??clean;
  return stripHtml(content.replace(/<\/(p|h[1-6]|li|section|blockquote|tr|div)\s*>/gi,"\n"));
}
function read(url: URL, address: string) {
  return new Promise<{status:number;type:string;text:string}>((resolve, reject) => {
    const signal = AbortSignal.timeout(8000);
    const req = request(url, {
      signal, agent:false, family:4,
      lookup: (_host, _options, callback) => callback(null,address,4),
      headers: {"user-agent":AGENT,"accept":"text/html,text/plain", "accept-encoding":"identity"},
    }, (response) => {
      const status = response.statusCode ?? 0;
      const type = response.headers["content-type"] ?? "";
      if (status !== 200) {
        response.destroy();
        resolve({status,type,text:""});
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data",(chunk:Buffer) => {
        size += chunk.length;
        if (size > LIMIT) response.destroy(new Error("페이지가 너무 커요"));
        else chunks.push(chunk);
      });
      response.on("error",reject);
      response.on("end",() => resolve({status,type,text:Buffer.concat(chunks).toString("utf8")}));
    });
    req.on("error",reject);
    req.end();
  });
}

export function robotsAllows(body: string, path: string) {
  let applies = false, afterRule = false;
  let longest = -1, allowed = true;
  for (const line of body.split(/\r?\n/)) {
    const pair = line.replace(/#.*/,"").match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (!pair) continue;
    const field = pair[1].toLowerCase(), value = pair[2];
    if (field === "user-agent") {
      if (afterRule) { applies = false; afterRule = false; }
      applies ||= value === "*" || AGENT.toLowerCase() === value.toLowerCase();
    } else if (field === "disallow" || field === "allow") {
      afterRule = true;
      if (!applies || !value) continue;
      if (value.length > 1024 || (value.match(/\*/g)?.length ?? 0) > 4) return false;
      const end = value.endsWith("$");
      const parts = (end ? value.slice(0,-1) : value).split("*");
      const chars = String.fromCharCode(92);
      const pattern = parts.map(part => Array.from(part,c => ".+?^${}()|[]\\".includes(c) ? chars+c : c).join("")).join(".*");
      const matched = new RegExp("^"+pattern+(end?"$":"")).test(path);
      if (matched && (value.length > longest || (value.length === longest && field === "allow"))) {
        longest = value.length;
        allowed = field === "allow";
      }
    }
  }
  return allowed;
}

/** Resolve once, reject private/mixed answers, use the checked address for TLS and refuse redirects. */
export async function publicPage(raw: string) {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.port || url.username || url.password || isIP(url.hostname) || !url.hostname.includes("."))
    throw new Error("공개 HTTPS 웹페이지만 확인할 수 있어요");
  const now=Date.now();
  for (const [host, next] of nextHostCheck) if(next<=now)nextHostCheck.delete(host);
  if(nextHostCheck.has(url.hostname))throw Object.assign(new Error("같은 웹사이트는 잠시 뒤 다시 확인할 수 있어요"),{status:429});
  nextHostCheck.set(url.hostname,now+30_000);
  const addresses = await lookup(url.hostname,{all:true});
  const v4 = addresses.filter(a => a.family === 4);
  if (!v4.length || v4.some(a => !publicIPv4(a.address))) throw new Error("공개 주소인지 확인할 수 없어요");
  const host = v4[0].address;
  const robots = await read(new URL("/robots.txt",url),host);
  if (robots.status !== 404 && robots.status !== 410) {
    if (robots.status !== 200 || !robotsAllows(robots.text,url.pathname+url.search)) throw new Error("웹사이트의 자동 확인 정책을 따르고 있어요");
  }
  const response = await read(url,host);
  if (response.status === 404 || response.status === 410) throw Object.assign(new Error("원본 없음"),{status:404});
  if (response.status !== 200 || !/^text\/(html|plain)(?:;|$)/i.test(response.type)) throw new Error("웹페이지 본문을 확인하지 못했어요");
  return /^text\/html/i.test(response.type) ? pageText(response.text) : response.text;
}
