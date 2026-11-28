// Sole path in and out of OmniRoute: TCP forward :20128 in, allowlisted CONNECT :3128 out (TLS is end to end).
import net from "node:net";
import http from "node:http";
import fs from "node:fs";
import { lookup } from "node:dns/promises";
const allow = () => new Set(fs.readFileSync("/allow/egress-allowlist.txt", "utf8").split(/\r?\n/).map((l) => l.replace(/#.*/, "").trim().toLowerCase()).filter(Boolean));
const priv = new net.BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16], ["224.0.0.0", 3]]) priv.addSubnet(a, p);
const log = (...x) => console.log(new Date().toISOString(), ...x);
const pipe = (a, b) => { a.pipe(b).pipe(a); for (const [x, y] of [[a, b], [b, a]]) { x.on("error", () => y.destroy()); x.on("close", () => y.destroy()); } };
net.createServer((c) => pipe(c, net.connect(20128, "omniroute"))).listen(20128);
const proxy = http.createServer((q, r) => { log("DENY plain-http", q.method); r.writeHead(403).end(); });
proxy.on("connect", async (q, c, head) => {
  c.on("error", () => {});
  const m = /^([a-z0-9.-]+):443$/i.exec(q.url), host = m?.[1].toLowerCase();
  try {
    if (!host || net.isIP(host) || !allow().has(host)) throw new Error("not-allowlisted");
    const { address } = await lookup(host, { family: 4 });
    if (priv.check(address)) throw new Error("private-address");
    const u = net.connect(443, address, () => { log("ALLOW", host); c.write("HTTP/1.1 200 OK\r\n\r\n"); u.write(head); pipe(c, u); });
    u.on("error", () => c.destroy());
  } catch (e) { log("DENY", String(q.url).slice(0, 100).replace(/[^\w.:-]/g, "?"), e.message); c.end("HTTP/1.1 403 Forbidden\r\n\r\n"); }
});
proxy.listen(3128);
