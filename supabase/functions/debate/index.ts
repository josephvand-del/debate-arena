// Debate Arena relay v2 — private (signed-in user only) + web fact-check.
// Secrets (Edge Functions > Secrets): GROQ_API_KEY required.
// Optional: OPENALEX_API_KEY / SEMANTIC_SCHOLAR_API_KEY (free; keyless works
// but shared pools rate-limit — academic evidence then just returns []).
// Optional: TAVILY_API_KEY (free at tavily.com, 1,000 searches/mo) for real
// web search in fact-checks. Without it, fact-check falls back to Wikipedia
// + Crossref lookups (weaker, still real sources).
// Deploy: Dashboard > Edge Functions > debate > paste this > Deploy.
// Verify JWT must be OFF (the function verifies the user itself below).

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];
const SB_URL = Deno.env.get("SUPABASE_URL") || "https://xwekulsnfarjibawqqih.supabase.co";
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY") || "";

const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > 60;
}
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

// Only Joseph: the request must carry a real signed-in user's token.
async function requireUser(req: Request): Promise<boolean> {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ") || auth.length < 60) return false;
  try {
    const r = await fetchT(`${SB_URL}/auth/v1/user`, {
      headers: { apikey: SB_ANON, Authorization: auth },
    }, 10000);
    if (!r.ok) return false;
    const u = await r.json();
    return !!(u && u.id);
  } catch {
    return false;
  }
}

// Nothing upstream may hang forever: abort if headers don't arrive in time.
async function fetchT(url: string, init: RequestInit = {}, ms = 30000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}
const GEMINI_MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"];
async function geminiStream(messages: unknown[], temperature: number, maxTokens: number): Promise<Response | null> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) return null;
  for (const model of GEMINI_MODELS) {
    try {
      const r = await fetchT("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, stream: true }),
      }, 45000);
      if (r.ok && r.body) return new Response(r.body, { headers: { ...CORS, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
    } catch { /* try next model */ }
  }
  return null;
}
async function groqDraft(key: string, messages: unknown[], temperature: number, maxTokens: number): Promise<string> {
  try {
    const r = await fetchT("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: MODELS[0], messages, temperature, max_tokens: maxTokens, reasoning_effort: "low" }),
    }, 30000);
    if (!r.ok) return "";
    const j = await r.json();
    return j.choices?.[0]?.message?.content || "";
  } catch { return ""; }
}
// Ensemble: Groq drafts, Gemini writes the final using the draft as raw
// material. Falls back to Groq alone if Gemini is unavailable.
async function ensembleStream(key: string, messages: unknown[], temperature: number, maxTokens: number): Promise<Response> {
  if (!Deno.env.get("GEMINI_API_KEY")) return groqStream(key, messages, temperature, maxTokens);
  const draft = await Promise.race([
    groqDraft(key, messages, temperature, maxTokens),
    new Promise<string>((resolve) => setTimeout(() => resolve(""), 30000)),
  ]);
  const finalMessages = draft
    ? [...messages, { role: "user", content: `A first draft was written by another model:\n\n${draft}\n\nWrite the FINAL version yourself: keep what is strong, fix weak logic, strawmen, repetition, and any citation not copied exactly from the verified sources. Follow every instruction above exactly. Output only the final version.` }]
    : messages;
  const gem = await geminiStream(finalMessages, temperature, maxTokens);
  if (gem) return gem;
  return groqStream(key, messages, temperature, maxTokens);
}
async function groqStream(key: string, messages: unknown[], temperature: number, maxTokens: number): Promise<Response> {
  let lastStatus = 0;
  let lastText = "";
  for (const model of MODELS) {
    let r: Response;
    try {
      r = await fetchT("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, stream: true, reasoning_effort: "low" }),
      }, 45000);
    } catch { lastStatus = 504; lastText = "Groq timed out"; continue; }
    if (r.ok && r.body) {
      return new Response(r.body, { headers: { ...CORS, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
    }
    lastStatus = r.status;
    lastText = await r.text().catch(() => "");
    if (r.status !== 429) break;
  }
  return json(
    { error: `Groq answered ${lastStatus}. ${lastStatus === 429 ? "Free daily limit hit on all models — try again tomorrow or use the local engine." : lastText.slice(0, 200)}` },
    lastStatus === 429 ? 429 : 502,
  );
}

// ---- web search for fact-checking ----
type Hit = { title: string; url: string; snippet: string };
async function tavilySearch(query: string): Promise<Hit[]> {
  const key = Deno.env.get("TAVILY_API_KEY");
  if (!key) return [];
  const r = await fetchT("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: key, query, max_results: 5, search_depth: "basic" }),
  }, 12000);
  if (!r.ok) return [];
  const j = await r.json();
  return (j.results || []).map((x: { title?: string; url?: string; content?: string }) => ({
    title: x.title || "", url: x.url || "", snippet: (x.content || "").slice(0, 900),
  }));
}
async function wikiSearch(query: string): Promise<Hit[]> {
  const r = await fetchT(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json`,
    { headers: { "User-Agent": "DebateArena/1.0 (fact-check)" } }, 10000,
  );
  if (!r.ok) return [];
  const j = await r.json();
  return ((j.query && j.query.search) || []).map((x: { title?: string; snippet?: string }) => ({
    title: `Wikipedia: ${x.title || ""}`,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent((x.title || "").replace(/ /g, "_"))}`,
    snippet: (x.snippet || "").replace(/<[^>]+>/g, "").slice(0, 700),
  }));
}
async function crossrefSearch(query: string): Promise<Hit[]> {
  const r = await fetchT(
    `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=3&select=title,URL,published`,
    { headers: { "User-Agent": "DebateArena/1.0 (fact-check)" } }, 10000,
  );
  if (!r.ok) return [];
  const j = await r.json();
  return (((j.message || {}).items) || []).map((x: { title?: string[]; URL?: string }) => ({
    title: `Study: ${(x.title || [""])[0]}`,
    url: x.URL || "",
    snippet: "",
  }));
}
async function exaSearch(query: string): Promise<Hit[]> {
  const key = Deno.env.get("EXA_API_KEY");
  if (!key) return [];
  const r = await fetchT("https://api.exa.ai/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key },
    body: JSON.stringify({ query, numResults: 5, contents: { highlights: true } }),
  }, 12000);
  if (!r.ok) return [];
  const j = await r.json();
  return (j.results || []).map((h: { title?: string; url?: string; highlights?: string[]; text?: string }) => ({
    title: h.title || h.url || "", url: h.url || "",
    snippet: ((h.highlights || []).join(" ") || h.text || "").slice(0, 900),
  })).filter((h: Hit) => h.url);
}

