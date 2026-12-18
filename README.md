# Debate Arena v1

Three local AI avatars debate a topic in the browser. Left (conservative) and
Right (progressive) argue; the Middle avatar audits every claim's sources as
the conversation goes on. One model, three personas — no API keys, no tokens.

## How it works

- **Engine:** WebLLM (MLC) running Qwen2.5-Instruct entirely in the browser.
  The model downloads once from Hugging Face (public, no account) and is
  cached in the browser afterwards.
- **Three personas, one model:** Left / Right / Fact Check are system prompts
  given to the same model — not three separately trained models.
- **Fact-checker (v1):** after each debater speaks, the Middle avatar lists
  each factual claim, the source cited for it, and grades the source
  A (primary/official data) to F (no source, or source doesn't support the
  claim). It cannot browse the web yet — anything it can't check is marked
  "unverified" instead of guessed.
- **Controls:** pause/resume the debate, stop, new debate, read-aloud
  (browser speech, one voice per avatar), volume, rounds (4/6/8).
- **Ask in between:** type a question at the bottom any time. The next
  speaker addresses it first, then continues.
- **YouTube links:** paste a video link as the topic. The app fetches the
  title (oEmbed) and tries for the transcript (captions API via a CORS
  proxy). If no transcript is available it debates the title/topic instead.
- **Resume:** the transcript is saved to localStorage, so a refresh keeps it.

## Model sizes

| Model | Download | Notes |
|---|---|---|
| Qwen 0.5B | ~0.4 GB | Fastest, weakest debates |
| Qwen 1.5B (default) | ~1 GB | Balanced |
| Qwen 3B | ~2 GB | Better debates |
| Qwen 7B | ~4.5 GB | Best local debates, needs a strong GPU |

Needs WebGPU: Chrome or Edge on desktop, or recent Android Chrome.
Safari support is still rolling out.

## Run locally

```sh
cd debate-arena
python3 -m http.server 8000
# open http://localhost:8000
```

(A plain `file://` open works for the page itself, but the model download
and the YouTube fetches need http(s).)

## Deploy (GitHub Pages)

