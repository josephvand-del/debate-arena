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

## Tests

```sh
node test-v1.mjs   # must end with ALL PASS
```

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
