# Debate Arena deep-work log — round 1 (Dec 17, 2026)
Prepared locally. NOT pushed/deployed. Joseph approves push + one relay redeploy.

## Preflight / blast radius
- Shared Supabase project xwekulsnfarjibawqqih (Bulk Finder + Penny Alerts + Debate Arena). No auth settings, Site URL, schema, or shared data touched. Relay changes additive only.
- Airman Leaders separate project, untouched.

## ROOT CAUSES FOUND
1. **Evidence relay never ran**: fetchEvidence used undefined `RELAY_URL`/`SB_KEY` — threw, caught silently, fell back to Wikipedia/Crossref only. Exa/Tavily evidence grounding was dead code. Fixed to CLOUD_URL/CLOUD_KEY. This explains invented/weak citations all day.
2. **Relay token cap 800** while client asks 1000–2600 → truncated/one-sentence turns. Raised to 2000.
3. **Evidence refetched every retry attempt** (up to 3× latency/quota). Now once per turn.
4. **No-evidence contradiction**: instruction said argue without source, enforcement then rejected the turn. Principle turns now allowed when no evidence.
5. **401 refresh missing** on cloud chat + fact-check (only evidence/audit partial). Added refresh+retry once.
6. **Crossref junk appended always** even with good relay hits. Now fallback only.
7. **Auditor ensemble** (Groq draft+Gemini) caused inconsistency + latency. Auditor now Gemini-only, Groq fallback; ensemble kept for debaters (Joseph wants slow-good).
8. **Save-chat race** could create duplicate rows. Guard added.
9. **Sign-out local-only** never revoked server session. Now scope=local + "Revoke other sessions" button (scope=others) for the pasted-token loose end.
10. **Reopened saved chat was a dead end** — no way to continue. Continue debate button added.
11. **richText double-linking** bare-URL pass corrupted markdown hrefs. Placeholder-protected.
12. **Persona contradictions**: "3-5 sentences" vs 3 paragraphs vs sentence-paragraphs; citation example format conflicted with verified-source format. Cleaned.
13. **Auditor source-list titles polluted used-title dedupe**, blocking legit sources. Auditor entries excluded.
14. **Points enforcement allowed 0 points** (`<=`). Now exact `===`.
15. **History crowding**: auditor "Sources checked" lists ate context. Stripped; window 6→8.
16. **TTS read URLs/markdown aloud**. Stripped.
17. **Browser-model card clutter** shown in cloud mode. Hidden unless browser engine.
18. **Stale UI text** ("cannot browse yet", "Groq free", one-model tagline). Updated.
19. **Points selector reset** every load. Persisted.
20. **Fact-check searches sequential** → parallel; title dedupe; social-domain junk filter.

## Added
- Evidence ranking: .gov/.edu/DOI/OECD/CBO/BLS first, social/opinion last, cap 6.
- Export debate (.txt download), Continue debate, Revoke other sessions.
- Thinking indicator on streaming bubbles; mobile control wrapping.
- test-deep.mjs: simulated failure-transcript harness (Kirk/Lancet/billionaires patterns).

## Checked and found CLEAN (next round: don't re-tread)
- XSS: richText escapes first, links http(s) only, titles via textContent in sidebar.
- Secrets: no Groq/Gemini/Exa/Tavily keys in page/repo; publishable key only.
- Relay auth: requireUser verifies signed-in user; rate limit 60/min/IP; message validation.
- RLS saved chats own-rows (migration reviewed earlier today).
- YouTube parse/oEmbed fallback; Ollama probe timeout; WebLLM load path.
- Next-arrow pacing, pause/stop, ask-in-between carry-over.

## Tests
- node --check app.js OK
- test-v5.mjs ALL PASS (one expectation updated: no-evidence turns no longer silently rejected)
- test-deep.mjs ALL PASS (10 checks)
- NOT verified live: relay ensemble/Gemini model names, Exa evidence after constant fix, revoke endpoint against Joseph's account. Needs his redeploy + one live debate.

## Remaining weaknesses (honest)
- Evidence relevance still keyword-based; semantic rerank would help.
- Auditor snippet-level verification, not full-page fetch.
- Consensus topics can still drift to agreement; policy-pivot is prompt-level, not enforced.
- Gemini free-tier model names may shift; fallback chain mitigates.
- No Google Fact Check / OpenAlex / FRED yet (keys/effort pending Joseph).
- Duplicate saved debates from earlier race remain in his list (delete via ×).

