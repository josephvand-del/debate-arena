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


// ---- blind judge panel (round 7): NO new keys — model/persona diversity
// over the existing GROQ_API_KEY + GEMINI_API_KEY. Sides arrive anonymized
// as Debater A / Debater B; judges never see party/side labels. ----
async function groqComplete(key: string, model: string, messages: unknown[], temperature: number, maxTokens: number): Promise<string> {
  const r = await fetchT("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, reasoning_effort: "low" }),
  }, 45000);
  if (!r.ok) throw new Error(`Groq ${model} answered ${r.status}`);
  const j = await r.json();
  return j.choices?.[0]?.message?.content || "";
}
async function geminiComplete(model: string, messages: unknown[], temperature: number, maxTokens: number): Promise<string> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("GEMINI_API_KEY not set");
  const r = await fetchT("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens }),
  }, 45000);
  if (!r.ok) throw new Error(`Gemini ${model} answered ${r.status}`);
  const j = await r.json();
  return j.choices?.[0]?.message?.content || "";
}
type JudgeDef = { persona: string; category: string; lens: string; provider: "groq" | "gemini"; model: string; temperature: number };
const JUDGES: JudgeDef[] = [
  { persona: "Evidence auditor", category: "Evidence & logic", lens: "You weight source quality and whether claims were actually supported above all else.", provider: "gemini", model: GEMINI_MODELS[0], temperature: 0.1 },
  { persona: "Logic and rhetoric judge", category: "Evidence & logic", lens: "You weight valid reasoning, rebuttal of the opponent's actual claims, and absence of strawmen.", provider: "groq", model: MODELS[0], temperature: 0.2 },
  { persona: "Policy practicality judge", category: "Evidence & logic", lens: "You weight whether each side's proposed policy would work in the real world, at what cost, with what side effects.", provider: "groq", model: MODELS[1], temperature: 0.3 },
  { persona: "Neutral citizen", category: "Everyday life", lens: "You are an undecided voter with no party loyalty. You weight clarity and which side actually persuaded you.", provider: "gemini", model: GEMINI_MODELS[1], temperature: 0.4 },
  { persona: "Academic professor", category: "Profession", lens: "You weight study quality, sample/method limits, and whether conclusions follow from the cited research.", provider: "groq", model: MODELS[0], temperature: 0.1 },
  { persona: "Journalist", category: "Profession", lens: "You weight factual accuracy, specificity, and accountability — who dodged, who answered.", provider: "gemini", model: GEMINI_MODELS[2], temperature: 0.3 },
  { persona: "Devil's advocate", category: "Evidence & logic", lens: "You deliberately hunt for the weakest link in the side that looks stronger, and reward the side that survives scrutiny.", provider: "groq", model: MODELS[2], temperature: 0.5 },
  { persona: "Economist", category: "Profession", lens: "You weight incentives, costs, trade-offs, and whether numbers were used honestly.", provider: "gemini", model: GEMINI_MODELS[0], temperature: 0.2 },
  { persona: "Historian", category: "Profession", lens: "You weight context, precedent, and whether either side misused history or ignored how similar policies played out.", provider: "groq", model: MODELS[1], temperature: 0.3 },
  { persona: "Teacher and speech coach", category: "Profession", lens: "You weight structure, clarity, memorable framing, and whether a normal listener could follow each point.", provider: "gemini", model: GEMINI_MODELS[1], temperature: 0.4 },
  { persona: "Research scientist", category: "Profession", lens: "Evidence-first: you reward controlled studies and replicated findings, and punish cherry-picked anecdotes.", provider: "groq", model: MODELS[0], temperature: 0.1 },
  { persona: "Engineer", category: "Profession", lens: "Practicality-first: you ask whether the proposal can actually be built, run, and maintained, and what breaks first.", provider: "gemini", model: GEMINI_MODELS[0], temperature: 0.2 },
  { persona: "Nurse", category: "Profession", lens: "You judge from frontline care work: who understands real people, real constraints, and unintended harm.", provider: "groq", model: MODELS[2], temperature: 0.3 },
  { persona: "Farmer and rancher", category: "Everyday life", lens: "Rural and practical: you distrust distant bureaucracy, value self-reliance, and ask who pays and who decides.", provider: "gemini", model: GEMINI_MODELS[1], temperature: 0.4 },
  { persona: "Military veteran", category: "Everyday life", lens: "Liberty and duty: you weight constitutional limits, national strength, and whether leaders keep their word.", provider: "groq", model: MODELS[1], temperature: 0.3 },
  { persona: "Small-business owner", category: "Everyday life", lens: "You weight regulation burden, taxes, hiring reality, and whether either side has ever met a payroll.", provider: "gemini", model: GEMINI_MODELS[2], temperature: 0.3 },
  { persona: "College student", category: "Everyday life", lens: "Young, innovation- and equality-minded: you weight future opportunity, debt, climate, and who gets a fair shot.", provider: "groq", model: MODELS[2], temperature: 0.5 },
  { persona: "Retiree on a fixed income", category: "Everyday life", lens: "Tradition and stability: you weight prices, safety, healthcare security, and promises kept to people who planned ahead.", provider: "gemini", model: GEMINI_MODELS[1], temperature: 0.4 },
  { persona: "Lawyer", category: "Profession", lens: "Liberty-first: you weight constitutional authority, due process, precedent, and whether the policy survives a court challenge.", provider: "groq", model: MODELS[0], temperature: 0.2 },
  { persona: "Liberty-first voter", category: "Values lens", lens: "Your first question is always: does this expand or shrink individual freedom and government power over daily life?", provider: "gemini", model: GEMINI_MODELS[0], temperature: 0.3 },
  { persona: "Equality-first voter", category: "Values lens", lens: "Your first question is always: who is left behind, and does this close or widen the gap between rich and poor?", provider: "groq", model: MODELS[1], temperature: 0.3 },
  { persona: "Tradition-minded parent", category: "Values lens", lens: "You weight family, community institutions, moral norms, and what kind of country your kids inherit.", provider: "gemini", model: GEMINI_MODELS[1], temperature: 0.4 },
  { persona: "Tech founder", category: "Values lens", lens: "Innovation-first: you reward building, competition, and permissionless progress; you punish rent-seeking and stagnation.", provider: "groq", model: MODELS[2], temperature: 0.5 },
  { persona: "Union tradesperson", category: "Everyday life", lens: "You weight wages, bargaining power, workplace safety, and whether bosses or workers capture the gains.", provider: "gemini", model: GEMINI_MODELS[2], temperature: 0.3 },
  { persona: "Small-town mayor", category: "Everyday life", lens: "You run a real budget with real neighbors: you weight local control, unfunded mandates, and what works outside big cities.", provider: "groq", model: MODELS[1], temperature: 0.4 },
  { persona: "Urban renter", category: "Everyday life", lens: "Young city professional: you weight rent, transit, childcare costs, and whether policy helps people without assets.", provider: "gemini", model: GEMINI_MODELS[0], temperature: 0.4 },
  { persona: "Statistician", category: "Evidence & logic", lens: "You check base rates, denominators, cherry-picked windows, and whether percentages mean what the debater claims.", provider: "groq", model: MODELS[0], temperature: 0.1 },
  { persona: "Ethicist", category: "Values lens", lens: "You weight moral consistency: does each side apply its principles even when inconvenient, and who bears the moral cost?", provider: "gemini", model: GEMINI_MODELS[0], temperature: 0.2 },
  { persona: "Competitive debate coach", category: "Evidence & logic", lens: "You score clash, dropped arguments, evidence comparison, and who controlled the framing of the round.", provider: "groq", model: MODELS[0], temperature: 0.2 },
  { persona: "Skeptical swing voter", category: "Values lens", lens: "You trust neither side's slogans. You reward whoever conceded a real trade-off and punish whoever promised a free lunch.", provider: "gemini", model: GEMINI_MODELS[1], temperature: 0.5 },
];
function clampScore(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(10, Math.max(1, Math.round(n * 10) / 10));
}
// Defensive parse: fenced JSON, prose around JSON, missing fields.
function parseJudgeVote(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  const start = raw.indexOf("{"), end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let j: any;
  try { j = JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
  const winner = String(j.winner || "").trim().toUpperCase();
  if (!["A", "B", "TIE"].includes(winner)) return null;
  const side = (x: any) => ({
    evidence: clampScore(x?.evidence), rebuttal: clampScore(x?.rebuttal),
    honesty: clampScore(x?.honesty), clarity: clampScore(x?.clarity),
  });
  const scores = { A: side(j.scores?.A), B: side(j.scores?.B) };
  if (!scores.A.evidence || !scores.B.evidence) return null;
  return { winner, scores, reason: String(j.reason || "").replace(/\s+/g, " ").slice(0, 300) };
}
async function runJudge(key: string, def: JudgeDef, topic: string, transcript: string): Promise<Record<string, unknown>> {
  const messages = [
    { role: "system", content:
      `You are a BLIND debate judge: ${def.persona}. ${def.lens} ` +
      "The debaters are anonymized as Debater A and Debater B. You do not know their parties or identities and must not guess them; judge only what is in the transcript. " +
      "The fact-checker's verdicts in the transcript are the evidence record: penalize contradicted/unverified claims under honesty, reward supported claims under evidence. " +
      "Score EACH debater 1-10 on: evidence (source quality + support), rebuttal (answering the opponent's actual points), honesty (accuracy per fact-check record, no strawmen), clarity (a normal listener can follow). " +
      "Pick a winner (A, B, or TIE only if genuinely even). " +
      'Output ONLY JSON, no other text: {"winner":"A","scores":{"A":{"evidence":7,"rebuttal":6,"honesty":8,"clarity":7},"B":{"evidence":5,"rebuttal":6,"honesty":5,"clarity":6}},"reason":"one sentence"}' },
    { role: "user", content: `Topic: ${topic}\n\nTRANSCRIPT (anonymized):\n${transcript}` },
  ];
  let raw = "", modelUsed = def.model;
  try {
    raw = def.provider === "gemini"
      ? await geminiComplete(def.model, messages, def.temperature, 500)
      : await groqComplete(key, def.model, messages, def.temperature, 500);
  } catch {
    // One fallback to the other provider so a single model outage
    // does not shrink the panel; modelUsed records what actually voted.
    if (def.provider === "gemini") { modelUsed = MODELS[0]; raw = await groqComplete(key, MODELS[0], messages, def.temperature, 500); }
    else if (Deno.env.get("GEMINI_API_KEY")) { modelUsed = GEMINI_MODELS[0]; raw = await geminiComplete(GEMINI_MODELS[0], messages, def.temperature, 500); }
    else throw new Error("judge provider unavailable");
  }
  const vote = parseJudgeVote(raw);
  if (!vote) throw new Error("unparseable judge vote");
  return { persona: def.persona, category: def.category, model: modelUsed, ...vote };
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
  "Never wrap the claim in angle brackets < >. Format per claim, exactly: \"Claim: \"short quote\"\nVerdict: Supported/Contradicted/Unverified — <one plain sentence why, citing [n]>\nSource grade: X — <one short reason>\" Blank line between claims. Be terse and clear.";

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



  if (body.mode === "gambit-rank") {
    // Gambit Mirror AI ranking (additive): deterministic closeness sort
    // happens client-side; AI only re-ranks the top candidates.
    const fen = String(body.fen || "").slice(0, 120);
    const cands = Array.isArray(body.candidates) ? body.candidates.slice(0, 15) : [];
    if (!fen || !cands.length) return json({ error: "fen and candidates required" }, 400);
    const list = cands.map((c: Record<string, unknown>, i: number) =>
      `${i + 1}. ${String(c.name || "?").slice(0, 80)} (${String(c.side || "?")} gambit, soundness ${Number(c.sound) || "?"}/5, ` +
      `${c.exact ? "EXACT position match" : String(c.diff ?? "?") + " piece differences from line position"}, ` +
      `line from there: ${String(c.rest || "").slice(0, 160)})`).join("\n");
    const messages = [
      { role: "system", content: "You are a chess opening coach. Given a position (FEN) and candidate gambits pre-sorted by position closeness, rank them best-first FOR THE SIDE TO MOVE to actually play from here. Weigh: exact match vs distance, soundness, trap potential vs club/family players, how forcing the line is. Be honest about unsound gambits. Output ONLY a JSON array, no other text: [{\"name\":\"<exact candidate name>\",\"reason\":\"<one plain sentence>\"}] including every candidate exactly once." },
      { role: "user", content: `Position FEN: ${fen}\n\nCandidates (closeness order):\n${list}` },
    ];
    let raw = "";
    try { raw = await geminiComplete(GEMINI_MODELS[0], messages, 0.2, 900); }
    catch { raw = await groqComplete(key, MODELS[0], messages, 0.2, 900); }
    const parsed = JSON.parse(raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1));
    if (!Array.isArray(parsed) || !parsed.length) return json({ error: "AI ranking unparseable" }, 502);
    return json({ ranking: parsed.slice(0, 15) });
  }
  if (body.mode === "judge") {
    const topic = String(body.topic || "").slice(0, 300);
    const transcript = String(body.transcript || "").slice(0, 30000);
    if (!transcript || transcript.length < 200) return json({ error: "transcript required (anonymized Debater A / Debater B)" }, 400);
    const panelSize = [7, 15, 30].includes(Number(body.panelSize)) ? Number(body.panelSize) : 30;
    const panel = JUDGES.slice(0, panelSize);
    // Concurrency cap ~6: 30 parallel free-tier calls would trip rate
    // limits and drop most of the panel. Workers pull from a queue;
    // failures/timeouts/unparseable votes are dropped, tally is from
    // responders only (client shows "N of M judges voted").
    const judges: Record<string, unknown>[] = [];
    let next = 0;
    const worker = async () => {
      while (next < panel.length) {
        const def = panel[next++];
        try { judges.push(await runJudge(key, def, topic, transcript)); } catch { /* dropped */ }
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, panel.length) }, worker));
    if (judges.length < 3) return json({ error: `Judge panel failed: only ${judges.length} of ${panelSize} judges returned a vote (need at least 3). Free-tier limits may be hit — try a smaller panel or again later.`, judges }, 502);
    return json({ judges, panelSize, dropped: panelSize - judges.length });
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
