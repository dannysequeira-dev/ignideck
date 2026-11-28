// Minimal mock of the OmniRoute management/inference surface used by capacity checks. No real providers.
import http from "node:http";

export function startMockOmniroute({ inference = "test-inference-token", read = "test-read-token", combos = ["coding-balanced", "coding-fast"], providers = [{ provider: "gemini", name: "gemini-free", isActive: true, testStatus: "active" }] } = {}) {
  const srv = http.createServer((req, res) => {
    const auth = req.headers.authorization ?? "";
    const json = (s, b) => res.writeHead(s, { "content-type": "application/json" }).end(JSON.stringify(b));
    if (req.url === "/api/health") return json(200, { ok: true });
    if (req.url === "/v1/models") return auth === `Bearer ${inference}` ? json(200, { data: combos.map((id) => ({ id })) }) : json(401, { error: "unauthorized" });
    if (req.url === "/api/providers") return auth === `Bearer ${read}` ? json(200, { connections: providers }) : json(401, {});
    json(404, {});
  });
  return new Promise((resolve) => srv.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => srv.close(r)) })));
}