## Files changed (local only)
app.js, index.html, styles.css, README.md, test-v5.mjs, test-deep.mjs (new),
supabase/functions/debate/index.ts (ONE batched redeploy file).

# Round 2 (Dec 17, 2026) — after live abortion debate rated 6/10
## Fixes
1. Auditor truncation: relay + local budget 900/800 -> 1600 tokens; max 3 claims.
2. Auditor format drift: STRICT OUTPUT FORMAT in relay prompt (no preamble/Context/Nuance) + client cleanAudit() strips preamble/essay sections, keeps Sources checked.
3. Opening strawman: OPENING TURN instruction + validation rejects "They say/claim" in first 400 chars of an opening turn, forcing retry.
4. Evidence-side misalignment: side-aware evidence query (progressive/conservative supporting evidence) + STANCE CHECK rule (skip source proving opponent, never cite against yourself).
5. Rejected turn: root bug — partial text rendered into bubble BEFORE rejection decision, so display != transcript. Reordered. Retry path now refetches evidence once with variant side query before final attempt.
6. Citations: verified [Source: TITLE](URL) renders clickable anchor (paste strips href). REMOVED DuckDuckGo search-link fallback for unlinked citations (fake link, violated real-links rule) — now plain text.
7. Saved debates "none yet" on error: loadChatList now refreshes token on 401, shows load-error instead of false empty.
8. Continue reopened chat: maxRounds = current round + selected rounds (was dead if round >= maxRounds).
9. New debate chatId reset (was overwriting previous saved chat on next save); openChat clears stale source context; sign-out clears sidebar; rounds selector persisted; empty topic gives feedback.
## Tests
- node --check OK; test-v5 ALL PASS; test-deep ALL PASS (21 checks, +11 round-2 cases).
## Remaining weaknesses
- Stance alignment is query+prompt level, not a verified stance classifier.
- Auditor still snippet-level; format lock is prompt + client trim, not schema-enforced.
- Live behavior unverified until Joseph redeploys relay + runs a debate.

## Academic evidence — Dec 17, 2026
- OpenAlex + Semantic Scholar merged into relay webSearch: academic hits (real abstract excerpts, ~400 chars) ranked first (up to 3 up front), then Exa/Tavily, dedupe URL+title, 6s timeouts, failures return [].
- Live check from VM Dec 17: OpenAlex keyless shared-IP budget exhausted, Semantic Scholar keyless 429 — both handled gracefully; optional OPENALEX_API_KEY / SEMANTIC_SCHOLAR_API_KEY secrets supported for reliable quotas. Supabase egress IP may differ; unverified live until redeploy + debate.
- test-deep +6 checks ALL PASS.

# Round 3 (Dec 17, 2026) — Joseph: auto rounds + strict points; after Trump debate rated 7/10
## Fixes
1. AUTO ROUNDS: arrow pacing removed from loop; Left->audit->Right->audit runs automatically x selected rounds (verified exactly 5 in simulated auto-run), then finished message. Arrow button replaced with Pause + Stop in ask bar. Ask-question during run addressed next turn (pending-question race fixed). Continue extends by selected rounds; selector persisted.
2. STRICT POINTS: countPoints/trimToPoints; over/under/unnumbered triggers retry with specific reason; final fallback trims extra points, prepends Point 1: to unnumbered single-point turns.
3. Fake Act names banned in personas + final instruction; validation flags invented Acts (real Acts present in evidence allowed); fallback strips invented name to "our policy".
4. Auditor Status:/Evidence:/###/--- variants normalized by cleanAudit to Claim/Verdict/Source grade.
5. Stat embellishment: precise numbers (>=4 digits, decimals, comma numbers; years exempt) must appear in evidence snippets or retry with reason.
6. Cited source must be an evidence item WITH snippet text (>=40 chars; title-only hits filtered out before debater sees them).
7. Error recovery: each speak/audit wrapped; one failed turn cannot kill auto-run; error/rejected bubbles skip audit. Autosave after every turn + round.
## Tests
- node --check OK; test-v5 ALL PASS; test-deep ALL PASS (+16 round-3 checks incl. simulated 5-round auto-run exact counts).
## Relay
- No relay change this round — no redeploy needed for round 3 (previous academic/round-2 relay file still applies if not yet deployed).
## Remaining weaknesses
- Under-count points after retries still shows as-is (cannot invent missing point); stance prompt-level; auditor snippet-level; live auto-run unverified until Joseph runs it.