// ---- academic evidence: OpenAlex + Semantic Scholar (peer-reviewed) ----
async function fetchJson(url: string, headers: Record<string,string> = {}): Promise<any | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": "DebateArena/1.0 (fact-check)", ...headers }, signal: ctrl.signal });
    if (!r.ok) return null; // 429 shared pool etc: no academic hits, debate continues
    return await r.json();
  } catch { return null; } finally { clearTimeout(timer); }
}
function reconstructAbstract(inv: Record<string, number[]> | null | undefined): string {
  if (!inv) return "";
  const words: string[] = [];
  for (const [w, positions] of Object.entries(inv)) for (const i of positions) words[i] = w;
  return words.filter(Boolean).join(" ");
}
async function openAlexSearch(query: string): Promise<Hit[]> {
  const key = Deno.env.get("OPENALEX_API_KEY");
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=5&select=title,doi,publication_year,cited_by_count,abstract_inverted_index,primary_location` +
    (key ? `&api_key=${encodeURIComponent(key)}` : "");
  const j = await fetchJson(url);
  if (!j || !Array.isArray(j.results)) return [];
  return j.results.map((w: any) => {
    const abstract = reconstructAbstract(w.abstract_inverted_index);
    const landing = w.primary_location?.landing_page_url || w.doi || "";
    return {
      title: `Study: ${w.title || ""}${w.publication_year ? ` (${w.publication_year})` : ""}`,
      url: landing,
      snippet: abstract.slice(0, 700),
    };
  }).filter((h: Hit) => h.url && h.snippet);
}
async function semanticScholarSearch(query: string): Promise<Hit[]> {
  const key = Deno.env.get("SEMANTIC_SCHOLAR_API_KEY");
  const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=5&fields=title,abstract,url,year,citationCount,venue`;
  const j = await fetchJson(url, key ? { "x-api-key": key } : {});
  if (!j || !Array.isArray(j.data)) return [];
  return j.data.map((w: any) => ({
    title: `Study: ${w.title || ""}${w.year ? ` (${w.year})` : ""}${w.venue ? ` — ${w.venue}` : ""}`,
    url: w.url || "",
    snippet: (w.abstract || "").slice(0, 700),
  })).filter((h: Hit) => h.url && h.snippet);
}