1. Create the repo (GitHub can't be created from here).
2. Push `index.html`, `styles.css`, `app.js`, `README.md` to `main`.
3. Settings → Pages → deploy from `main` (root).
4. Open the Pages URL, pick a model size, tap Download, enter a topic.

## v2 — local server on the drive (Ollama)

A website cannot read a plugged-in USB drive directly — the browser sandbox
forbids it. So v2 talks to a small local server, Ollama, which serves the
model from the drive. The site auto-detects it at
`http://localhost:11434` when the drive is plugged in and Ollama is running;
the address box in the "Local server (drive)" panel is the manual override
(use it when Ollama runs on another machine on your network — e.g. open the
site on your phone while Ollama runs on the Yoga).

### The model

**Qwen2.5-3B-Instruct** — `ollama pull qwen2.5:3b`, about **1.9 GB** on disk.
The working pick for the MacBook: small enough to actually finish
downloading on a slow connection (the 4.7 GB 7B kept timing out), and fast
enough on the 2015 CPU that a debate turn takes ~30 seconds instead of
1–2 minutes. It still debates well — same Qwen2.5 instruction tuning,
good at citing sources and staying in persona.
Upgrade later, on a faster connection: **Qwen2.5-7B-Instruct**
(`ollama pull qwen2.5:7b`, 4.7 GB) — the best free 7B for structured
debate. Alternate: `llama3.1:8b` (about 4.9 GB). If even 3B is too slow in
conversation, drop to `qwen2.5:1.5b` (about 1 GB).

### Setup — run the model from the Yoga (recommended)

The 2015 MacBook cannot run current Ollama (it needs macOS 14; the MacBook
tops out at 12), and its 2015 CPU would run a 7B at only a few tokens a
second. The Yoga (Windows 11) is the right host: current Ollama installs
fine and its newer CPU is several times faster.

On the Yoga, with JosephDrive plugged in (note its drive letter in File
Explorer — `D:` below is an example):

```bat
:: 1. Install Ollama from https://ollama.com/download/windows
:: 2. In a terminal, point Ollama's model folder at the drive (once):
setx OLLAMA_MODELS "D:\models"
setx OLLAMA_ORIGINS "*"
:: 3. Restart the terminal, then download the model onto the drive:
ollama pull qwen2.5:7b
:: 4. Start the server (leave this window open while debating):
ollama serve
```

Then open the site, pick "Local server (drive)" — it should find the model
on its own. If Ollama runs on another machine, type that machine's address
(e.g. `http://192.168.1.42:11434`) in the address box instead of localhost.

### Setup — MacBook (fallback, slow)

An older Ollama release can run on macOS 12, but the 2015 CPU will be slow
(a debate turn can take a minute or more) and old releases get no updates.
Only if you want the drive to stay on the MacBook:

```sh
# plug in JosephDrive first, then in Terminal:
echo 'export OLLAMA_MODELS=/Volumes/JosephDrive/models' >> ~/.zshrc
echo 'export OLLAMA_ORIGINS="*"' >> ~/.zshrc
source ~/.zshrc
# download the 3B in the background — retry loop, because a slow connection
# drops the download; Ollama resumes where it stopped, so let it grind:
nohup bash -c 'for i in $(seq 1 80); do /Applications/Ollama.app/Contents/Resources/ollama pull qwen2.5:3b && break; sleep 5; done' > /tmp/ollama-pull.log 2>&1 &
# check progress any time with: /Applications/Ollama.app/Contents/Resources/ollama list
# start the server (leave running while debating):
/Applications/Ollama.app/Contents/Resources/ollama serve
```

### How the site finds the model

On load it probes the saved server address (`/api/tags`). If Ollama
answers and has models, it switches to the local-server engine and picks
`qwen2.5:7b` when present. If nothing answers, it stays on the browser
model and shows the setup hint. The address and model choice are saved in
the browser.

## Tests

```sh
node test-v2.mjs   # must end with ALL PASS
```

The v2 harness adds Ollama checks (auto-detect, `/api/chat` streaming,
fallback when the server is down) to the v1 checks.

The harness loads `app.js` in a VM with stubbed browser globals and a mock
engine, then checks YouTube parsing, personas, model load, the full turn
order (system → left → fact-check → right → fact-check → finished), pause /
resume, question injection, and transcript fetching.

## v1 limits (honest)

- A 1.5B model debates weakly: it can lose the thread and invent sources.
  The Middle avatar is designed to catch "no source" cases, not to verify
  facts against the live web. Real coherence needs the 7B model.
- The fact-checker judges citations, it does not browse. Live retrieval is
  Phase 2.
- Voices are the browser's built-in speech. Piper (local neural TTS) is a
  planned upgrade.
- YouTube transcripts are best-effort (captions must exist; the proxy can
  fail). The title fallback always works.

## Next (Phase 1 / 2)

- Local-server engine (Ollama + Qwen2.5-7B) for genuinely coherent debates.
- Retrieval-backed fact-checking: each claim looked up live, sources scored
  on primary/secondary, bias, recency, and whether they support the claim.
- Piper voices, per-avatar voice picker, shareable debate links.

## v3 — cloud engine (Groq free tier via Supabase)

Default engine. A Supabase Edge Function (`supabase/functions/debate/index.ts`)
relays debate turns to Groq's free tier; the `GROQ_API_KEY` lives only in
Supabase Edge Function Secrets, never in this repo or the page. Models, best
first, falling through on free-cap 429s: `openai/gpt-oss-120b`,
`qwen/qwen3.8-27b`, `openai/gpt-oss-20b`. Per-IP rate limit 60/min and an
800-token cap per turn protect the free quota. Deploy: Supabase Dashboard →
Edge Functions → Deploy a new function → Via Editor → name `debate` → paste
the file → Deploy (Verify JWT off; the page sends the public publishable key).
Browser (WebLLM) and local-server (Ollama) engines remain as fallbacks.
Tests: `node test-v3.mjs`.

## v4 — private, manual next, saved chats, web fact-check (Dec 17, 2026)

- **Next arrow** next to Ask: Left speaks, fact-checker audits automatically,
  then the other side waits until the arrow is clicked (time to read).
- **Anti-empty turns:** personas must add a new number/study/example every
  turn; a vague or source-less turn is retried once with a nudge.
- **Private:** magic-link sign-in gate; the relay function rejects anonymous
  calls (verifies the signed-in user). Code repo is still public — making it
  private kills GitHub Pages on the free plan, so hosting would move.
- **Saved chats:** left sidebar, stored in Supabase `debate_chats`
  (migration `supabase/migrations/20261217_debate_chats.sql`, own-rows RLS).
  Click a saved debate to reopen it.
- **Web fact-check:** the relay searches the web for each statement's claims
  (Tavily if `TAVILY_API_KEY` secret is set — free 1,000/mo; else Wikipedia +
  Crossref) and the auditor marks claims Supported/Contradicted/Unverified
  citing the results.
Setup: run the migration in the SQL Editor, redeploy the `debate` function,
add the Pages URL under Auth > URL Configuration > Redirect URLs.
Tests: `node test-v4.mjs`.

## Relay unfrozen (Dec 17, 2026, Joseph: 'unfreeze completely, want good debates whenever i use it. searching good sources')
Evidence mode added: debaters ground in Tavily web search before speaking.

## Relay frozen (superseded same day)
The `debate` Edge Function is frozen: verify signed-in user, claim-targeted
web search, stream Groq reply, append source links. No further relay changes
without Joseph explicitly unfreezing it — all debate improvements (prompts,
UI, flow, saved chats) go in the page on GitHub Pages, which auto-updates.
Reason: every relay change costs Joseph a manual Supabase redeploy.

## Deep-work session (Dec 17, 2026, prepared locally — not pushed)
Root cause found: evidence fetch used undefined RELAY_URL/SB_KEY constants,
so relay evidence silently failed and debaters grounded on Wikipedia only.
Fixed that, relay token cap 800->2000 (client asks 1000+), evidence fetched
once per turn, exact points, no-evidence principle turns allowed, evidence
ranking (gov/edu/journal first, social last), 401 refresh-retry on cloud
chat + fact-check, save-chat race guard, sign-out server-side + Revoke
other sessions, Continue debate for reopened chats, auditor single-model
for consistency, parallel claim searches, junk-domain filter.
Tests: test-v5.mjs + test-deep.mjs ALL PASS. See DEEP-WORK-LOG.md.

## Blind judge panel (round 7, Dec 17, 2026)
After a cloud debate finishes (or via **Judge debate** on a saved/finished
debate), a panel of AI judges votes on the exchange. Sides are anonymized
as Debater A/B (shuffled per debate, party/side labels scrubbed client-side)
and fact-check verdicts are included as the evidence record. Panel size
7/15/30 (default 30): 30 diverse personas (professions, values lenses,
everyday-life voters) rotating over the existing Groq/Gemini models and
temperatures — **no new API keys**. Relay caps concurrency at ~6 calls,
drops failures, and the verdict card shows "N of 30 judges voted", the
tally, rubric averages (evidence/rebuttal/honesty/clarity), a breakdown by
judge type, and expandable individual votes. Quota: 30 judges = 30 extra
calls on the existing keys. See DEEP-WORK-LOG.md round 7.