# Round 4 (Dec 17, 2026) — Kirk consensus topic rated 3/10
## Root cause: evidence starvation
Topic words were {charlie, deserved} ("kirk" is 4 letters, excluded by >4 filter) and gate required BOTH words in title+snippet. News hits ("Charlie Kirk assassination...") lack "deserved" -> all evidence rejected -> principle-only turns. Persona also literally instructed 'write "no source"', producing [Source: no source](no source) placeholders.
## Fixes
1. Evidence gate: words >=4 chars, stopwords (deserved/should/...) excluded, ONE distinctive word passes; FALLBACK passes top deduped hits if gate+snippet filters kill everything — never zero evidence when search returned hits. News terms added to side query.
2. Placeholder citations: persona instruction removed; cleanTurnText strips [Source: no source](no source), [Left]: prefixes, dangling truncated citations; validation retries on placeholder/truncation.
3. Consensus pivot: personas + final instruction — debate the RESPONSE (Left regulation/deplatforming/gun policy/campus rules vs Right enforcement/deterrence/protect speakers/anti-speech-codes), attack theirs; isAgreementOnly validation retries agreement-only turns.
4. Fake Acts: regex now Act/Initiative/Bill/Program/Plan incl. hyphenated names (De-Escalation); stripInventedActs fallback with grammar cleanup; leading Under/The stripped so real Acts in evidence pass.
5. Auditor invented claims: relay prompt verbatim-quote rule + client filterAuditClaims drops quoted claims not verbatim in statement; moral opinions labelled Verdict: Opinion, not graded (relay + client).
6. Error/rejected bubbles never audited: guard inside auditTurn itself (not just loop).
7. 5xx (incl. 546) auto-retry once with 1.5s backoff in cloud chat + fact-check.
## Tests
- node --check OK; test-v5 ALL PASS; test-deep ALL PASS (+16 round-4 Kirk cases incl. simulated evidence-starvation fetch, invented-claim drop, opinion label).
## Relay
- YES one redeploy: auditor verbatim/opinion prompt (batched with any undeployed round-2/academic relay).
## Remaining weaknesses
- Agreement detection heuristic; stance prompt-level; auditor snippet-level; live consensus-topic run unverified until Joseph redeploys + refreshes (?v=24).

# Round 5 (Dec 17, 2026) — Musk auto-rounds disconnect: Right never appeared
## Root cause
No timeouts anywhere: client cloud chat/fact-check/evidence fetches and relay upstream fetches (Gemini/Groq/Tavily/Exa/Wiki/claim-extraction) could hang forever; a hung Right turn left a dead page. Loading bubble was appended empty (who-label only, CSS ::after) WITHOUT scrolling, so it sat below the fold — "other side is not popping up as loading". Loop catches swallowed errors silently. Fake Acts: regex verified catching both Musk names — live run was almost certainly cached pre-round-3 JS (Pages max-age=600); index.html now cache-busts app.js/styles.css ?v=25.
## Fixes
1. LOADING: "Right is thinking… searching sources/writing/retrying" bubble from turn start (evidence included), fact-checker equivalent, auto-scroll on create/update, avatar pulse animation.
2. TIMEOUTS: client chat 90s, audit 60s, evidence 25s, wiki/crossref 8s (AbortController, mid-stream too) + one auto-retry on timeout/network/5xx, then visible error bubble and loop continues. Relay fetchT timeouts on all upstream calls (Gemini/Groq 45s headers, draft 30s, searches 10-12s, claim extraction 20s, auth 10s); Groq timeout falls to next model/502.
3. LOOP NEVER DIES SILENTLY: per-turn catches post system bubble + continue; whole-loop catch posts error + Continue resume hint.
4. Fake Acts strip UNCONDITIONAL on final output (cleanTurnText + strip before any bracket/points handling), grammar "policy is this, which…".
5. Auditor grading: A neutral primary only (peer-reviewed, CBO/BLS/Census, court); elected-official press release/report + partisan think tank = C max (relay prompt + client persona).
6. CBPP F: relay searches debater's cited titles exact-quoted FIRST and merges ahead of claim searches; prompt: F only if cited-title check also finds nothing/contradicts, else Unverified/D "could not retrieve".
7. Bonus: chatComplete cumulative-stream duplication in partials fixed (cloud passes cumulative, chatComplete appended).
## Tests
- node --check OK; test-v5 ALL PASS; test-deep ALL PASS (+17 round-5 checks: simulated hanging fetch timeout+retry x2, thinking bubble lifecycle, loop finishes with all turns failing, Musk Acts, cumulative partials).
## Relay
- YES one redeploy (timeouts + auditor rubric + cited-title check), batched with any undeployed earlier relay.
## Remaining weaknesses
- Pause during a hung turn: interrupt aborts fetch, error bubble posts, loop continues to next speaker (pause takes effect at next waitWhilePaused).
- Live disconnect reproduction unverified until redeploy + ?v=25 refresh + 5-round run.

