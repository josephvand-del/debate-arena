// Debate Arena — Groq relay. The GROQ_API_KEY secret lives in Supabase
// (Edge Functions > Secrets); it never reaches the browser or GitHub.
// Deploy: Dashboard > Edge Functions > Deploy a new function > Via Editor,
// name it exactly "debate", paste this file, Deploy. Turn OFF "Verify JWT"
// for this function if the dashboard asks (the page sends the public
// publishable key; abuse is capped by the rate limit + token caps below).

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Free-tier Groq chat models, best first. On a 429 (daily/minute cap) the
// relay falls through to the next model instead of failing the debate.
const MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];

// Simple per-IP rate limit (in-memory; resets when the function recycles).
// A 6-round debate is ~18 calls, so 60/min/IP is generous for one human
// and useless for a scraper draining the free quota.
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > 60;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (rateLimited(ip)) return json({ error: "Too many requests — wait a minute." }, 429);

  const key = Deno.env.get("GROQ_API_KEY");
  if (!key) return json({ error: "GROQ_API_KEY secret is not set in Supabase." }, 500);

  let body: { messages?: unknown; temperature?: unknown; maxTokens?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Bad JSON" }, 400);
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length || messages.length > 40) return json({ error: "messages must be 1-40 items" }, 400);
  for (const m of messages) {
    if (!m || typeof m !== "object") return json({ error: "bad message" }, 400);
    const { role, content } = m as { role?: unknown; content?: unknown };
    if (!["system", "user", "assistant"].includes(String(role))) return json({ error: "bad role" }, 400);
    if (typeof content !== "string" || content.length > 12000) return json({ error: "bad content" }, 400);
  }

  const temperature = Math.min(1.5, Math.max(0, Number(body.temperature ?? 0.7) || 0.7));
  const maxTokens = Math.min(800, Math.max(50, Number(body.maxTokens ?? 350) || 350));

  let lastStatus = 0;
  let lastText = "";
  for (const model of MODELS) {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, stream: true }),
    });
    if (r.ok && r.body) {
      return new Response(r.body, {
        headers: { ...CORS, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
      });
    }
    lastStatus = r.status;
    lastText = await r.text().catch(() => "");
    // 429 = free cap hit on this model: try the next one. Anything else
    // (bad key, bad request) will fail the same way on every model.
    if (r.status !== 429) break;
  }
  return json(
    { error: `Groq answered ${lastStatus}. ${lastStatus === 429 ? "Free daily limit hit on all models — try again tomorrow or use the local engine." : lastText.slice(0, 200)}` },
    lastStatus === 429 ? 429 : 502,
  );
});