// Fetch the ACTUAL cited page via Exa contents, so a real citation never
// grades Unverified just because search snippets missed the claim text.
async function exaContents(urls: string[]): Promise<Hit[]> {
  const key = Deno.env.get("EXA_API_KEY");
  if (!key || !urls.length) return [];
  try {
    const r = await fetchT("https://api.exa.ai/contents", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key },
      body: JSON.stringify({ ids: urls.slice(0, 3), text: { maxCharacters: 3000 }, highlights: true }),
    }, 15000);
    if (!r.ok) return [];
    const j = await r.json();
    return (j.results || []).map((h: { title?: string; url?: string; highlights?: string[]; text?: string }) => ({
      title: h.title || h.url || "", url: h.url || "",
      snippet: ((h.highlights || []).join(" ") || h.text || "").slice(0, 1500),
    })).filter((h: Hit) => h.url && h.snippet);
  } catch { return []; }
}
// Primary/official/data sources rank above advocacy/commentary.
function primaryScore(h: Hit): number {
  const u = h.url.toLowerCase(), t = h.title.toLowerCase();
  let score = Math.min(900, h.snippet.length) / 100;
  if (/sec\.gov|federalreserve\.gov|bls\.gov|cbo\.gov|census\.gov|gao\.gov|supremecourt\.gov|courtlistener|fred\.stlouisfed/.test(u)) score += 10;
  else if (/\.gov\b/.test(u)) score += 8;
  if (/doi\.org|pubmed|oecd|nber\.org|\.edu\b/.test(u)) score += 7;
  if (/oxfam|heritage\.org|aei\.org|cato\.org|thenation|jacobin|commondreams|epi\.org|cbpp|americanprospect|dailywire|thefederalist/.test(u)) score -= 3;
  if (/opinion|editorial/.test(u + t)) score -= 4;
  return score;
}
async function webSearch(query: string): Promise<Hit[]> {
  // Academic (OpenAlex + Semantic Scholar, real abstracts) ranked first,
  // then Exa (semantic) + Tavily (keyword). Deduped by URL and title.
  const [oa, s2, e, t] = await Promise.all([
    openAlexSearch(query).catch(() => []),
    semanticScholarSearch(query).catch(() => []),
    exaSearch(query).catch(() => []),
    tavilySearch(query).catch(() => []),
  ]);
  const seen = new Set<string>();
  const academicHits: Hit[] = [];
  const webHits: Hit[] = [];
  const add = (h: Hit, into: Hit[]) => {
    const titleKey = h.title.toLowerCase().replace(/^study: /, "").replace(/[^a-z0-9]+/g, " ").trim();
    if (h.url && !seen.has(h.url) && !seen.has(titleKey)) { seen.add(h.url); seen.add(titleKey); into.push(h); }
  };
  for (const h of [...oa, ...s2]) add(h, academicHits);
  for (const h of [...e, ...t]) add(h, webHits);
  // At least 2-3 academic when available; evidence list stays digestible.
  webHits.sort((a, b) => primaryScore(b) - primaryScore(a));
  const merged: Hit[] = [...academicHits.slice(0, 3), ...webHits, ...academicHits.slice(3)];
  const clean = merged.filter((h) => !/facebook\.com|instagram\.com|reddit\.com|x\.com\//i.test(h.url));
  if (clean.length) return clean.slice(0, 8);
  if (merged.length) return merged.slice(0, 8);
  const [w, c] = await Promise.all([wikiSearch(query).catch(() => []), crossrefSearch(query).catch(() => [])]);
  return [...w, ...c];
}

const AUDITOR =
  "You are the MIDDLE avatar: a neutral fact-checker, not a debater. Never take a side. " +
  "Results may include the debater's cited page itself (fetched in full) — that text is the strongest evidence; judge against it first. First check the debater's own cited source in the results — if it is there, judge against it before other results, so the same source gets the same verdict every time. Opinion pieces and editorials are never peer-reviewed; label them opinion. Work claim by claim. For each factual claim: (1) quote it briefly; (2) verdict Supported / Contradicted / Unverified " +
  "based ONLY on the web search results provided — Supported only if a result actually states the same number or fact, " +
  "Contradicted only if a result states a materially different number, otherwise Unverified; " +
  "(3) cite the result like [1] and quote the exact supporting words from it; " +
  "(4) grade the debater's cited source: A ONLY for neutral primary sources — peer-reviewed studies, official statistics/data agencies (CBO, BLS, Census), court records — that support the claim; " +
  "B reputable news citing primary data; C opinion/secondary summary AND any advocacy source: an elected official's press release or report, a campaign, or a partisan think tank grades C AT MOST, never A, however official it looks — it is one side arguing its case; " +
  "D partisan blog/social/unnamed; F invented, unnamed, or does not support the claim. " +
  "Before grading F for a missing source, check the debater's cited title/URL in the results (cited sources are searched by exact title and listed first): grade F only if that check also finds nothing matching or the found source contradicts the claim; if the cited source simply could not be retrieved, verdict Unverified and grade D saying so, not F. " +
  "Ignore search results that are ads, stock tips, social posts, or off-topic; name them as junk evidence if they are all you got. " +
  "Never fill gaps from your own knowledge. End with one line: \"Verdict: ...\" naming the strongest and weakest claim. " +
  "Audit ONLY claims actually stated in the statement — never split one sentence into extra claims about implications, costs, or principles. " +
  "Quote each claim VERBATIM from the statement — copy the debater's exact words; a claim that does not appear word-for-word in the statement must not be audited. Pure moral opinions (deserves, should, wrong, good/bad) are labelled \"Verdict: Opinion\" with no source grade — never Supported/Unverified. " +
  "STRICT OUTPUT FORMAT — no introduction, no preamble, no Context/Nuance/Summary section, no essay. Start directly with \"Claim:\". Audit at most 3 claims. " +
  "Format per claim, exactly: \"Claim: <short quote>\nVerdict: Supported/Contradicted/Unverified — <one plain sentence why, citing [n]>\nSource grade: X — <one short reason>\" Blank line between claims. Be terse and clear.";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (rateLimited(ip)) return json({ error: "Too many requests — wait a minute." }, 429);
  if (!(await requireUser(req))) return json({ error: "Sign in first — Debate Arena is private." }, 401);

  const key = Deno.env.get("GROQ_API_KEY");
  if (!key) return json({ error: "GROQ_API_KEY secret is not set in Supabase." }, 500);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Bad JSON" }, 400);
  }

  if (body.mode === "evidence") {
    const query = String(body.query || "").slice(0, 300);
    if (!query) return json({ error: "query required" }, 400);
    const hits = await webSearch(query);
    return json({ hits });
  }
  if (body.mode === "factcheck") {
    const statement = String(body.statement || "").slice(0, 4000);
    const topic = String(body.topic || "").slice(0, 300);
    if (!statement) return json({ error: "statement required" }, 400);
    // Targeted searches: ask the model for one short query per factual claim,
    // search each, dedupe. Falls back to a single statement search.
    let queries: string[] = [];
    try {
      const qr = await fetchT("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: MODELS[1], temperature: 0, max_tokens: 300, reasoning_effort: "low",
          messages: [
            { role: "system", content: "Extract the factual claims from the statement. Output ONLY a JSON array of up to 4 short web search queries, one per claim, each naming the statistic and its source if given. No other text." },
            { role: "user", content: statement },
          ],
        }),
      }, 20000);
      if (qr.ok) {
        const qj = await qr.json();
        const raw = qj.choices?.[0]?.message?.content || "[]";
        const parsed = JSON.parse(raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1));
        if (Array.isArray(parsed)) queries = parsed.filter((q: unknown) => typeof q === "string").slice(0, 4);
      }
    } catch { /* fall through to single search */ }
    if (!queries.length) {
      queries = [`${topic} ${statement.replace(/\[Source:[^\]]*\]/g, "")}`.replace(/\s+/g, " ").slice(0, 220)];
    }
    // Check the debater's OWN cited sources directly by exact title first,
    // so a real citation never grades F just because claim searches missed it.
    const citedTitles: string[] = [];
    statement.replace(/\[Source:\s*([^\]]+)\]/g, (_m: string, t: string) => { if (t.trim() && t.trim().toLowerCase() !== "no source") citedTitles.push(t.trim()); return _m; });
    const citedUrls: string[] = [];
    statement.replace(/\]\((https?:\/\/[^)\s]+)\)/g, (_m: string, u: string) => { if (!citedUrls.includes(u)) citedUrls.push(u); return _m; });
    const seen = new Set<string>();
    const hitsFound: Hit[] = [];
    // 1) The cited pages themselves (Exa contents) — strongest retrieval.
    const contentsHits = await exaContents(citedUrls).catch(() => []);
    for (const h of contentsHits) {
      const titleKey = h.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (h.url && !seen.has(h.url)) { seen.add(h.url); seen.add(titleKey); hitsFound.push(h); }
    }
    // 2) Exact-title searches for cited sources.
    const citedBatches = await Promise.all(citedTitles.slice(0, 3).map((t) => webSearch(`"${t}"`).catch(() => [])));
    for (const batch of citedBatches) {
      for (const h of batch) {
        const titleKey = h.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        if (h.url && !seen.has(h.url) && !seen.has(titleKey)) { seen.add(h.url); seen.add(titleKey); hitsFound.push(h); }
      }
    }
    const batches = await Promise.all(queries.map((q) => webSearch(q).catch(() => [])));
    for (const batch of batches) {
      for (const h of batch) {
        const titleKey = h.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        if (h.url && !seen.has(h.url) && !seen.has(titleKey)) { seen.add(h.url); seen.add(titleKey); hitsFound.push(h); }
      }
    }
    hitsFound.splice(8);
    const evidence = hitsFound.length
      ? hitsFound.map((h, i) => `[${i + 1}] ${h.title} (${h.url})\n${h.snippet}`).join("\n\n")
      : "(no web results found)";
    const links = hitsFound.length
      ? "\n\nSources checked:\n" + hitsFound.map((h, i) => `[${i + 1}] [${h.title.replace(/[\[\]]/g, "")}](${h.url.replace(/\(/g, "%28").replace(/\)/g, "%29")})`).join("\n")
      : "";
    const auditMessages = [
      { role: "system", content: AUDITOR },
      {
        role: "user",
        content: `Audit this statement from the ${String(body.speaker || "debater")} debater on the topic "${topic}".\n\nSTATEMENT:\n${statement}\n\nWEB SEARCH RESULTS:\n${evidence}`,
      },
    ];
    const resp = (await geminiStream(auditMessages, 0.2, 1600)) || await groqStream(key, auditMessages, 0.2, 1600);
    if (!links || !resp.body || !(resp.headers.get("content-type") || "").includes("text/event-stream")) return resp;
    const enc = new TextEncoder();
    const tail = enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: links } }] })}\n\n`);
    const stream = new ReadableStream({
      async start(controller) {
        const reader = resp.body!.getReader();
        while (true) { const { done, value } = await reader.read(); if (done) break; controller.enqueue(value); }
        controller.enqueue(tail);
        controller.close();
      },
    });
    return new Response(stream, { headers: resp.headers });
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
  const maxTokens = Math.min(2000, Math.max(50, Number(body.maxTokens ?? 350) || 350));
  return ensembleStream(key, messages, temperature, maxTokens);
});
