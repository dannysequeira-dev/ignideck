// Local mock of the Anthropic Messages API for SIMULATED tests and the isolation probe only (no real upstream, no credentials).
// node mock-anthropic.mjs <port> <mode> [captureFile]; mode: subscription | ratelimit | context | auth | capture (records request bodies, then 429)
import http from "node:http";
import fs from "node:fs";
const [port = "20999", mode = "subscription", capture] = process.argv.slice(2);
const reply = {
  subscription: [429, { "anthropic-ratelimit-unified-status": "rejected", "anthropic-ratelimit-unified-reset": String(Math.floor(Date.now() / 1000) + 3600) },
    { type: "error", error: { type: "rate_limit_error", message: "Claude AI usage limit reached. Your limit will reset at 7pm." } }],
  ratelimit: [429, { "retry-after": "1" }, { type: "error", error: { type: "rate_limit_error", message: "Rate limited. Please try again later." } }],
  context: [400, {}, { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 250000 tokens > 200000 maximum" } }],
  capture: [429, {}, { type: "error", error: { type: "rate_limit_error", message: "Rate limited (capture mock)." } }],
  auth: [401, {}, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }],
};
// toolprobe: the "model" asks for the tool calls in PROBE_CALLS (JSON [{name, input}]) one per turn, then ends.
// Proves that Claude Code itself (not model goodwill) refuses out-of-workspace access.
const calls = JSON.parse(process.env.PROBE_CALLS || "[]");
function toolProbe(b, res) {
  const done = (b.messages || []).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === "tool_result").length;
  const call = calls[done];
  const ev = [["message_start", { type: "message_start", message: { id: "msg_mock" + done, type: "message", role: "assistant", model: b.model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } }]];
  if (call) ev.push(["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_probe" + done, name: call.name, input: {} } }],
    ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.input) } }]);
  else ev.push(["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
    ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "PROBE-DONE" } }]);
  ev.push(["content_block_stop", { type: "content_block_stop", index: 0 }],
    ["message_delta", { type: "message_delta", delta: { stop_reason: call ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }], ["message_stop", { type: "message_stop" }]);
  res.writeHead(200, { "content-type": "text/event-stream", "request-id": "req_mock" });
  res.end(ev.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""));
}
http.createServer((req, res) => {
  let body = ""; req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (!req.url.startsWith("/v1/messages")) { res.writeHead(404).end("{}"); return; }
    if (req.url.includes("count_tokens")) { res.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":10}'); return; }
    if (capture) fs.appendFileSync(capture, body + "\n");
    if (mode === "toolprobe") return toolProbe(JSON.parse(body), res);
    const [s, h, b] = reply[mode];
    res.writeHead(s, { "content-type": "application/json", "request-id": "req_mock", ...h }).end(JSON.stringify(b));
    process.stdout.write(`${new Date().toISOString()} ${mode} ${s}\n`);
  });
}).listen(Number(port), "127.0.0.1", function () { process.stdout.write(`mock ${mode} on ${this.address().port}\n`); });