# Round 6 (Dec 17, 2026) — Musk debate 7.5/10, 5 auto rounds fast
## Fixes
1. LATE-ROUND REPETITION: argumentsAlreadyMade() lists each point's opening line (both sides, last 16) fed to debater + NOVELTY RULE (new angle/evidence domain); turnOverlap() containment vs own prior turns, >50% retries with reason. Evidence query angle rotates by round (labor/environment/tax/markets/speech/oversight).
2. PRIMARY SOURCES: evidenceScore + relay primaryScore boost SEC/Fed/BLS/CBO/Census/GAO/court/FRED (+10), .gov (+8), DOI/PubMed/OECD/.edu (+7); advocacy domains -3, opinion -4/-5. Evidence query adds "official data statistics filing report".
3. RETRIEVAL UNVERIFIED: relay exaContents() fetches cited URLs' actual page text (Exa /contents, 15s timeout, top 3) ahead of exact-title + claim searches; auditor prompt treats fetched cited page as strongest evidence. Snippets longer: relay Tavily/Exa 900, academic 700; client top-3 hits 900 chars.
4. DEFINE TERMS: loadedTerm() (evil/corrupt/deserved/...) — opening turns must define it ("By "evil" I mean..."), validation retries if missing in first 700 chars.
5. STANCE: stanceViolations() — citing other side's known advocacy source (Oxfam/Nation/IPS vs Heritage/AEI/Cato...) retries unless framed "even their own source admits".
6. cleanAudit: "Verdict: Verdict:" / "Source grade: Source grade:" / "Claim: Claim:" double prefixes normalized.
## Exhaust extras
- Speed: prefetchEvidence(next speaker) runs during fact-check; cache keyed speaker+transcript length; internalPrefetch flag prevents self-await deadlock (caught in self-review).
- Quota: debate.stats counts turns/audits/evidence searches; quotaEstimate() (labelled estimate) in finished message + export header. Per 5-round/2-point debate ≈ 10 turns (Groq draft+Gemini each), 10 audits (Gemini+Groq extract), ~10-20 evidence searches (Exa+Tavily+OA+S2 each) + up to 30 Exa contents fetches.
- Export: markdown-structured .txt (topic/rounds/date/usage, ## speaker headings, deduped Sources cited list).
- Mobile: bubble line-height/overflow-wrap, small-screen padding/font. Cache-bust ?v=26.
## Tests
- node --check OK; test-v5 ALL PASS; test-deep ALL PASS (92 PASS lines, +18 round-6 checks: novelty overlap repeat-vs-fresh, primary>advocacy ranking, exa contents wiring, loaded-term definition, stance framed/unframed, double-prefix, prefetch deadlock guard, quota/export/mobile).
## Relay
- YES one redeploy (exaContents retrieval + primary ranking + longer snippets), batched with any undeployed earlier relay.
## Remaining weaknesses
- Overlap/stance/definition checks heuristic; advocacy stance list finite (unknown outlets pass).
- Exa contents needs EXA_API_KEY (already set) and counts against Exa quota; paywalled pages (Reuters/Guardian) may return partial text — retrieval improves, not guaranteed.
- Prefetch wastes one evidence search if debate stopped/paused mid-audit; novelty live behavior unverified until redeploy + ?v=26 run.

# Round 7 (Dec 17, 2026) — blind judge panel: 30 diverse AI judges vote
## Joseph's idea
~10 other AIs judge and vote -> updated to 30 diverse personas, results printed after the exchange, panel selector 7/15/30 default 30. NO new API keys: diversity = persona x existing Groq/Gemini model rotation x temperature.
## Relay (mode:'judge')
- 30 personas across axes, interleaved so 7/15 subsets stay diverse: profession (evidence auditor, professor, journalist, scientist, economist, historian, engineer, teacher, nurse, lawyer, statistician...), values lens (liberty-first, equality-first, tradition, innovation, ethicist, skeptical swing voter), everyday life (neutral citizen, farmer, veteran, small-business owner, student, retiree, union tradesperson, small-town mayor, urban renter).
- Models rotate gpt-oss-120b / qwen3.8-27b / gpt-oss-20b / gemini-3.8-flash / gemini-3.5-flash-lite / gemini-2.5-flash; temperatures 0.1-0.5. One cross-provider fallback per judge; modelUsed recorded.
- Concurrency cap ~6 workers (30 parallel free-tier calls would trip rate limits); 45s timeout per call; failures/unparseable dropped; tally from responders, panel fails only if <3 vote.
- Each judge scores A and B 1-10 evidence/rebuttal/honesty/clarity, winner A/B/TIE, one-sentence reason; strict JSON, defensive parse (fences/prose tolerated, scores clamped).
## Client
- Blind integrity: A/B mapping shuffled per debate; scrubBlindLabels removes Left/Right/progressive/conservative/Democrat/Republican from topic+transcript before sending; fact-check verdicts included as evidence record (sources list stripped); prior verdicts/system excluded; rejected turns counted against that side and noted to panel + verdict.
- Auto-judges after a finished cloud debate; "Judge debate" button for saved/finished debates; selector 7/15/30 persisted; UI quota note "30 judges = 30 extra AI calls (existing keys)".
- Verdict card printed after the exchange and saved into the chat transcript: "N of 30 judges voted" honesty, tally, winner, mapping revealed after votes, rubric averages, persona-category breakdown (Evidence & logic / Profession / Everyday life / Values lens), individual votes expandable (<details> per judge with scores+reason+model).
## DEI transcript fixes
- Rejected-turn imbalance: speakTurn now 4 attempts; last-chance retry on second fresh-evidence fetch (variant 2: peer-reviewed/meta-analysis query) before rejection/skip.
- Auditor Claim: <...> angle brackets normalized to quoted claims client-side (verbatim filter then applies) + relay prompt bans brackets.
- Duplicate point within turn: duplicatePointIssue() — same source for multiple points, two points same argument (>50% overlap), or evidence paragraph restating claim paragraph (>45% overlap, DEI opening) -> retry with reason.
## Tests
- node --check OK; test-v5 ALL PASS; test-deep ALL PASS (+25 round-7 checks: 30 personas, axes, no new keys, concurrency cap, blind prompt label-free, mapping, tally/category math, 24-of-30 partial panel end-to-end saved verdict, expandable render, DEI duplicate/bracket/retry cases).
## Relay
- YES one redeploy (judge mode + auditor bracket ban), batched with any undeployed earlier relay. Cache-bust ?v=27.
## Remaining weaknesses / quota honesty
- 30 judges x full transcript is the biggest quota item in the app (~30 calls, each several thousand input tokens); free-tier daily limits may drop judges on heavy days — dropped count is shown, smaller panel (7/15) is the fallback. Live 30-judge run unverified until redeploy + run.
- Blind is label-blind, not content-blind: arguments themselves reveal ideology; scrubbing labels/personas is the enforceable guarantee.
- Duplicate/stance/overlap checks remain heuristic.

# Judge visibility fix (Dec 17, 2026)
- Joseph live: debate finished, no winner declared, no judge UI in paste (likely cached pre-round-7 page / silent judge failure).
- Status bubble now "Blind judge panel voting (30 judges)…" with elapsed-seconds progress, replaced by verdict card with big Winner line (tally in heading).
- Judge failure: plain error "No winner declared yet" + Retry judging button, never silent.
- Judge button + panel selector verified wired in controls; cache-bust app.js?v=28.
- Auto-judge after finished cloud debate (incl. Continue finish, same loop) verified in code + tests.
- Tests: test-v5 + test-deep ALL PASS (+5 visibility checks). Page-side only; relay redeploy still needed if round-7 judge mode not yet deployed.
