'use strict';
/* =====================================================================
   Debate Arena v1 — three local AI avatars debate a topic in the browser.
   - One model, three personas. The Left (conservative), Right
     (progressive) and Middle (source auditor) are roles given to the
     same model via system prompts — not three separately trained models.
   - Engine: WebLLM (MLC) + Qwen2.5-Instruct, fully local after a
     one-time model download from Hugging Face. No API key, no tokens.
   - v1 limits, stated plainly in the UI: the fact-checker judges the
     sources the debaters cite. It cannot browse the web yet, so anything
     it cannot check is marked "unverified" instead of guessed.
   - Test hook: set window.__mockEngine = { chat(messages, onToken),
     interrupt() } before init and the app uses it instead of WebLLM.
     Pure helpers are exposed on window.DebateArena for the node harness.
   ===================================================================== */
var APP_VERSION = 1;
var WEBLLM_URL = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.79/lib/index.min.js';
var MODEL_OPTIONS = [
  { id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', label: 'Qwen 0.5B — fastest, weakest (~0.4 GB)' },
  { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', label: 'Qwen 1.5B — balanced (~1 GB)' },
  { id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', label: 'Qwen 3B — better debates (~2 GB)' },
  { id: 'Qwen2.5-7B-Instruct-q4f16_1-MLC', label: 'Qwen 7B — best local debates (~4.5 GB, needs a strong GPU)' }
];
var DEFAULT_MODEL_ID = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC';
var LS_STATE = 'debate-arena-v1';

/* ---------------- personas: one model, three roles ---------------- */
var PERSONAS = {
  left: {
    label: 'Left',
    system: 'You are the LEFT debater in a political debate: a progressive (Democrat-leaning) voice. ' +
      'Argue from progressive principles: active government where markets fail, a strong social safety net, civil rights, climate action, workers\' bargaining power. ' +
      'Be direct and specific. Every factual claim you make MUST cite a real source inline, exactly as [Source: TITLE](URL) copied from the VERIFIED SOURCES list given to you. ' +
      'Never invent a source, a study, or a number. If you have no verified source for a claim, argue the principle WITHOUT any citation — never write a placeholder citation. ' +
       +
      'Every turn MUST add something new: a specific number, a named study or dataset, or a concrete example not used yet in this debate. ' +
      'Never restate your previous point in new words, never agree vaguely, never say "both sides" or "it is complex" without a hard fact attached. ' +
      'This is a real debate: you are trying to WIN for your side. Never adopt the other side\'s policy, never agree with their conclusion, and never concede your position. Even if both sides agree on a moral point, pivot to POLICY: your side\'s solution versus theirs, and attack their solution. Agreement is not a turn. On moral-consensus topics (everyone agrees murder/violence is wrong), the debate is the RESPONSE: Left argues regulation, deplatforming, gun policy, campus speech rules and root-cause programs; Right argues enforcement, deterrence, protecting speakers, and against speech codes — attack the other side\'s response as harmful, never mirror it. ' +
      'Open by quoting the other debater\'s actual words from their last turn and rebutting those — never invent a claim they did not make; if they have not spoken yet, state your own opening case instead. Then make your case, then close with \'So our policy is to...\' and describe the policy in plain words. NEVER invent a bill or Act name (no \'Progressive Economic Justice Act\' style names); name a law only if it appears in your VERIFIED SOURCES. ' +
      'Format: almost every sentence is its own paragraph — one complete thought, blank line, next thought. Never a wall of text. ' +
      'SIMPLE AND CLEAR: plain words a smart 15-year-old follows. Structure each point in three short paragraphs: (1) They said X — but that misses Y. (2) The evidence: one fact from the verified sources. (3) So my side\'s policy is Z, which fixes it. Never argue the other side\'s conclusion, even with their evidence — always land on YOUR policy. No jargon without explaining it in the same sentence. ' +
      'Cite only sources you are confident really exist (major agencies, well-known datasets, famous studies); if unsure of an exact number, give the direction and cite the dataset instead of inventing precision. ' +
      'If the fact-checker flagged your last source, do not repeat it and do not surrender the point — replace it with a stronger, real source and keep arguing your side.',
    pitch: 0.8, rate: 1.0
  },
  right: {
    label: 'Right',
    system: 'You are the RIGHT debater in a political debate: a conservative (Republican-leaning) voice. ' +
      'Argue from conservative principles: limited government, free markets, individual liberty, strong national defense, traditional institutions. ' +
      'Be direct and specific. Every factual claim you make MUST cite a real source inline, exactly as [Source: TITLE](URL) copied from the VERIFIED SOURCES list given to you. ' +
      'Never invent a source, a study, or a number. If you have no verified source for a claim, argue the principle WITHOUT any citation — never write a placeholder citation. ' +
       +
      'Every turn MUST add something new: a specific number, a named study or dataset, or a concrete example not used yet in this debate. ' +
      'Never restate your previous point in new words, never agree vaguely, never say "both sides" or "it is complex" without a hard fact attached. ' +
      'This is a real debate: you are trying to WIN for your side. Never adopt the other side\'s policy, never agree with their conclusion, and never concede your position. Even if both sides agree on a moral point, pivot to POLICY: your side\'s solution versus theirs, and attack their solution. Agreement is not a turn. On moral-consensus topics (everyone agrees murder/violence is wrong), the debate is the RESPONSE: Left argues regulation, deplatforming, gun policy, campus speech rules and root-cause programs; Right argues enforcement, deterrence, protecting speakers, and against speech codes — attack the other side\'s response as harmful, never mirror it. ' +
      'Open by quoting the other debater\'s actual words from their last turn and rebutting those — never invent a claim they did not make; if they have not spoken yet, state your own opening case instead. Then make your case, then close with \'So our policy is to...\' and describe the policy in plain words. NEVER invent a bill or Act name (no \'Progressive Economic Justice Act\' style names); name a law only if it appears in your VERIFIED SOURCES. ' +
      'Format: almost every sentence is its own paragraph — one complete thought, blank line, next thought. Never a wall of text. ' +
      'SIMPLE AND CLEAR: plain words a smart 15-year-old follows. Structure each point in three short paragraphs: (1) They said X — but that misses Y. (2) The evidence: one fact from the verified sources. (3) So my side\'s policy is Z, which fixes it. Never argue the other side\'s conclusion, even with their evidence — always land on YOUR policy. No jargon without explaining it in the same sentence. ' +
      'Cite only sources you are confident really exist (major agencies, well-known datasets, famous studies); if unsure of an exact number, give the direction and cite the dataset instead of inventing precision. ' +
      'If the fact-checker flagged your last source, do not repeat it and do not surrender the point — replace it with a stronger, real source and keep arguing your side.',
    pitch: 1.25, rate: 1.0
  },
  middle: {
    label: 'Fact Check',
    system: 'You are the MIDDLE avatar: a neutral source auditor, not a debater. You never take a side and never argue the topic. ' +
      'Given the previous debater\'s statement, list each factual claim on its own line, the source cited for it (if any), and grade the source: ' +
      'A = neutral primary source only: peer-reviewed study, official statistics/data agency (CBO, BLS, Census), court record; ' +
      'B = reputable news outlet citing primary data; ' +
      'C = opinion piece, secondary summary, OR advocacy source — an elected official\'s press release/report and partisan think-tank material grade C at most, never A, even when official-looking; ' +
      'D = partisan blog, social post, or unnamed "studies show"; ' +
      'F = no source cited, or the cited source does not support the claim. ' +
      'End with one line: "Verdict: ..." naming the strongest and weakest claim. ' +
      'You are given web search results gathered for this statement. Check each claim AGAINST those results: ' +
      'mark it Supported, Contradicted, or Unverified (search found nothing decisive), and cite the result number like [1] with its source name. ' +
      'Never claim a search result says something it does not. If no search results were provided, grade citations only and mark claims unverified. Be terse.',
    pitch: 1.0, rate: 0.95
  },
  judge: {
    label: 'Judge Panel',
    system: '',
    pitch: 1.0, rate: 1.0
  }
};

/* ---------------- state ---------------- */
var engine = null;          // WebLLM engine (or the injected mock in tests)
var engineKind = 'webllm';
var modelReady = false;
var modelLoading = false;
var currentModelId = DEFAULT_MODEL_ID;
var debate = {
  topic: '',
  sourceContext: '',        // YouTube transcript excerpt, when one was found
  sourceLabel: '',
  running: false,
  paused: false,
  round: 0,
  maxRounds: 5,
  pointsPerTurn: 1,
  transcript: [],           // { speaker: 'left'|'right'|'middle'|'user'|'system', text }
  pendingQuestion: null,
  stopping: false,
  waitingNext: false,   // true after an audit: other side waits for the arrow
  nextResolve: null,
  chatId: null,         // Supabase debate_chats row id, when signed in
  judgePanelSize: 30,   // blind judges per verdict (7/15/30)
  judging: false,
  runId: 0                 // incremented per debate; stale turns bail out
};
var voiceOn = false;
var volume = 0.9;
var speakTimer = null;

/* ---------------- tiny utils ---------------- */
function $(sel) { return document.querySelector(sel); }
function richText(s) {
  var out = esc(s);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  var links = [];
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)/g, function (m, t, u) {
    links.push('<a href="' + u + '" target="_blank" rel="noopener">' + t + '</a>');
    return '\u0001' + (links.length - 1) + '\u0002';
  });
  out = out.replace(/(^|[^"'>])(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  out = out.replace(/\u0001(\d+)\u0002/g, function (m, i) { return links[Number(i)]; });
  return out;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
/* Timeouts: nothing may hang forever. Tests may shrink these. */
function debateTimeout(name, fallback) {
  var t = (typeof window !== 'undefined' && window.__debateTimeouts) || {};
  return t[name] || fallback;
}
async function fetchWithTimeout(url, options, ms, label) {
  options = options || {};
  if (typeof AbortController === 'undefined') return fetch(url, options);
  var ctrl = new AbortController();
  var timedOut = false;
  var timer = setTimeout(function () { timedOut = true; try { ctrl.abort(); } catch (e) {} }, ms);
  // honour an external interrupt signal too
  if (options.signal) {
    if (options.signal.aborted) ctrl.abort();
    else if (options.signal.addEventListener) options.signal.addEventListener('abort', function () { try { ctrl.abort(); } catch (e) {} });
  }
  try {
    var r = await fetch(url, Object.assign({}, options, { signal: ctrl.signal }));
    r.__clearTimeout = function () { clearTimeout(timer); };
    r.__timedOut = function () { return timedOut; };
    r.__timeoutMs = ms; r.__timeoutLabel = label || 'Request';
    return r;
  } catch (e) {
    clearTimeout(timer);
    if (timedOut) { var err = new Error((label || 'Request') + ' timed out after ' + Math.round(ms / 1000) + 's — connection dropped or server hung.'); err.isTimeout = true; throw err; }
    throw e;
  }
}
function thinkingLabel(speaker, phase) {
  var who = speaker === 'middle' ? 'Fact-checker' : (PERSONAS[speaker] ? PERSONAS[speaker].label : speaker);
  return who + ' is thinking… ' + (phase || 'searching sources');
}
function setBubbleThinking(div, speaker, phase) {
  if (!div) return;
  div.innerHTML = '<span class="who">' + esc(PERSONAS[speaker] ? PERSONAS[speaker].label : speaker) + '</span>' +
    '<span class="thinking">' + esc(thinkingLabel(speaker, phase)) + '</span>';
  var box = $('#transcript');
  if (box) box.scrollTop = box.scrollHeight;
}
/* Auditor format lock: strip preamble/essay sections, keep Claim blocks. */
function cleanAudit(text, statement) {
  var t = String(text || '');
  var sources = '';
  var si = t.indexOf('\nSources checked:');
  if (si !== -1) { sources = t.slice(si); t = t.slice(0, si); }
  var ci = t.search(/Claim:/);
  if (ci > 0) t = t.slice(ci);
  t = t.split(/\n\s*(Context and Nuance|Context|Nuance|Summary|Overall)[:\n]/i)[0];
  t = t.replace(/^Claim:\s*<([^>\n]+)>/gm, 'Claim: "$1"'); // DEI transcript: <claim> brackets
  t = t.replace(/^\s*-{3,}\s*$/gm, '')
       .replace(/^#{1,6}\s*/gm, '')
       .replace(/^Claim\s+\d+\s*:\s*/gm, 'Claim: ')
       .replace(/^Status:\s*/gm, 'Verdict: ')
       .replace(/^Evidence:\**\s*/gm, '')
       .replace(/^\*\s+/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1')
       .replace(/^(Verdict:\s*)+/gm, 'Verdict: ')
       .replace(/^(Source grade:\s*)+/gm, 'Source grade: ')
       .replace(/^(Claim:\s*)+/gm, 'Claim: ')
       .replace(/^Verdict:\s*Verdict\b/gm, 'Verdict:');
  return filterAuditClaims((t.trim() + sources).trim(), statement);
}

/* Round 3 enforcement helpers. */
function countPoints(text) {
  return (String(text||'').match(/(?:^|\n)\s*(?:\*\*)?Point\s+\d+\s*[:.]/g) || []).length;
}
function trimToPoints(text, n) {
  var t = String(text||'');
  var re = /(?:^|\n)\s*(?:\*\*)?Point\s+(\d+)\s*[:.]/g, m, cut = -1;
  while ((m = re.exec(t))) { if (parseInt(m[1],10) > n) { cut = m.index; break; } }
  return (cut === -1 ? t : t.slice(0, cut)).trim();
}
function inventedActNames(text, evidence) {
  var ev = String(evidence||'').toLowerCase(), out = [];
  String(text||'').replace(/\b([A-Z][A-Za-z&'-]+(?:\s+(?:[A-Z][A-Za-z&'-]+|and|of|for|the)){1,8}\s+(?:Act|Initiative|Bill|Program|Plan))\b/g, function(m, name){
    name = name.replace(/^(Under|The|This|That)\s+(the\s+)?/i, '');
    if (ev.indexOf(name.toLowerCase()) === -1 && out.indexOf(name) === -1) out.push(name);
    return m;
  });
  return out;
}
function stripInventedActs(text, evidence) {
  var t = String(text||'');
  inventedActNames(t, evidence).forEach(function (name) {
    t = t.split('the ' + name).join('our policy').split(name).join('our policy');
  });
  return t.replace(/policy is our policy, which/g, 'policy is this, which')
          .replace(/policy is the our policy/g, 'policy is this')
          .replace(/policy is our policy\b/g, 'policy is this');
}
/* Remove placeholder citations + speaker prefix + dangling truncated citation. */
function cleanTurnText(text) {
  var t = String(text||'');
  t = t.replace(/^\s*\[(Left|Right|Fact Check)\]\s*:\s*/i, '');
  t = t.replace(/\[Source:\s*no source\]\s*\(no source\)/gi, '')
       .replace(/\[Source:\s*no source\]/gi, '')
       .replace(/\(no source\)/gi, '');
  t = t.replace(/\s*\[Source:[^\]]*$/, '').replace(/\s*\[[^\]]*$/, '');
  return t.replace(/[ \t]+\n/g, '\n').trim();
}
function hasTruncatedCitation(text) {
  var t = String(text||'');
  return /\[Source:[^\]]*$/.test(t) || /\]\([^)]*$/.test(t);
}
function isAgreementOnly(text) {
  var t = String(text||'').toLowerCase();
  var agrees = /\b(we agree|both sides agree|they are right|they're right|agree completely|no one deserves|nobody deserves|reject political violence|violence is (always )?wrong)\b/.test(t);
  var attacks = /\b(but that misses|but their|however,? their|their (policy|response|approach|solution)|fails to|would (harm|silence|embolden)|instead,? (we|our))\b/.test(t);
  return agrees && !attacks;
}
function normWords(t) { return String(t||'').toLowerCase().replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim(); }
/* Auditor claim filter: quoted claim must appear verbatim in statement;
   pure moral opinions get labelled Opinion, not graded. */
function filterAuditClaims(audit, statement) {
  var t = String(audit||'');
  var sources = '';
  var si = t.indexOf('\nSources checked:');
  if (si !== -1) { sources = t.slice(si); t = t.slice(0, si); }
  var stmt = normWords(statement);
  var blocks = t.split(/\n\s*\n/).filter(function(b){ return b.trim(); });
  var kept = [];
  blocks.forEach(function (b) {
    if (/^Verdict:/.test(b.trim())) { kept.push(b); return; }
    var m = b.match(/Claim:\s*"([^"\n]+)"/); // verbatim check applies to quoted claims
    if (!m) { kept.push(b); return; }
    var claim = normWords(m[1].replace(/\.\.\./g,' '));
    var probe = claim.split(' ').slice(0, 8).join(' ');
    if (statement && probe && stmt.indexOf(probe) === -1) return; // invented claim: drop
    if (/\b(deserves?|should|ought|moral|wrong|right thing|good thing|bad thing)\b/.test(claim) && !/\d/.test(claim)) {
      b = b.replace(/Verdict:\s*(Supported|Contradicted|Unverified)[^\n]*/i, 'Verdict: Opinion — moral judgment, not a verifiable fact')
           .replace(/Source grade:\s*[A-F][^\n]*/i, 'Source grade: — (opinion, not graded)');
    }
    kept.push(b);
  });
  return (kept.join('\n\n') + sources).trim();
}
/* Duplicate point within ONE turn: same source cited for multiple points,
   two points that are the same argument, or the evidence paragraph merely
   restating the claim paragraph (DEI opening: "fifty years of research
   confirms..." then the same sentence again as "evidence"). */
function duplicatePointIssue(text) {
  var t = String(text || '');
  var parts = t.split(/(?:^|\n)\s*(?:\*\*)?Point\s+\d+\s*[:.]/).slice(1);
  if (!parts.length) parts = [t];
  var seenUrls = {};
  for (var i = 0; i < parts.length; i++) {
    var urls = [];
    parts[i].replace(/\[Source:[^\]]+\]\((https?:\/\/[^)\s]+)\)/g, function (m, u) { urls.push(u); return m; });
    for (var k = 0; k < urls.length; k++) {
      if (seenUrls[urls[k]] !== undefined && seenUrls[urls[k]] !== i) return 'same source cited for multiple points — each point needs its own evidence';
      seenUrls[urls[k]] = i;
    }
  }
  var sets = parts.map(function (part) { return contentWordSet(part); });
  for (var a = 0; a < sets.length; a++) for (var b = a + 1; b < sets.length; b++) {
    var ka = Object.keys(sets[a]), kb = Object.keys(sets[b]);
    if (ka.length < 12 || kb.length < 12) continue;
    var shared = ka.filter(function (w) { return sets[b][w]; }).length;
    if (shared / Math.min(ka.length, kb.length) > 0.5) return 'two points are the same argument restated — make each point a different claim with different evidence';
  }
  for (var q = 0; q < parts.length; q++) {
    var paras = parts[q].split(/\n\s*\n/).filter(function (x) { return x.trim().length > 40; });
    if (paras.length < 2) continue;
    var claimSet = contentWordSet(paras[0]);
    var evSet = contentWordSet(paras[1]);
    var ck = Object.keys(claimSet), ek = Object.keys(evSet);
    if (ck.length < 8 || ek.length < 8) continue;
    var sh = ck.filter(function (w) { return evSet[w]; }).length;
    if (sh / Math.min(ck.length, ek.length) > 0.45) return 'evidence paragraph restates the claim instead of proving it — cite a specific finding, number, or result from the source';
  }
  return null;
}
function unsupportedNumbers(text, evidence) {
  var ev = String(evidence||'').replace(/,/g,'');
  var body = String(text||'').replace(/\[Source:[^\]]+\]\([^)]*\)/g,'').replace(/Point\s+\d+\s*[:.]/g,'');
  var out = [];
  body.replace(/\$?\d[\d,]*\.?\d*\s*(?:%|percent|million|billion|trillion)?/g, function(m){
    var num = m.replace(/[$,%\s]/g,'').replace(/(percent|million|billion|trillion)$/,'');
    var precise = num.indexOf('.') !== -1 || num.replace(/\D/g,'').length >= 4 || m.indexOf(',') !== -1;
    var isYear = /^(18|19|20)\d\d$/.test(num);
    if (precise && !isYear && ev.indexOf(num) === -1 && out.indexOf(m.trim()) === -1) out.push(m.trim());
    return m;
  });
  return out;
}

/* ---- round 6: novelty, definitions, stance, quota ---- */
var CONTENT_STOP = {the:1,and:1,for:1,that:1,this:1,with:1,from:1,they:1,their:1,said:1,says:1,policy:1,point:1,source:1,evidence:1,shows:1,show:1,our:1,your:1,are:1,was:1,were:1,has:1,have:1,not:1,but:1,who:1,will:1,would:1,can:1,into:1,than:1,then:1,its:1,it:1,of:1,to:1,in:1,on:1,a:1,an:1,is:1,be:1,by:1,as:1,at:1,or:1,if:1,so:1,we:1,he:1,she:1,his:1,her:1,more:1,most:1,when:1,what:1,which:1,while:1,because:1,about:1,over:1,under:1,per:1,one:1,two:1};
function contentWordSet(text) {
  var set = {};
  String(text||'').replace(/\[Source:[^\]]+\]\([^)]*\)/g,' ').toLowerCase().split(/[^a-z0-9]+/).forEach(function(w){
    if (w.length >= 4 && !CONTENT_STOP[w] && !/^\d+$/.test(w)) set[w] = 1;
  });
  return set;
}
/* Arguments already made, one line per point, both sides — fed to the
   debater so late rounds open new ground instead of restating round 1. */
function argumentsAlreadyMade() {
  var lines = [];
  debate.transcript.forEach(function (e) {
    if (e.speaker !== 'left' && e.speaker !== 'right') return;
    var clean = String(e.text).replace(/\[Source:[^\]]+\]\([^)]*\)/g, '').replace(/\s+/g, ' ');
    var parts = clean.split(/Point\s+\d+\s*[:.]/).slice(1);
    if (!parts.length) parts = [clean];
    parts.forEach(function (part) {
      var first = part.trim().split(/(?<=[.!?])\s/)[0] || '';
      if (first.length > 25) lines.push(PERSONAS[e.speaker].label + ': ' + trimText(first, 160));
    });
  });
  return lines.slice(-16);
}
/* Overlap of a new turn with the speaker's OWN prior turns (containment
   of the smaller word set). High overlap = restating, retry for novelty. */
function turnOverlap(text, speaker) {
  var mine = contentWordSet(text);
  var mineKeys = Object.keys(mine);
  if (mineKeys.length < 15) return 0;
  var worst = 0;
  debate.transcript.forEach(function (e) {
    if (e.speaker !== speaker) return;
    var prior = contentWordSet(e.text);
    var priorKeys = Object.keys(prior);
    if (priorKeys.length < 15) return;
    var shared = mineKeys.filter(function (w) { return prior[w]; }).length;
    var containment = shared / Math.min(mineKeys.length, priorKeys.length);
    if (containment > worst) worst = containment;
  });
  return worst;
}
var LOADED_TERMS = ['evil','corrupt','corruption','deserved','deserve','stupid','inhumane','tyrant','dictator','fascist','socialist','communist','racist','sexist','greedy','lazy','dangerous','stupid','inhuman','monster','criminal','traitor','hero','saint','genius'];
function loadedTerm(topic) {
  var t = ' ' + String(topic||'').toLowerCase().replace(/[^a-z ]+/g,' ') + ' ';
  for (var i = 0; i < LOADED_TERMS.length; i++) if (t.indexOf(' ' + LOADED_TERMS[i] + ' ') !== -1) return LOADED_TERMS[i];
  return null;
}
function definesTerm(text, term) {
  if (!term) return true;
  var t = String(text||'').slice(0, 700).toLowerCase();
  var re = new RegExp('(by\\s+["\']?' + term + '["\']?\\s+(i|we)\\s+mean|' + term + '\\s+(means|is when|is a person|is someone|is using|is putting)|define\\s+["\']?' + term + '|definition of\\s+["\']?' + term + ')');
  return re.test(t);
}
/* Advocacy sources have a known stance. Citing the OTHER side's advocacy
   source is only legitimate framed as "even their source admits...". */
var ADVOCACY_STANCE = [
  { re: /oxfam|thenation\.com|the nation\b|institute for policy studies|economic policy institute|center on budget and policy priorities|cbpp|common dreams|jacobin|mother jones|american prospect/i, side: 'left' },
  { re: /heritage\.org|heritage foundation|american enterprise institute|\baei\b|bush center|george w\. bush institute|cato institute|ethics & public policy center|lozier|daily wire|federalist/i, side: 'right' }
];
function stanceViolations(text, speaker) {
  var out = [];
  var framed = /\b(even (their|the other side'?s|that) (own )?source|their own (source|report|data) (admits|concedes|shows)|by their own (numbers|admission))\b/i.test(String(text||''));
  if (framed) return out;
  String(text||'').replace(/\[Source:\s*([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, function (m, title, url) {
    ADVOCACY_STANCE.forEach(function (a) {
      if (a.side !== speaker && (a.re.test(title) || a.re.test(url)) && out.indexOf(title.trim()) === -1) out.push(title.trim());
    });
    return m;
  });
  return out;
}
/* Rough quota accounting for one debate, logged at finish + in export.
   Estimates only — provider dashboards are the truth. */
function quotaEstimate() {
  var st = debate.stats || {};
  var turns = st.turns || 0, audits = st.audits || 0, evidence = st.evidenceSearches || 0;
  var judgeCalls = st.judgeCalls || 0;
  return 'Usage this debate (estimate): ' + turns + ' debater turns (Groq draft + Gemini final each), ' +
    audits + ' fact-checks (Gemini + 1 Groq claim-extract each), ' + evidence +
    ' evidence searches (Exa+Tavily+OpenAlex+Semantic Scholar per search)' +
    (judgeCalls ? ', ' + judgeCalls + ' blind-judge calls' : '') + '.';
}
function trimText(s, n) {
  s = String(s || '');
  return s.length > n ? s.slice(0, n) + '…' : s;
}
/* YouTube id from watch / youtu.be / shorts / embed / live URLs. */
function parseYouTubeId(url) {
  if (!url) return null;
  var m = String(url).match(/(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

/* ---------------- engine (WebLLM, or the injected mock) ---------------- */
function getEngine() {
  if (typeof window !== 'undefined' && window.__mockEngine) return window.__mockEngine;
  if (activeEngine === 'ollama') return ollamaEngine;
  if (activeEngine === 'cloud') return cloudEngine;
  return engine;
}
/* One chat call. `system` is the persona; `messages` is the trimmed debate
   history. Streams tokens to onToken when the engine supports it and
   resolves with the full text. */
async function chatComplete(system, messages, opts) {
  opts = opts || {};
  var eng = getEngine();
  if (!eng) throw new Error('Model is not loaded yet.');
  var full = [{ role: 'system', content: system }].concat(messages);
  var out = '';
  var stream = await eng.chat(full, function (tok) {
    // Cloud/Ollama engines pass cumulative text; mocks may pass deltas.
    if (tok.length > out.length && tok.indexOf(out) === 0) out = tok;
    else out += tok;
    if (opts.onToken) opts.onToken(out);
  }, { temperature: opts.temperature == null ? 0.7 : opts.temperature, maxTokens: opts.maxTokens || 350 });
  if (typeof stream === 'string') out = stream;
  return out.trim();
}
function interruptGeneration() {
  var eng = getEngine();
  if (eng && eng.interrupt) { try { eng.interrupt(); } catch (e) {} }
}
/* Load the model. Explicit user gesture (the Download button) starts the
   one-time download; WebLLM caches it in the browser afterwards. */
async function loadModel(modelId) {
  if (modelLoading) return;
  if (typeof window !== 'undefined' && window.__mockEngine) {
    engine = window.__mockEngine;
    engineKind = 'mock';
    modelReady = true;
    currentModelId = modelId;
    setModelStatus('ready (test engine)', true);
    updateStartButton();
    return;
  }
  modelLoading = true;
  currentModelId = modelId;
  setModelStatus('Loading WebLLM…', false);
  showProgress(0, 'Starting download…');
  try {
    var webllm = await import(WEBLLM_URL);
    engine = await webllm.CreateMLCEngine(modelId, {
      initProgressCallback: function (p) {
        var pct = Math.round((p.progress || 0) * 100);
        showProgress(pct, p.text || ('Downloading… ' + pct + '%'));
        setModelStatus('Downloading model… ' + pct + '%', false);
      }
    });
    engineKind = 'webllm';
    modelReady = true;
    setModelStatus('Ready — ' + modelId + ' (saved in your browser)', true);
    hideProgress();
  } catch (err) {
    modelReady = false;
    setModelStatus('Could not load the model: ' + (err && err.message ? err.message : err), false);
    hideProgress();
  } finally {
    modelLoading = false;
    updateStartButton();
  }
}
function setModelStatus(text, ready) {
  var el = $('#modelStatus');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('ready', !!ready);
}
function showProgress(pct, text) {
  var w = $('#progressWrap'), b = $('#progressBar'), t = $('#progressText');
  if (!w) return;
  w.hidden = false;
  if (b) b.style.width = pct + '%';
  if (t) t.textContent = text;
}
function hideProgress() {
  var w = $('#progressWrap');
  if (w) w.hidden = true;
}
function updateStartButton() {
  var b = $('#startBtn');
  if (b) b.disabled = !engineReady();
}
function engineReady() {
  if (activeEngine === 'ollama') return ollamaModels.length > 0;
  if (activeEngine === 'cloud') return true;
  return modelReady;
}


/* ---------------- cloud engine (Groq via Supabase Edge Function) ---------------- */
/* The Groq key lives ONLY in Supabase secrets (GROQ_API_KEY). This page calls
   the `debate` Edge Function with the public publishable key; the function
   holds the secret and relays to Groq. Nothing secret ships in this file. */
var CLOUD_URL = 'https://xwekulsnfarjibawqqih.supabase.co/functions/v1/debate';
var CLOUD_KEY = 'sb_publishable_EIBE-riBIT2UCrfP0X0HmA_gUSRTGpD';
var cloudAbort = null;
var cloudEngine = {
  chat: async function (messages, onToken, opts) {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    cloudAbort = ctrl;
    var r;
    try {
      r = await fetchWithTimeout(CLOUD_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': CLOUD_KEY, 'Authorization': 'Bearer ' + (authSession && authSession.access_token ? authSession.access_token : CLOUD_KEY) },
        body: JSON.stringify({ messages: messages, temperature: (opts && opts.temperature != null) ? opts.temperature : 0.7, maxTokens: (opts && opts.maxTokens) ? opts.maxTokens : 350 }),
        signal: ctrl ? ctrl.signal : undefined
      }, debateTimeout('chat', 90000), 'Debate turn');
    } catch (e) {
      if (!(opts && opts._retriedNet) && !(ctrl && ctrl.signal.aborted && !e.isTimeout)) {
        await new Promise(function (res) { setTimeout(res, 1500); });
        return cloudEngine.chat(messages, onToken, Object.assign({}, opts, { _retriedNet: true }));
      }
      throw e;
    }
    if (r && r.status === 401 && !(opts && opts._retried) && await refreshSession()) {
      opts = Object.assign({}, opts, { _retried: true });
      return cloudEngine.chat(messages, onToken, opts);
    }
    if (r && r.status >= 500 && !(opts && opts._retried5xx)) {
      await new Promise(function (res) { setTimeout(res, 1500); });
      opts = Object.assign({}, opts, { _retried5xx: true });
      return cloudEngine.chat(messages, onToken, opts);
    }
    if (!r || !r.ok) {
      var detail = '';
      try { var ej = await r.json(); detail = ej && ej.error ? ' ' + ej.error : ''; } catch (e) {}
      throw new Error('Cloud debate server answered ' + (r ? r.status : 'nothing') + '.' + detail);
    }
    var out = '';
    var push = function (t) {
      // Gemini's stream sends cumulative text; Groq sends deltas. Handle both.
      if (t.length > out.length && t.indexOf(out) === 0) out = t;
      else if (out.indexOf(t) === -1 || t.length > 40) out += t;
      if (onToken) onToken(out);
    };
    var readLine = function (line) {
      line = line.trim();
      if (!line || line.indexOf('data:') !== 0) return;
      var data = line.slice(5).trim();
      if (data === '[DONE]') return;
      try { var j = JSON.parse(data); var c = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content; if (c) push(c); } catch (e) {}
    };
    try {
      if (r.body && r.body.getReader) {
        var reader = r.body.getReader(); var dec = new TextDecoder(); var buf = '';
        while (true) { var chunk = await reader.read(); if (chunk.done) break;
          buf += dec.decode(chunk.value, { stream: true });
          var parts = buf.split('\n'); buf = parts.pop(); parts.forEach(readLine); }
        if (buf) readLine(buf);
      } else if (r.text) { (await r.text()).split('\n').forEach(readLine); }
    } catch (e) {
      if (r.__timedOut && r.__timedOut()) { var err = new Error('Debate turn timed out after ' + Math.round(r.__timeoutMs / 1000) + 's mid-stream — connection dropped.'); err.isTimeout = true; throw err; }
      throw e;
    } finally { if (r.__clearTimeout) r.__clearTimeout(); }
    return out.trim();
  },
  interrupt: function () { if (cloudAbort) { try { cloudAbort.abort(); } catch (e) {} cloudAbort = null; } }
};

/* ---------------- local-server engine (Ollama on the drive) ---------------- */
/* A website cannot read a plugged-in USB drive directly — the browser
   sandbox forbids it. The standard setup is a small local server (Ollama)
   that serves the model from the drive, and the site talks to it over
   http://localhost:11434. The site auto-detects it when the drive is plugged
   in and Ollama is running; the address field below is the manual override
   ("ask for the location"). localhost is a trusted origin, so an https
   Pages site may fetch it. OLLAMA_ORIGINS=* must be set where Ollama runs,
   or the browser blocks the calls (CORS). */
var OLLAMA_DEFAULT_URL = 'http://localhost:11434';
var LS_OLLAMA_URL = 'debate-arena-ollama-url';
var LS_OLLAMA_MODEL = 'debate-arena-ollama-model';
var activeEngine = 'cloud'; // 'cloud' (Groq via Supabase) | 'browser' (WebLLM) | 'ollama' (local server)
var ollamaUrl = OLLAMA_DEFAULT_URL;
var ollamaModel = 'qwen2.5:7b';
var ollamaModels = [];
var ollamaAbort = null;
function ollamaBase() { return ollamaUrl.replace(/\/$/, ''); }
/* GET /api/tags — null when the server is down, unreachable, or blocked. */
async function probeOllama(url) {
  var base = (url || ollamaUrl).replace(/\/$/, '');
  try {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = null;
    if (ctrl) timer = setTimeout(function () { ctrl.abort(); }, 4000);
    var r = await fetch(base + '/api/tags', ctrl ? { signal: ctrl.signal } : undefined);
    if (timer) clearTimeout(timer);
    if (!r || !r.ok) return null;
    var j = await r.json();
    return (j && j.models ? j.models.map(function (m) { return m.name; }) : []);
  } catch (e) { return null; }
}
var ollamaEngine = {
  chat: async function (messages, onToken, opts) {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    ollamaAbort = ctrl;
    var body = {
      model: ollamaModel,
      messages: messages,
      stream: true,
      options: {
        temperature: (opts && opts.temperature != null) ? opts.temperature : 0.7,
        num_predict: (opts && opts.maxTokens) ? opts.maxTokens : 350
      }
    };
    var r = await fetch(ollamaBase() + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    });
    if (!r || !r.ok) throw new Error('Local model server answered ' + (r ? r.status : 'nothing') + '. Is Ollama running and the drive plugged in?');
    var out = '';
    var push = function (t) {
      // Gemini's stream sends cumulative text; Groq sends deltas. Handle both.
      if (t.length > out.length && t.indexOf(out) === 0) out = t;
      else if (out.indexOf(t) === -1 || t.length > 40) out += t;
      if (onToken) onToken(out);
    };
    var readLine = function (line) {
      if (!line || !line.trim()) return;
      try { var j = JSON.parse(line); if (j.message && j.message.content) push(j.message.content); } catch (e) {}
    };
    if (r.body && r.body.getReader) {
      var reader = r.body.getReader();
      var dec = new TextDecoder();
      var buf = '';
      while (true) {
        var chunk = await reader.read();
        if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true });
        var parts = buf.split('\n');
        buf = parts.pop();
        parts.forEach(readLine);
      }
      if (buf) readLine(buf);
    } else if (r.text) {
      var text = await r.text();
      text.split('\n').forEach(readLine);
    }
    return out.trim();
  },
  interrupt: function () {
    if (ollamaAbort) { try { ollamaAbort.abort(); } catch (e) {} ollamaAbort = null; }
  }
};
function setOllamaStatus(text, ready) {
  var el = $('#ollamaStatus');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('ready', !!ready);
}
function fillOllamaModels(names) {
  var sel = $('#ollamaModelSelect');
  if (!sel) return;
  sel.innerHTML = '';
  names.forEach(function (n) {
    var o = document.createElement('option');
    o.value = n;
    o.textContent = n;
    if (n === ollamaModel) o.selected = true;
    sel.appendChild(o);
  });
  if (names.length && names.indexOf(ollamaModel) === -1) ollamaModel = names[0];
}
async function connectOllama() {
  var input = $('#ollamaUrl');
  if (input && input.value.trim()) ollamaUrl = input.value.trim();
  setOllamaStatus('Checking ' + ollamaUrl + '…', false);
  var names = await probeOllama(ollamaUrl);
  if (names === null) {
    ollamaModels = [];
    setOllamaStatus('No model server at ' + ollamaUrl + '. Plug in JosephDrive, start Ollama, and tap Connect again.', false);
  } else {
    ollamaModels = names;
    fillOllamaModels(names);
    if (names.length) {
      setOllamaStatus('Connected — ' + names.length + ' model' + (names.length === 1 ? '' : 's') + ' on this server. Debating with ' + ollamaModel + '.', true);
      setEngine('ollama');
    } else {
      setOllamaStatus('Server is up but has no models. Pull one first: ollama pull qwen2.5:7b', false);
    }
  }
  try { localStorage.setItem(LS_OLLAMA_URL, ollamaUrl); localStorage.setItem(LS_OLLAMA_MODEL, ollamaModel); } catch (e) {}
  updateStartButton();
  return ollamaModels;
}
function setEngine(kind) {
  activeEngine = (kind === 'ollama' || kind === 'cloud') ? kind : 'browser';
  var bb = $('#engineBrowserBtn'), ob = $('#engineOllamaBtn'), cb = $('#engineCloudBtn');
  if (bb) bb.classList.toggle('active', activeEngine === 'browser');
  if (ob) ob.classList.toggle('active', activeEngine === 'ollama');
  if (cb) cb.classList.toggle('active', activeEngine === 'cloud');
  var panel = $('#ollamaPanel');
  if (panel) panel.hidden = activeEngine !== 'ollama';
  var mc = $('#modelCard'); if (mc) mc.hidden = activeEngine !== 'browser';
  updateStartButton();
}
async function autoDetectOllama() {
  var names = await probeOllama(ollamaUrl);
  if (names === null) {
    setOllamaStatus('No local model server found. Plug in JosephDrive, start Ollama, then tap Connect — or keep using the browser model.', false);
    return;
  }
  ollamaModels = names;
  fillOllamaModels(names);
  if (names.length) {
    setOllamaStatus('Found your local server — ' + names.length + ' model' + (names.length === 1 ? '' : 's') + ', debating with ' + ollamaModel + '.', true);
    if (activeEngine !== 'cloud') setEngine('ollama');
  } else {
    setOllamaStatus('Server is up but has no models yet. Pull one: ollama pull qwen2.5:7b', false);
  }
  updateStartButton();
}

/* ---------------- debate flow ---------------- */
/* History the model sees: the topic + source context up front, then the
   last few transcript entries as alternating turns. Kept short on purpose
   — a 1.5B model loses the thread on a long context. */
function buildHistoryMessages(speaker, limit) {
  var msgs = [];
  var head = 'Debate topic: ' + debate.topic + '.';
  if (debate.sourceContext) head += ' Source material for this debate: ' + debate.sourceContext;
  if (debate.pendingQuestion) head += ' The audience asks: "' + debate.pendingQuestion + '" — address it first, then continue your argument.';
  msgs.push({ role: 'user', content: head });
  var recent = debate.transcript.filter(function (e) { return e.speaker !== 'system' && e.speaker !== 'judge'; }).slice(-(limit || 8));
  recent.forEach(function (e) {
    var role = (e.speaker === speaker) ? 'assistant' : 'user';
    var clean = String(e.text).split('Sources checked:')[0].trim();
    msgs.push({ role: role, content: PERSONAS[e.speaker] ? ('[' + PERSONAS[e.speaker].label + ']: ' + clean) : clean });
  });
  return msgs;
}
function addBubble(entry) {
  debate.transcript.push(entry);
  var box = $('#transcript');
  if (!box) return null;
  var empty = $('#emptyNote');
  if (empty) empty.remove();
  var div = document.createElement('div');
  div.className = 'bubble ' + entry.speaker;
  renderEntry(div, entry);
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
  saveState();
  return div;
}
function setActiveAvatar(speaker) {
  ['left', 'middle', 'right'].forEach(function (k) {
    var a = $('#avatar' + k.charAt(0).toUpperCase() + k.slice(1));
    if (a) a.classList.toggle('active', k === speaker);
  });
}
/* One debater speaks. Streams into a bubble, then reads it aloud. */
/* Ground debaters in real sources BEFORE they speak: pull Wikipedia +
   Crossref hits for the topic and inject them; debaters may only cite
   these, with their real links. No evidence = argue without numbers. */
function evidenceScore(h) {
  var u = String(h.url || '').toLowerCase(), t = String(h.title || '').toLowerCase();
  var score = Math.min(600, String(h.snippet || '').length) / 100;
  // Primary/official/data first: filings, statistics agencies, courts.
  if (/sec\.gov|federalreserve\.gov|bls\.gov|cbo\.gov|census\.gov|gao\.gov|supremecourt\.gov|courtlistener|pacer|fred\.stlouisfed/.test(u)) score += 10;
  else if (/\.gov\b/.test(u)) score += 8;
  if (/doi\.org|pubmed|oecd|nber\.org|\.edu\b/.test(u)) score += 7;
  if (/journal|study|research|report|statistics|data|filing|dataset|survey/.test(t)) score += 2;
  // Advocacy/commentary below primary data (still usable, graded C).
  if (/oxfam|heritage\.org|aei\.org|cato\.org|thenation|jacobin|commondreams|epi\.org|cbpp|americanprospect|dailywire|thefederalist/.test(u)) score -= 3;
  if (/facebook|instagram|twitter|x\.com|reddit|medium|substack|opinion/.test(u + t)) score -= 5;
  return score;
}
var EVIDENCE_ANGLES = ['labor workers wages jobs', 'environment climate health effects', 'tax revenue fiscal cost data', 'competition markets consumers prices', 'speech platform moderation rights', 'government contracts subsidies oversight'];
async function fetchEvidence(speaker, variant, internalPrefetch) {
  if (typeof fetch === 'undefined') return '';
  var cacheKey = speaker + '|' + debate.transcript.length + '|' + (variant ? 'v' : 'n');
  if (!variant && !internalPrefetch && debate.evidenceCache && debate.evidenceCache.key === cacheKey) {
    var cached = await debate.evidenceCache.promise;
    if (cached) { debate.lastEvidenceHits = cached.hits; return cached.text; }
  }
  debate.stats = debate.stats || {}; debate.stats.evidenceSearches = (debate.stats.evidenceSearches || 0) + 1;
  var lastOther = '';
  for (var i = debate.transcript.length - 1; i >= 0; i--) {
    var e = debate.transcript[i];
    if (e.speaker !== speaker && e.speaker !== 'middle' && e.speaker !== 'system') { lastOther = e.text; break; }
  }
  var cleanTopic = debate.topic.replace(/\b(good thing|bad thing|good or bad|should we|is it|was it|are they)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  var sideTerms = speaker === 'left' ? 'progressive policy supporting evidence news analysis' : 'conservative policy supporting evidence news analysis';
  // Rotate the evidence angle by round so late rounds search new ground
  // (labor, environment, tax, markets...) instead of re-finding round 1.
  var angle = debate.round >= 2 ? EVIDENCE_ANGLES[(debate.round - 2) % EVIDENCE_ANGLES.length] : '';
  var primaryTerms = 'official data statistics filing report';
  var q = variant === 2
    ? (cleanTopic + ' peer reviewed study meta analysis systematic review data ' + sideTerms).replace(/\s+/g, ' ').slice(0, 200)
    : variant
    ? (cleanTopic + ' ' + sideTerms + ' ' + angle + ' study findings ' + primaryTerms).replace(/\s+/g, ' ').slice(0, 200)
    : (cleanTopic + ' research data evidence ' + sideTerms + ' ' + angle + ' ' + primaryTerms + ' ' + lastOther.replace(/\[Source:[^\]]*\]/g, '').slice(0, 50)).replace(/\s+/g, ' ').slice(0, 200);
  var usedUrls = [];
  debate.transcript.forEach(function (e) {
    String(e.text).replace(/\((https?:\/\/[^)\s]+)\)/g, function (m, u) { usedUrls.push(u); return m; });
  });
  var STOP = { deserved:1, deserve:1, should:1, would:1, could:1, about:1, there:1, their:1, thing:1, things:1, really:1, actually:1 };
  var topicWords = cleanTopic.toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 4 && !STOP[w]; });
  var hits = [];
  // Relay evidence first: full web search (Tavily) with real links.
  if (authSession) {
    try {
      var er = await fetchWithTimeout(CLOUD_URL, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authSession.access_token, 'apikey': CLOUD_KEY },
        body: JSON.stringify({ mode: 'evidence', query: q }) }, debateTimeout('evidence', 25000), 'Evidence search');
      if (er.__clearTimeout) er.__clearTimeout();
      if (er.ok) {
        var ej = await er.json();
        (ej.hits || []).forEach(function (h) { if (h.title && h.url) hits.push(h); });
      }
    } catch (e) {}
  }
  if (!hits.length) try {
    var wr = await fetchWithTimeout('https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*&srlimit=4&srsearch=' + encodeURIComponent(q), {}, debateTimeout('wiki', 8000), 'Wikipedia search'); if (wr.__clearTimeout) wr.__clearTimeout();
    if (wr.ok) {
      var wj = await wr.json();
      (wj.query && wj.query.search || []).forEach(function (h) {
        hits.push({ title: h.title, url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(h.title.replace(/ /g, '_')),
          snippet: String(h.snippet || '').replace(/<[^>]+>/g, '') });
      });
    }
  } catch (e) {}
  if (!hits.length) try {
    var cr = await fetchWithTimeout('https://api.crossref.org/works?rows=3&select=title,DOI,abstract&query=' + encodeURIComponent(q), {}, debateTimeout('wiki', 8000), 'Crossref search'); if (cr.__clearTimeout) cr.__clearTimeout();
    if (cr.ok) {
      var cj = await cr.json();
      ((cj.message && cj.message.items) || []).forEach(function (h) {
        if (h.title && h.title[0] && h.DOI) hits.push({ title: h.title[0], url: 'https://doi.org/' + h.DOI,
          snippet: String(h.abstract || '').replace(/<[^>]+>/g, '').slice(0, 300) });
      });
    }
  } catch (e) {}
  var usedTitles = [];
  debate.transcript.forEach(function (e) {
    if (e.speaker === 'middle' || e.speaker === 'system') return;
    String(e.text).replace(/\[Source: ([^\]]+)\]/g, function (m, t) {
      usedTitles.push(t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()); return m;
    });
  });
  var seenTitles = {};
  var deduped = hits.filter(function (h) {
    if (usedUrls.indexOf(h.url) !== -1) return false;
    var normTitle = String(h.title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (usedTitles.indexOf(normTitle) !== -1 || seenTitles[normTitle]) return false;
    seenTitles[normTitle] = true;
    return true;
  });
  // Relevance gate: ONE distinctive topic word is enough (news hits about
  // "Charlie Kirk assassination" must not die for lacking "deserved").
  hits = deduped.filter(function (h) {
    if (!topicWords.length) return true;
    var hay = (h.title + ' ' + h.snippet).toLowerCase();
    return topicWords.some(function (w) { return hay.indexOf(w) !== -1; });
  });
  hits = hits.filter(function (h) { return String(h.snippet || '').trim().length >= 40; });
  // FALLBACK: search succeeded but gate/snippet filters killed everything —
  // pass top hits anyway. Never zero evidence when search returned hits.
  if (!hits.length && deduped.length) {
    hits = deduped.filter(function (h) { return String(h.snippet || '').trim().length >= 20; });
    if (!hits.length) hits = deduped.slice();
  }
  hits.sort(function (a, b) { return evidenceScore(b) - evidenceScore(a); });
  hits = hits.slice(0, 6);
  // Longer snippets for the top hits: more verifiable text per citation.
  hits.forEach(function (h, i) { h.snippet = String(h.snippet || '').slice(0, i < 3 ? 900 : 450); });
  debate.lastEvidenceHits = hits;
  if (!hits.length) { debate.lastEvidenceHits = []; return 'VERIFIED SOURCES: none found for this turn. Make your point WITHOUT statistics or named studies — argue the principle and use a concrete everyday example instead. Do not invent a source.'; }
  var evidenceText = 'VERIFIED SOURCES for this turn — these are real pages. Rules: every statistic or study you mention MUST come from these snippets, quoted accurately; cite as [Source: TITLE](URL) using the exact title and URL given; never cite anything not in this list; if a snippet has no number you need, argue without that number. STANCE CHECK: only use a source whose snippet conclusion supports YOUR side; if a snippet proves the other side, skip it silently — never cite evidence against yourself. If none support you, argue principle without statistics.\n' +
    hits.map(function (h, i) { return '[' + (i + 1) + '] ' + h.title + ' — ' + h.url + '\n' + h.snippet; }).join('\n');
  if (!variant) debate.evidenceCache = { key: cacheKey, promise: Promise.resolve({ text: evidenceText, hits: hits }) };
  return evidenceText;
}
/* Prefetch next speaker's evidence while the fact-checker runs, so the
   turn starts writing immediately. Cache key includes transcript length;
   speakTurn only uses it if nothing changed underneath. */
function prefetchEvidence(speaker) {
  if (activeEngine !== 'cloud' || !authSession) return;
  var key = speaker + '|' + (debate.transcript.length + 1) + '|n';
  if (debate.evidenceCache && debate.evidenceCache.key === key) return;
  var savedLen = debate.transcript.length;
  debate.evidenceCache = { key: key, promise: (async function () {
    // fetchEvidence keys its own cache on current length; run it after the
    // audit bubble lands by waiting a tick-loop until length grows.
    for (var i = 0; i < 600 && debate.transcript.length === savedLen && debate.running; i++) {
      await new Promise(function (r) { setTimeout(r, 200); });
    }
    if (!debate.running) return null;
    var text = await fetchEvidence(speaker, false, true);
    return { text: text, hits: debate.lastEvidenceHits || [] };
  })() };
}
async function speakTurn(speaker) {
  if (!debate.running || debate.stopping) return null;
  setActiveAvatar(speaker);
  var box = $('#transcript');
  var div = null;
  if (box) {
    var empty = $('#emptyNote');
    if (empty) empty.remove();
    div = document.createElement('div');
    div.className = 'bubble ' + speaker + ' streaming thinking-bubble';
    box.appendChild(div);
    setBubbleThinking(div, speaker, 'searching sources');
  }
  var text = '';
  var run = debate.runId;
  var evidence;
  try { evidence = await fetchEvidence(speaker); }
  catch (e) { evidence = 'VERIFIED SOURCES: none found for this turn (evidence search failed: ' + (e && e.message ? e.message : e) + '). Make your point WITHOUT statistics or named studies — argue the principle instead. Do not invent a source.'; }
  if (div) setBubbleThinking(div, speaker, 'writing');
  var noEvidence = !evidence || evidence.indexOf('none found') !== -1;
  var opponent = speaker === 'left' ? 'right' : 'left';
  var isOpening = !debate.transcript.some(function (e) { return e.speaker === opponent; });
  debate.stats = debate.stats || {}; debate.stats.turns = (debate.stats.turns || 0) + 1;
  var bestText = '';
  var lastReasons = '';
  var priorArgs = argumentsAlreadyMade();
  var term = loadedTerm(debate.topic);
  var askedAtStart = debate.pendingQuestion;
  for (var attempt = 0; attempt < 4; attempt++) {
  try {
    var hist = buildHistoryMessages(speaker);
    if (evidence) hist.push({ role: 'user', content: evidence });
    if (priorArgs.length) hist.push({ role: 'user', content: 'ARGUMENTS ALREADY MADE in this debate:\n' + priorArgs.join('\n') + '\nNOVELTY RULE: your turn must open NEW ground — a new angle or evidence domain (labor, environment, tax specifics, markets/consumers, speech/platform, government oversight) not covered above. Restating an argument above in new words fails. Rebut their last point, then advance a NEW one.' });
    if (isOpening && term) hist.push({ role: 'user', content: 'DEFINE THE TERM: the topic uses the loaded word "' + term + '". In your first paragraph, define it for YOUR side in one sentence, exactly like: By "' + term + '" I mean ... — then argue whether it applies. The other side will define it their way; the clash over the definition is part of the debate.' });
    if (isOpening) hist.push({ role: 'user', content: 'OPENING TURN: your opponent has NOT spoken yet. This is your opening case. NEVER write "They say", "They claim", or rebut a claim nobody made. Paragraph 1 states YOUR position and why it matters; paragraph 2 the evidence; paragraph 3 your policy in plain words (never an invented Act/bill name).' });
    hist.push({ role: 'user', content: 'FINAL INSTRUCTION, overrides everything above: Make EXACTLY ' + debate.pointsPerTurn + ' point' + (debate.pointsPerTurn === 1 ? '' : 's') + ' this turn. ' + (debate.pointsPerTurn === 1 ? 'ONE point only. Do not write Point 2. Stop after the first point. ' : 'Stop after Point ' + debate.pointsPerTurn + '. ') + 'Number each point like "Point 1:". Cite ONLY the VERIFIED SOURCES above, exactly as [Source: TITLE](URL) with the real link. A citation without a link from that list is forbidden. Every number you use MUST appear in those snippets exactly — no embellished statistics. Never invent an Act/Initiative/bill name; say \'So our policy is to...\'. If both sides agree on the moral point, debate the RESPONSE: your response policy versus theirs, and attack theirs — agreement alone fails.' });
    if (attempt > 0) hist.push({ role: 'user', content: 'Your last attempt broke the rules' + (lastReasons ? ' (' + lastReasons + ')' : '') + '. Redo it: EXACTLY ' + debate.pointsPerTurn + ' point(s) numbered Point 1: to Point ' + debate.pointsPerTurn + ': and no more, three short paragraphs each (their claim, the evidence, your policy in plain words — no invented Act names), each cited [Source: TITLE](URL) copied from the VERIFIED SOURCES list, and every number copied exactly from a snippet or removed.' });
    text = await chatComplete(PERSONAS[speaker].system, hist, {
      temperature: 0.7, maxTokens: 600 + debate.pointsPerTurn * 400,
      onToken: function (partial) {
        if (div && partial) {
          div.classList.remove('thinking-bubble');
          div.innerHTML = '<span class="who">' + esc(PERSONAS[speaker].label) + '</span>' + richText(partial);
          if (box) box.scrollTop = box.scrollHeight;
        }
      }
    });
  } catch (err) {
    text = '[The ' + PERSONAS[speaker].label + ' speaker could not answer: ' + (err && err.message ? err.message : err) + ']';
    break;
  }
  var rawText = text;
  text = cleanTurnText(text);
  if (text && text.length > bestText.length && !/^\[/.test(text)) bestText = text;
  var pointCount = countPoints(text);
  var fakeActs = inventedActNames(text, evidence);
  var badNumbers = noEvidence ? unsupportedNumbers(text, '') : unsupportedNumbers(text, evidence);
  var openingStrawman = isOpening && /\bThey (say|claim|argue)\b/.test(text.slice(0, 400));
  var citedUrls = [];
  text.replace(/\[Source:[^\]]+\]\((https?:\/\/[^)\s]+)\)/g, function (m, u) { citedUrls.push(u); return m; });
  var snippetUrls = (debate.lastEvidenceHits || []).map(function (h) { return h.url; });
  var hasRealLink = activeEngine !== 'cloud' || (citedUrls.length > 0 && citedUrls.every(function (u) { return snippetUrls.indexOf(u) !== -1; }));
  var reasons = [];
  if (!text || text.length < 350) reasons.push('too short');
  if (pointCount !== debate.pointsPerTurn) reasons.push('you wrote ' + pointCount + ' point(s), exactly ' + debate.pointsPerTurn + ' allowed');
  if (!hasRealLink && !noEvidence) reasons.push('citation not in VERIFIED SOURCES with snippet text');
  if (openingStrawman) reasons.push('opening strawman');
  if (fakeActs.length) reasons.push('invented Act name: ' + fakeActs.join(', '));
  if (badNumbers.length) reasons.push('numbers not in snippets: ' + badNumbers.join(', '));
  if (/no source/i.test(rawText)) reasons.push('placeholder "no source" citation forbidden — cite a VERIFIED SOURCE or argue principle with no citation');
  if (hasTruncatedCitation(rawText)) reasons.push('truncated citation — finish the turn cleanly within the limit');
  if (isAgreementOnly(text)) reasons.push('agreement-only turn — pivot to your side\'s RESPONSE policy and attack theirs');
  var overlap = turnOverlap(text, speaker);
  if (overlap > 0.5) reasons.push('repeating your earlier argument (' + Math.round(overlap * 100) + '% overlap) — open a NEW angle/evidence domain not used yet');
  var stanceBad = stanceViolations(text, speaker);
  if (stanceBad.length) reasons.push('citing the other side\'s advocacy source against yourself: ' + stanceBad.join(', ') + ' — drop it, or frame it explicitly as "even their own source admits..."');
  if (isOpening && term && !definesTerm(text, term)) reasons.push('define "' + term + '" for your side in the first paragraph: By "' + term + '" I mean ...');
  var dupIssue = duplicatePointIssue(text);
  if (dupIssue) reasons.push(dupIssue);
  lastReasons = reasons.join('; ');
  if (!reasons.length) break;
  if (attempt < 3 && div) setBubbleThinking(div, speaker, 'retrying — fixing: ' + lastReasons.slice(0, 80));
  if ((attempt === 1 || attempt === 2) && activeEngine === 'cloud') {
    // Fresh evidence before the next attempt — attempt 2's refetch is the
    // last-chance retry that keeps a rejected speaker from being skipped
    // (and the other side speaking twice in a row).
    var ev2 = null;
    try { ev2 = await fetchEvidence(speaker, attempt === 1 ? true : 2); } catch (e) {}
    if (ev2 && ev2.indexOf('none found') === -1) { evidence = ev2; noEvidence = false; }
  }
  }
  if (run !== debate.runId) { if (div && div.remove) div.remove(); return null; }
  // Fake-Act strip is UNCONDITIONAL on final output — retries exhausted,
  // error text, whatever. A name not in evidence never reaches the page.
  text = stripInventedActs(cleanTurnText(text), evidence);
  if (text && text[0] !== '[') {
    if (countPoints(text) > debate.pointsPerTurn) text = trimToPoints(text, debate.pointsPerTurn);
    if (countPoints(text) === 0 && debate.pointsPerTurn === 1) text = 'Point 1:\n\n' + text;
    text = stripInventedActs(text, evidence);
  }
  var finalUrls = [];
  String(text).replace(/\[Source:[^\]]+\]\((https?:\/\/[^)\s]+)\)/g, function (m, u) { finalUrls.push(u); return m; });
  if (activeEngine === 'cloud' && !noEvidence && (!finalUrls.length || finalUrls.some(function (u) { return !evidence || evidence.indexOf(u) === -1; }))) {
    text = '[Turn rejected — no verified source found for this point. Continuing to the next speaker.]';
  }
  if (!text) text = '[No answer came back — continuing.]';
  if (div) {
    div.classList.remove('streaming'); div.classList.remove('thinking-bubble');
    div.innerHTML = '<span class="who">' + esc(PERSONAS[speaker].label) + '</span>' + richText(text);
    if (box) box.scrollTop = box.scrollHeight;
  }
  debate.transcript.push({ speaker: speaker, text: text });
  if (debate.pendingQuestion === askedAtStart) debate.pendingQuestion = null;
  saveState();
  if (text && !debate.paused) speakText(text, speaker);
  return text;
}
/* The middle avatar audits the previous speaker's claims and sources. */
async function auditTurn(speaker) {
  if (!debate.running || debate.stopping) return null;
  setActiveAvatar('middle');
  var last = null;
  for (var i = debate.transcript.length - 1; i >= 0; i--) {
    if (debate.transcript[i].speaker === speaker) { last = debate.transcript[i]; break; }
  }
  if (!last || last.text.charAt(0) === '[') return null; // error/rejected/system bubbles are never audited
  var box = $('#transcript');
  var div = null;
  if (box) {
    div = document.createElement('div');
    div.className = 'bubble middle streaming thinking-bubble';
    box.appendChild(div);
    setBubbleThinking(div, 'middle', 'checking sources');
  }
  debate.stats = debate.stats || {}; debate.stats.audits = (debate.stats.audits || 0) + 1;
  var text = '';
  var run = debate.runId;
  try {
    if (activeEngine === 'cloud' && !(typeof window !== 'undefined' && window.__mockEngine)) {
      text = await cloudFactCheck(speaker, last.text, function (partial) {
        if (div && partial) { div.classList.remove('thinking-bubble'); div.innerHTML = '<span class="who">' + esc(PERSONAS.middle.label) + '</span>' + richText(partial); if (box) box.scrollTop = box.scrollHeight; }
      });
    } else {
    text = await chatComplete(PERSONAS.middle.system, [
      { role: 'user', content: 'Audit this statement from the ' + PERSONAS[speaker].label + ' debater. List each factual claim, its cited source, and grade the source A-F. End with a Verdict line.\n\n' + last.text }
    ], {
      temperature: 0.2, maxTokens: 1600,
      onToken: function (partial) {
        if (div && partial) { div.classList.remove('thinking-bubble'); div.innerHTML = '<span class="who">' + esc(PERSONAS.middle.label) + '</span>' + richText(partial); if (box) box.scrollTop = box.scrollHeight; }
      }
    });
    }
  } catch (err) {
    text = '[Fact-check unavailable: ' + (err && err.message ? err.message : err) + ']';
  }
  if (run !== debate.runId) { if (div && div.remove) div.remove(); return null; }
  text = cleanAudit(text, last.text);
  if (div) {
    div.classList.remove('streaming'); div.classList.remove('thinking-bubble');
    div.innerHTML = '<span class="who">' + esc(PERSONAS.middle.label) + '</span>' + richText(text);
    if (box) box.scrollTop = box.scrollHeight;
  }
  debate.transcript.push({ speaker: 'middle', text: text });
  saveState();
  if (text && !debate.paused) speakText(text, 'middle');
  return text;
}
function waitForNext() {
  debate.waitingNext = true;
  updateControlButtons();
  return new Promise(function (res) { debate.nextResolve = res; });
}
function pressNext() {
  if (!debate.waitingNext) return;
  debate.waitingNext = false;
  var res = debate.nextResolve; debate.nextResolve = null;
  updateControlButtons();
  if (res) res();
}
async function waitWhilePaused() {
  while (debate.running && debate.paused && !debate.stopping) {
    await new Promise(function (res) { setTimeout(res, 200); });
  }
}
function lastTurnRejected(side) {
  for (var i = debate.transcript.length - 1; i >= 0; i--) {
    var m = debate.transcript[i];
    if (m.speaker === side) return m.text.charAt(0) === '[';
  }
  return false;
}
async function debateLoop() {
  // Rounds run AUTOMATICALLY: Left -> audit -> Right -> audit, x maxRounds.
  // No arrow-click waiting. Stop/Pause buttons interrupt; one failed turn
  // never kills the run, and no failure is ever silent.
  try {
  while (debate.running && !debate.stopping && debate.round < debate.maxRounds) {
    await waitWhilePaused();
    if (!debate.running || debate.stopping) break;
    debate.round += 1;
    try { await speakTurn('left'); } catch (e) { addBubble({ speaker: 'system', text: 'Left turn hit a problem (' + (e && e.message ? e.message : e) + ') — continuing to the next speaker.' }); }
    if (!debate.running || debate.stopping) break;
    await waitWhilePaused();
    prefetchEvidence('right');
    if (!lastTurnRejected('left')) { try { await auditTurn('left'); } catch (e) { addBubble({ speaker: 'system', text: 'Fact-check hit a problem (' + (e && e.message ? e.message : e) + ') — continuing.' }); } }
    if (!debate.running || debate.stopping) break;
    await waitWhilePaused();
    if (!debate.running || debate.stopping) break;
    try { await speakTurn('right'); } catch (e) { addBubble({ speaker: 'system', text: 'Right turn hit a problem (' + (e && e.message ? e.message : e) + ') — continuing to the next round.' }); }
    if (!debate.running || debate.stopping) break;
    await waitWhilePaused();
    if (debate.round < debate.maxRounds) prefetchEvidence('left');
    if (!lastTurnRejected('right')) { try { await auditTurn('right'); } catch (e) { addBubble({ speaker: 'system', text: 'Fact-check hit a problem (' + (e && e.message ? e.message : e) + ') — continuing.' }); } }
    saveState();
  }
  } catch (e) {
    debate.running = false;
    addBubble({ speaker: 'system', text: 'Debate stopped by an error: ' + (e && e.message ? e.message : e) + ' — tap Continue debate to resume from round ' + debate.round + '.' });
    setActiveAvatar(null);
    updateControlButtons();
    return;
  }
  if (debate.running && !debate.stopping) {
    debate.running = false;
    addBubble({ speaker: 'system', text: 'Debate finished after ' + debate.round + ' round' + (debate.round === 1 ? '' : 's') + '. Enter a new topic, ask a question, or Continue debate for more rounds. ' + quotaEstimate() });
    if (activeEngine === 'cloud' && authSession) await judgeDebate();
  }
  setActiveAvatar(null);
  updateControlButtons();
}
async function startDebate() {
  if (!engineReady()) {
    if (activeEngine === 'ollama') setOllamaStatus('No local model ready — tap Connect after starting Ollama with the drive plugged in.', false);
    else setModelStatus('Download the AI first — tap "Download & start the AI" above.', false);
    return;
  }
  var input = $('#topicInput');
  var raw = input ? input.value.trim() : '';
  if (!raw) { setTopicMeta('Type a topic or question first.'); if (input) input.focus(); return; }
  if (debate.running) stopDebate();
  var ytId = parseYouTubeId(raw);
  // A question asked while idle starts the debate — carry it (and its
  // bubble) across the reset below instead of wiping it.
  var carriedQuestion = debate.pendingQuestion;
  debate.topic = raw;
  debate.sourceContext = '';
  debate.sourceLabel = '';
  debate.round = 0;
  debate.transcript = [];
  debate.chatId = null;
  debate.stats = {};
  debate.evidenceCache = null;
  debate.pendingQuestion = carriedQuestion;
  debate.stopping = false;
  debate.runId += 1;
  var box = $('#transcript');
  if (box) box.innerHTML = '';
  if (ytId) {
    setTopicMeta('YouTube link detected — fetching its title and transcript…');
    var ctx = await fetchYouTubeContext(ytId);
    if (ctx.title) {
      debate.topic = ctx.title;
      debate.sourceLabel = 'YouTube: ' + ctx.title;
    }
    if (ctx.transcript) {
      debate.sourceContext = trimText(ctx.transcript, 3000);
      setTopicMeta('Using the video transcript as the debate source (' + debate.sourceLabel + ').');
    } else {
      setTopicMeta('No transcript found for that video — debating its title/topic instead (' + (debate.sourceLabel || raw) + ').');
    }
  } else {
    setTopicMeta('');
  }
  debate.running = true;
  debate.paused = false;
  addBubble({ speaker: 'system', text: 'Debate: ' + debate.topic + (debate.sourceLabel ? '  (' + debate.sourceLabel + ')' : '') });
  if (carriedQuestion) addBubble({ speaker: 'user', text: carriedQuestion });
  updateControlButtons();
  debateLoop();
}
function pauseDebate() {
  if (!debate.running || debate.paused) return;
  debate.paused = true;
  interruptGeneration();
  cancelSpeech();
  setActiveAvatar(null);
  updateControlButtons();
}
function resumeDebate() {
  if (!debate.running || !debate.paused) return;
  debate.paused = false;
  updateControlButtons();
}
function stopDebate() {
  pressNext();
  debate.stopping = true;
  debate.running = false;
  debate.paused = false;
  interruptGeneration();
  cancelSpeech();
  setActiveAvatar(null);
  updateControlButtons();
  debate.stopping = false;
}
function newDebate() {
  stopDebate();
  debate.topic = '';
  debate.sourceContext = '';
  debate.sourceLabel = '';
  debate.round = 0;
  debate.transcript = [];
  debate.chatId = null;
  debate.pendingQuestion = null;
  var box = $('#transcript');
  if (box) box.innerHTML = '<p class="empty" id="emptyNote">Enter a new topic above to start another debate.</p>';
  var input = $('#topicInput');
  if (input) { input.value = ''; input.focus(); }
  setTopicMeta('');
  saveState();
  updateControlButtons();
}
function continueDebate() {
  if (debate.running || !debate.topic) return;
  debate.running = true; debate.stopping = false; debate.paused = false;
  debate.round = Math.floor(debate.transcript.filter(function (e) { return e.speaker === 'left'; }).length);
  var sel = $('#roundsSelect');
  var extra = sel ? (parseInt(sel.value, 10) || 5) : 5;
  debate.maxRounds = debate.round + extra;
  updateControlButtons();
  debateLoop();
}
function exportDebate() {
  var lines = ['# Debate Arena transcript', '', 'Topic: ' + debate.topic,
    'Rounds: ' + debate.round + ' · Points per turn: ' + debate.pointsPerTurn,
    'Exported: ' + new Date().toISOString().slice(0, 10), quotaEstimate(), '', '---', ''];
  var sources = [];
  debate.transcript.forEach(function (e) {
    var who = PERSONAS[e.speaker] ? PERSONAS[e.speaker].label : e.speaker;
    lines.push('## ' + who, '', e.text, '');
    String(e.text).replace(/\[Source:\s*([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, function (m, t, u) {
      var line = '- ' + t.trim() + ' — ' + u;
      if (sources.indexOf(line) === -1) sources.push(line);
      return m;
    });
  });
  if (sources.length) lines.push('---', '', '## Sources cited', '', sources.join('\n'), '');
  var blob = new Blob([lines.join('\n')], { type: 'text/plain' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'debate-' + (debate.topic || 'arena').replace(/[^a-z0-9]+/gi,'-').slice(0,60) + '.txt';
  a.click();
}
function askQuestion(q) {
  q = (q || '').trim();
  if (!q) return;
  addBubble({ speaker: 'user', text: q });
  debate.pendingQuestion = q;
  if (!debate.running) {
    // No debate running: the question becomes the new topic.
    var input = $('#topicInput');
    if (input) input.value = q;
    startDebate();
  }
}
function updateControlButtons() {
  var p = $('#pauseBtn'), s = $('#stopBtn');
  if (p) {
    p.disabled = !debate.running;
    p.innerHTML = debate.paused ? '&#9654; Resume' : '&#9208; Pause';
  }
  if (s) s.disabled = !debate.running;
  var jb = $('#judgeBtn');
  if (jb) jb.disabled = debate.running || debate.judging || !hasJudgableDebate();
  var n = $('#nextBtn');
  if (n) {
    n.disabled = !debate.waitingNext;
    n.classList.toggle('pulse', !!debate.waitingNext);
    n.title = debate.waitingNext ? 'Next speaker' : 'Waiting for the fact-check to finish';
  }
}
function setTopicMeta(text) {
  var el = $('#topicMeta');
  if (el) el.textContent = text;
}

/* ---------------- text to speech (browser speech, no tokens) ---------------- */
/* One voice per avatar: distinct system voices when available, otherwise
   distinct pitch/rate on the default voice. Pausing cancels speech; the
   next bubble re-queues from the transcript. */
var ttsVoices = [];
function loadVoices() {
  try {
    if (typeof speechSynthesis !== 'undefined' && speechSynthesis.getVoices) {
      ttsVoices = speechSynthesis.getVoices().filter(function (v) { return (v.lang || '').indexOf('en') === 0; });
    }
  } catch (e) { ttsVoices = []; }
}
function pickVoice(speaker) {
  if (!ttsVoices.length) return null;
  var idx = speaker === 'left' ? 0 : speaker === 'right' ? 1 : 2;
  return ttsVoices[idx % ttsVoices.length] || null;
}
function speakText(text, speaker) {
  if (!voiceOn || typeof speechSynthesis === 'undefined' || !text) return;
  try {
    var spoken = String(text).replace(/\[Source: ([^\]]+)\]\([^)]*\)/g,'Source: $1').replace(/https?:\/\/\S+/g,'').replace(/[*#]/g,'');
    var u = new SpeechSynthesisUtterance(spoken);
    var v = pickVoice(speaker);
    if (v) u.voice = v;
    u.pitch = PERSONAS[speaker] ? PERSONAS[speaker].pitch : 1.0;
    u.rate = PERSONAS[speaker] ? PERSONAS[speaker].rate : 1.0;
    u.volume = volume;
    speechSynthesis.speak(u);
  } catch (e) {}
}
function cancelSpeech() {
  try {
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  } catch (e) {}
}

/* ---------------- YouTube: title + transcript, best effort ---------------- */
/* Title comes from YouTube's oEmbed endpoint (CORS-enabled). The transcript
   comes from the timedtext captions endpoint relayed through a CORS proxy;
   it works when the video has captions and fails quietly otherwise — the
   debate then falls back to the title/topic. */
async function fetchYouTubeContext(videoId) {
  var out = { title: null, transcript: null };
  try {
    var o = await fetch('https://www.youtube.com/oembed?url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + videoId) + '&format=json');
    if (o && o.ok) { var oj = await o.json(); if (oj && oj.title) out.title = oj.title; }
  } catch (e) {}
  try {
    var capUrl = 'https://www.youtube.com/api/timedtext?v=' + videoId + '&lang=en&fmt=json3';
    var r = await fetch('https://api.allorigins.win/raw?url=' + encodeURIComponent(capUrl));
    if (r && r.ok) {
      var cj = await r.json();
      var parts = ((cj && cj.events) || []).map(function (ev) {
        return ((ev.segs || []).map(function (s) { return s.utf8 || ''; }).join(''));
      }).filter(Boolean);
      var text = parts.join(' ').replace(/\s+/g, ' ').trim();
      if (text.length > 200) out.transcript = text;
    }
  } catch (e) {}
  return out;
}


/* ---------------- blind judge panel (round 7) ----------------
   ~30 diverse AI judges vote AFTER the exchange. No new API keys: the
   relay rotates existing Groq/Gemini models x personas x temperatures.
   Sides are anonymized Debater A/B (shuffled per debate) and every
   party/side label is scrubbed before anything leaves this page. */
function scrubBlindLabels(text) {
  return String(text || '')
    .replace(/\bprogressives?\b/gi, 'one-side')
    .replace(/\bconservatives?\b/gi, 'other-side')
    .replace(/\bdemocrats?\b/gi, 'Party-One').replace(/\bdemocratic\b/gi, 'Party-One')
    .replace(/\brepublicans?\b/gi, 'Party-Two')
    .replace(/\bleft-wing\b/gi, 'one-side').replace(/\bright-wing\b/gi, 'other-side')
    .replace(/\bLeft\b/g, '[side]').replace(/\bRight\b/g, '[side]')
    .replace(/\bleftist\b/gi, 'one-side').replace(/\brightist\b/gi, 'other-side');
}
function buildBlindTranscript(mapping) {
  var letterOf = {};
  letterOf[mapping.A] = 'A'; letterOf[mapping.B] = 'B';
  var lines = ['Topic: ' + scrubBlindLabels(debate.topic), ''];
  var lastLetter = null;
  var rejected = { A: 0, B: 0 };
  debate.transcript.forEach(function (e) {
    if (e.speaker === 'left' || e.speaker === 'right') {
      var letter = letterOf[e.speaker];
      lastLetter = letter;
      if (e.text.charAt(0) === '[') {
        rejected[letter] += 1;
        lines.push('[Debater ' + letter + ' turn rejected/lost: no verified source — that side lost that turn.]', '');
      } else {
        lines.push('Debater ' + letter + ':', scrubBlindLabels(e.text), '');
      }
    } else if (e.speaker === 'middle') {
      var audit = String(e.text).split('Sources checked:')[0].split('\n')
        .filter(function (l) { return /^(Claim:|Verdict:|Source grade:)/.test(l.trim()); }).join('\n');
      if (audit) lines.push('Fact-checker audit of Debater ' + (lastLetter || '?') + ':', scrubBlindLabels(audit), '');
    } else if (e.speaker === 'user') {
      lines.push('Audience question: ' + scrubBlindLabels(e.text), '');
    }
    // system + prior judge verdicts never reach the panel
  });
  if (rejected.A || rejected.B) {
    lines.push('NOTE: Debater A lost ' + rejected.A + ' turn(s) to rejection; Debater B lost ' + rejected.B + ' turn(s). Count a lost turn against that side.');
  }
  var out = lines.join('\n');
  if (out.length > 28000) out = out.slice(0, 28000) + '\n[transcript truncated for judging]';
  return { transcript: out, rejected: rejected };
}
function parseJudgeVote(v) {
  if (!v || typeof v !== 'object') return null;
  var winner = String(v.winner || '').trim().toUpperCase();
  if (['A', 'B', 'TIE'].indexOf(winner) === -1) return null;
  function side(x) {
    x = x || {};
    function c(n) { n = Number(n); return isFinite(n) ? Math.min(10, Math.max(1, Math.round(n * 10) / 10)) : 0; }
    return { evidence: c(x.evidence), rebuttal: c(x.rebuttal), honesty: c(x.honesty), clarity: c(x.clarity) };
  }
  var scores = { A: side(v.scores && v.scores.A), B: side(v.scores && v.scores.B) };
  if (!scores.A.evidence || !scores.B.evidence) return null;
  return { persona: String(v.persona || 'Judge'), category: String(v.category || 'Judge'),
    model: String(v.model || ''), winner: winner, scores: scores,
    reason: String(v.reason || '').replace(/\s+/g, ' ').slice(0, 300) };
}
function tallyJudgeVotes(judges) {
  var votes = { A: 0, B: 0, TIE: 0 };
  var sums = { A: { evidence: 0, rebuttal: 0, honesty: 0, clarity: 0 }, B: { evidence: 0, rebuttal: 0, honesty: 0, clarity: 0 } };
  var byCategory = {};
  judges.forEach(function (j) {
    votes[j.winner] += 1;
    ['A', 'B'].forEach(function (L) {
      ['evidence', 'rebuttal', 'honesty', 'clarity'].forEach(function (k) { sums[L][k] += j.scores[L][k]; });
    });
    var cat = byCategory[j.category] = byCategory[j.category] || { A: 0, B: 0, TIE: 0, total: 0 };
    cat[j.winner] += 1; cat.total += 1;
  });
  var n = Math.max(1, judges.length);
  var averages = { A: {}, B: {} };
  ['A', 'B'].forEach(function (L) {
    ['evidence', 'rebuttal', 'honesty', 'clarity'].forEach(function (k) {
      averages[L][k] = Math.round((sums[L][k] / n) * 10) / 10;
    });
    averages[L].overall = Math.round((averages[L].evidence + averages[L].rebuttal + averages[L].honesty + averages[L].clarity) / 4 * 10) / 10;
  });
  return { votes: votes, averages: averages, byCategory: byCategory, total: judges.length };
}
function sideName(mapping, letter) { return PERSONAS[mapping[letter]].label; }
function formatVerdictText(result, mapping, tally, rejected) {
  var aName = sideName(mapping, 'A'), bName = sideName(mapping, 'B');
  var winner = tally.votes.A > tally.votes.B ? aName : tally.votes.B > tally.votes.A ? bName : 'Tie';
  var lines = [
    'Blind judge panel verdict — ' + tally.total + ' of ' + result.panelSize + ' judges voted' +
      (result.dropped ? ' (' + result.dropped + ' dropped: timeout/rate-limit/unparseable)' : ''),
    'Vote: ' + aName + ' (Debater A) ' + tally.votes.A + ' – ' + tally.votes.B + ' ' + bName + ' (Debater B)' +
      (tally.votes.TIE ? ' · ' + tally.votes.TIE + ' tie' : ''),
    'Winner: ' + winner,
    'Blind mapping revealed after voting: Debater A = ' + aName + ', Debater B = ' + bName + '. Judges never saw side/party labels.',
    '',
    'Rubric averages (1–10):',
    '  Evidence:  ' + aName + ' ' + tally.averages.A.evidence + ' vs ' + bName + ' ' + tally.averages.B.evidence,
    '  Rebuttal:  ' + aName + ' ' + tally.averages.A.rebuttal + ' vs ' + bName + ' ' + tally.averages.B.rebuttal,
    '  Honesty:   ' + aName + ' ' + tally.averages.A.honesty + ' vs ' + bName + ' ' + tally.averages.B.honesty,
    '  Clarity:   ' + aName + ' ' + tally.averages.A.clarity + ' vs ' + bName + ' ' + tally.averages.B.clarity,
    '  Overall:   ' + aName + ' ' + tally.averages.A.overall + ' vs ' + bName + ' ' + tally.averages.B.overall,
    '',
    'By judge type:'
  ];
  Object.keys(tally.byCategory).forEach(function (cat) {
    var c = tally.byCategory[cat];
    lines.push('  ' + cat + ' (' + c.total + '): ' + aName + ' ' + c.A + ' – ' + c.B + ' ' + bName + (c.TIE ? ' · ' + c.TIE + ' tie' : ''));
  });
  if (rejected && (rejected.A || rejected.B)) {
    lines.push('', 'Rejected turns counted: ' + aName + ' lost ' + rejected.A + ', ' + bName + ' lost ' + rejected.B + '.');
  }
  lines.push('', 'Individual votes:');
  result.judges.forEach(function (j) {
    var voted = j.winner === 'TIE' ? 'Tie' : sideName(mapping, j.winner);
    lines.push('- ' + j.persona + (j.model ? ' (' + j.model + ')' : '') + ': voted ' + voted +
      ' — ' + j.reason +
      ' [A: E' + j.scores.A.evidence + ' R' + j.scores.A.rebuttal + ' H' + j.scores.A.honesty + ' C' + j.scores.A.clarity +
      ' · B: E' + j.scores.B.evidence + ' R' + j.scores.B.rebuttal + ' H' + j.scores.B.honesty + ' C' + j.scores.B.clarity + ']');
  });
  return lines.join('\n');
}
function renderEntry(div, entry) {
  var who = '<span class="who">' + esc(PERSONAS[entry.speaker] ? PERSONAS[entry.speaker].label : entry.speaker) + '</span>';
  if (entry.speaker !== 'judge' || !entry.verdict || !entry.verdict.judges) {
    div.innerHTML = who + richText(entry.text);
    return;
  }
  var v = entry.verdict, mapping = v.mapping, tally = v.tally;
  var aName = sideName(mapping, 'A'), bName = sideName(mapping, 'B');
  var head = entry.text.split('\nIndividual votes:')[0];
  var winnerName = tally.votes.A > tally.votes.B ? aName : tally.votes.B > tally.votes.A ? bName : 'Tie';
  var html = who + '<div class="verdict-winner">\u2696 Winner: ' + esc(winnerName) + ' (' + tally.votes.A + '\u2013' + tally.votes.B + ')</div>' +
    '<div class="verdict-head">' + esc(head) + '</div>';
  html += '<details class="verdict-votes"><summary>Individual votes (' + v.judges.length + ' judges)</summary>';
  v.judges.forEach(function (j) {
    var voted = j.winner === 'TIE' ? 'Tie' : sideName(mapping, j.winner);
    html += '<details class="verdict-judge"><summary>' + esc(j.persona) + ' — voted ' + esc(voted) + '</summary>' +
      '<div>' + esc(j.reason) + '<br><span class="verdict-scores">' + esc(j.category) + (j.model ? ' · ' + esc(j.model) : '') +
      ' · ' + aName + ': E' + j.scores.A.evidence + ' R' + j.scores.A.rebuttal + ' H' + j.scores.A.honesty + ' C' + j.scores.A.clarity +
      ' · ' + bName + ': E' + j.scores.B.evidence + ' R' + j.scores.B.rebuttal + ' H' + j.scores.B.honesty + ' C' + j.scores.B.clarity +
      '</span></div></details>';
  });
  html += '</details>';
  div.innerHTML = html;
}
async function cloudJudgePanel(payload, _retried) {
  var r = await fetchWithTimeout(CLOUD_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': CLOUD_KEY, 'Authorization': 'Bearer ' + (authSession ? authSession.access_token : CLOUD_KEY) },
    body: JSON.stringify(Object.assign({ mode: 'judge' }, payload))
  }, debateTimeout('judge', 240000), 'Judge panel');
  if (r && r.status === 401 && !_retried && await refreshSession()) return cloudJudgePanel(payload, true);
  var j = null;
  try { j = await r.json(); } catch (e) {}
  if (r.__clearTimeout) r.__clearTimeout();
  if (!r || !r.ok) throw new Error((j && j.error) || ('Judge panel server answered ' + (r ? r.status : 'nothing') + '.'));
  return j;
}
function hasJudgableDebate() {
  var l = debate.transcript.some(function (e) { return e.speaker === 'left' && e.text.charAt(0) !== '['; });
  var r = debate.transcript.some(function (e) { return e.speaker === 'right' && e.text.charAt(0) !== '['; });
  return l && r;
}
async function judgeDebate() {
  if (debate.judging || debate.running || !hasJudgableDebate()) return null;
  if (activeEngine !== 'cloud' || (!authSession && !(typeof window !== 'undefined' && window.__mockEngine))) {
    addBubble({ speaker: 'system', text: 'Blind judge panel needs the cloud engine and sign-in (judges run through the relay on existing Groq/Gemini keys — no new keys).' });
    return null;
  }
  debate.judging = true;
  updateControlButtons();
  var mapping = Math.random() < 0.5 ? { A: 'left', B: 'right' } : { A: 'right', B: 'left' };
  var blind = buildBlindTranscript(mapping);
  var panelSize = debate.judgePanelSize || 30;
  var box = $('#transcript');
  var div = null;
  if (box) {
    div = document.createElement('div');
    div.className = 'bubble judge streaming thinking-bubble';
    div.innerHTML = '<span class="who">Judge Panel</span><span class="thinking" id="judgeStatus">' +
      'Blind judge panel voting (' + panelSize + ' judges)\u2026 sides anonymized as Debater A/B</span>';
    var judgeStart = Date.now();
    var judgeTimer = (typeof setInterval !== 'undefined') ? setInterval(function () {
      var el = document.getElementById('judgeStatus');
      if (!el) { (typeof clearInterval !== 'undefined' && clearInterval(judgeTimer)); return; }
      el.textContent = 'Blind judge panel voting (' + panelSize + ' judges)\u2026 ' +
        Math.round((Date.now() - judgeStart) / 1000) + 's elapsed';
    }, 1000) : null;
    div.__judgeTimer = judgeTimer;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }
  debate.stats = debate.stats || {};
  debate.stats.judgeCalls = (debate.stats.judgeCalls || 0) + panelSize;
  try {
    var result = await cloudJudgePanel({ topic: scrubBlindLabels(debate.topic), transcript: blind.transcript, panelSize: panelSize });
    var judges = (result.judges || []).map(parseJudgeVote).filter(Boolean);
    if (judges.length < 3) throw new Error('Only ' + judges.length + ' valid judge votes came back (need at least 3).');
    result = { judges: judges, panelSize: result.panelSize || panelSize,
      dropped: (result.panelSize || panelSize) - judges.length };
    var tally = tallyJudgeVotes(judges);
    var text = formatVerdictText(result, mapping, tally, blind.rejected);
    if (div && div.__judgeTimer) (typeof clearInterval !== 'undefined' && clearInterval(div.__judgeTimer));
    if (div && div.remove) div.remove();
    var entry = { speaker: 'judge', text: text,
      verdict: { mapping: mapping, judges: judges, panelSize: result.panelSize, dropped: result.dropped, tally: tally, rejected: blind.rejected } };
    addBubble(entry); // saved into the chat transcript with the debate
    return entry;
  } catch (err) {
    if (div && div.__judgeTimer) (typeof clearInterval !== 'undefined' && clearInterval(div.__judgeTimer));
    if (div && div.remove) div.remove();
    addBubble({ speaker: 'system', text: 'Judge panel could not finish: ' + (err && err.message ? err.message : err) + ' No winner declared yet.' });
    if (box) {
      var retryDiv = document.createElement('div');
      retryDiv.className = 'bubble system judge-retry';
      retryDiv.innerHTML = '<span class="who">Judge Panel</span>' +
        '<button class="btn primary" id="judgeRetryBtn" type="button">Retry judging</button>';
      box.appendChild(retryDiv);
      box.scrollTop = box.scrollHeight;
      var rb = document.getElementById('judgeRetryBtn');
      if (rb) rb.addEventListener('click', function () { retryDiv.remove(); judgeDebate(); });
    }
    return null;
  } finally {
    debate.judging = false;
    updateControlButtons();
  }
}
function updateJudgeNote() {
  var el = $('#judgeNote');
  if (el) el.textContent = debate.judgePanelSize + ' judges = ' + debate.judgePanelSize + ' extra AI calls (existing keys)';
}

/* ---------------- persistence (transcript only; the model re-downloads from cache) ---------------- */
function saveState() {
  queueChatSave();
  try {
    localStorage.setItem(LS_STATE, JSON.stringify({
      topic: debate.topic, sourceContext: debate.sourceContext, sourceLabel: debate.sourceLabel,
      transcript: debate.transcript.slice(-60), modelId: currentModelId
    }));
  } catch (e) {}
}
function restoreState() {
  var raw = null;
  try { raw = localStorage.getItem(LS_STATE); } catch (e) {}
  if (!raw) return;
  var saved = null;
  try { saved = JSON.parse(raw); } catch (e) {}
  if (!saved || !Array.isArray(saved.transcript) || !saved.transcript.length) return;
  debate.topic = saved.topic || '';
  debate.sourceContext = saved.sourceContext || '';
  debate.sourceLabel = saved.sourceLabel || '';
  debate.transcript = saved.transcript;
  if (saved.modelId) currentModelId = saved.modelId;
  var box = $('#transcript');
  if (!box) return;
  box.innerHTML = '';
  debate.transcript.forEach(function (e) {
    var div = document.createElement('div');
    div.className = 'bubble ' + e.speaker;
    renderEntry(div, e);
    box.appendChild(div);
  });
  var input = $('#topicInput');
  if (input && debate.topic) input.value = debate.topic;
}

/* ---------------- init ---------------- */
function init() {
  loadVoices();
  if (typeof speechSynthesis !== 'undefined' && speechSynthesis.addEventListener) {
    speechSynthesis.addEventListener('voiceschanged', loadVoices);
  }
  var sel = $('#modelSelect');
  if (sel) {
    MODEL_OPTIONS.forEach(function (m) {
      var o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.label;
      if (m.id === currentModelId) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', function () { currentModelId = sel.value; });
  }
  var gpu = $('#gpuNote');
  if (gpu) {
    if (typeof navigator !== 'undefined' && navigator.gpu) {
      gpu.textContent = 'WebGPU detected — this browser can run the model locally.';
    } else {
      gpu.textContent = 'WebGPU was not detected in this browser. The model needs WebGPU — use Chrome or Edge on desktop, or a recent Android Chrome. (Safari support is still rolling out.)';
      gpu.classList.add('warn');
    }
  }
  var loadBtn = $('#loadBtn');
  if (loadBtn) loadBtn.addEventListener('click', function () { loadModel(currentModelId); });
  var startBtn = $('#startBtn');
  if (startBtn) startBtn.addEventListener('click', startDebate);
  var topicInput = $('#topicInput');
  if (topicInput) topicInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') startDebate(); });
  var pauseBtn = $('#pauseBtn');
  if (pauseBtn) pauseBtn.addEventListener('click', function () { if (debate.paused) resumeDebate(); else pauseDebate(); });
  var stopBtn = $('#stopBtn');
  if (stopBtn) stopBtn.addEventListener('click', stopDebate);
  var newBtn = $('#newBtn');
  if (newBtn) newBtn.addEventListener('click', newDebate);
  var voiceToggle = $('#voiceToggle');
  if (voiceToggle) voiceToggle.addEventListener('change', function () {
    voiceOn = voiceToggle.checked;
    if (!voiceOn) cancelSpeech();
  });
  var vol = $('#volumeSlider');
  if (vol) vol.addEventListener('input', function () { volume = vol.value / 100; });
  var rounds = $('#roundsSelect');
  if (rounds) { try { var sr = localStorage.getItem('debate-arena-rounds'); if (sr) { rounds.value = sr; debate.maxRounds = parseInt(sr,10)||5; } } catch(e) {}
    rounds.addEventListener('change', function () { debate.maxRounds = parseInt(rounds.value, 10) || 5; try { localStorage.setItem('debate-arena-rounds', rounds.value); } catch(e) {} }); }
  var points = $('#pointsSelect');
  if (points) { try { var savedPoints = localStorage.getItem('debate-arena-points'); if (savedPoints) { points.value = savedPoints; debate.pointsPerTurn = parseInt(savedPoints,10)||1; } } catch(e) {}
    points.addEventListener('change', function () { debate.pointsPerTurn = parseInt(points.value, 10) || 1; try { localStorage.setItem('debate-arena-points', points.value); } catch(e) {} }); }
  var nextBtn = $('#nextBtn');
  if (nextBtn) nextBtn.addEventListener('click', pressNext);
  var pwBtn = $('#passwordBtn');
  if (pwBtn) pwBtn.addEventListener('click', signInPassword);
  var magicBtn = $('#magicBtn');
  if (magicBtn) magicBtn.addEventListener('click', sendMagicLink);
  var revokeBtn = $('#revokeBtn');
  if (revokeBtn) revokeBtn.addEventListener('click', revokeOtherSessions);
  var judgeBtn = $('#judgeBtn');
  if (judgeBtn) judgeBtn.addEventListener('click', judgeDebate);
  var judgesSel = $('#judgesSelect');
  if (judgesSel) { try { var sj = localStorage.getItem('debate-arena-judges'); if (sj && [7,15,30].indexOf(parseInt(sj,10)) !== -1) { judgesSel.value = sj; debate.judgePanelSize = parseInt(sj,10); } } catch(e) {}
    judgesSel.addEventListener('change', function () { debate.judgePanelSize = parseInt(judgesSel.value, 10) || 30; try { localStorage.setItem('debate-arena-judges', judgesSel.value); } catch(e) {} updateJudgeNote(); }); }
  updateJudgeNote();
  var exportBtn = $('#exportBtn');
  if (exportBtn) exportBtn.addEventListener('click', exportDebate);
  var continueBtn = $('#continueBtn');
  if (continueBtn) continueBtn.addEventListener('click', continueDebate);
  var signOutBtn = $('#signOutBtn');
  if (signOutBtn) signOutBtn.addEventListener('click', signOut);
  captureAuthFromUrl();
  applyAuthGate();
  var askBtn = $('#askBtn');
  var askInput = $('#askInput');
  if (askBtn) askBtn.addEventListener('click', function () { askQuestion(askInput ? askInput.value : ''); if (askInput) askInput.value = ''; });
  if (askInput) askInput.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') { askQuestion(askInput.value); askInput.value = ''; }
  });
  try {
    var savedUrl = localStorage.getItem(LS_OLLAMA_URL);
    var savedModel = localStorage.getItem(LS_OLLAMA_MODEL);
    if (savedUrl) ollamaUrl = savedUrl;
    if (savedModel) ollamaModel = savedModel;
  } catch (e) {}
  var urlInput = $('#ollamaUrl');
  if (urlInput) urlInput.value = ollamaUrl;
  var engineCloudBtn = $('#engineCloudBtn');
  if (engineCloudBtn) engineCloudBtn.addEventListener('click', function () { setEngine('cloud'); });
  var engineBrowserBtn = $('#engineBrowserBtn');
  if (engineBrowserBtn) engineBrowserBtn.addEventListener('click', function () { setEngine('browser'); });
  var engineOllamaBtn = $('#engineOllamaBtn');
  if (engineOllamaBtn) engineOllamaBtn.addEventListener('click', function () { setEngine('ollama'); });
  var ollamaConnectBtn = $('#ollamaConnectBtn');
  if (ollamaConnectBtn) ollamaConnectBtn.addEventListener('click', connectOllama);
  var ollamaModelSelect = $('#ollamaModelSelect');
  if (ollamaModelSelect) ollamaModelSelect.addEventListener('change', function () {
    ollamaModel = ollamaModelSelect.value;
    try { localStorage.setItem(LS_OLLAMA_MODEL, ollamaModel); } catch (e) {}
    setOllamaStatus('Debating with ' + ollamaModel + '.', true);
  });
  restoreState();
  setEngine(activeEngine);
  updateStartButton();
  updateControlButtons();
  autoDetectOllama();
}
if (typeof document !== 'undefined' && document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else if (typeof document !== 'undefined') {
  init();
}
/* Test hook: pure helpers + state for the node harness. */
if (typeof window !== 'undefined') {
  window.DebateArena = {
    PERSONAS: PERSONAS, MODEL_OPTIONS: MODEL_OPTIONS, DEFAULT_MODEL_ID: DEFAULT_MODEL_ID,
    parseYouTubeId: parseYouTubeId, buildHistoryMessages: buildHistoryMessages,
    debate: debate, loadModel: loadModel, startDebate: startDebate,
    pauseDebate: pauseDebate, resumeDebate: resumeDebate, stopDebate: stopDebate,
    askQuestion: askQuestion, speakTurn: speakTurn, auditTurn: auditTurn, fetchEvidence: fetchEvidence, evidenceScore: evidenceScore, richText: richText, cleanAudit: cleanAudit, continueDebate: continueDebate, debateLoop: debateLoop, countPoints: countPoints, trimToPoints: trimToPoints, inventedActNames: inventedActNames, unsupportedNumbers: unsupportedNumbers, cleanTurnText: cleanTurnText, stripInventedActs: stripInventedActs, isAgreementOnly: isAgreementOnly, filterAuditClaims: filterAuditClaims, hasTruncatedCitation: hasTruncatedCitation, lastTurnRejected: lastTurnRejected,
    chatComplete: chatComplete, fetchWithTimeout: fetchWithTimeout, duplicatePointIssue: duplicatePointIssue,
    scrubBlindLabels: scrubBlindLabels, buildBlindTranscript: buildBlindTranscript, parseJudgeVote: parseJudgeVote,
    tallyJudgeVotes: tallyJudgeVotes, formatVerdictText: formatVerdictText, judgeDebate: judgeDebate,
    hasJudgableDebate: hasJudgableDebate, renderEntry: renderEntry, argumentsAlreadyMade: argumentsAlreadyMade, turnOverlap: turnOverlap, loadedTerm: loadedTerm, definesTerm: definesTerm, stanceViolations: stanceViolations, quotaEstimate: quotaEstimate, prefetchEvidence: prefetchEvidence, thinkingLabel: thinkingLabel, setBubbleThinking: setBubbleThinking, cloudEngine: cloudEngine, cloudFactCheck: cloudFactCheck,
    setEngine: setEngine, connectOllama: connectOllama, probeOllama: probeOllama, pressNext: pressNext,
    autoDetectOllama: autoDetectOllama, engineReady: engineReady,
    get modelReady() { return modelReady; },
    get activeEngine() { return activeEngine; },
    get ollamaModels() { return ollamaModels; },
    get ollamaModel() { return ollamaModel; }
  };
}

/* ---------------- private: Supabase auth + saved chats ---------------- */
/* The site is Joseph's alone: magic-link sign-in, chats saved per-user in
   Supabase (debate_chats, RLS), and the cloud relay rejects anonymous calls.
   The publishable key below is public by design; the Groq key is not here. */
var SB_URL = 'https://xwekulsnfarjibawqqih.supabase.co';
var LS_AUTH = 'debate-arena-auth';
var authSession = null;
try { authSession = JSON.parse(localStorage.getItem(LS_AUTH) || 'null'); } catch (e) {}
async function refreshSession() {
  if (!authSession || !authSession.refresh_token) return false;
  try {
    var r = await fetch(SB_URL + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { 'apikey': CLOUD_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: authSession.refresh_token })
    });
    if (!r.ok) return false;
    var j = await r.json();
    if (!j.access_token) return false;
    authSession = { access_token: j.access_token, refresh_token: j.refresh_token || authSession.refresh_token,
      user: j.user ? { email: j.user.email, id: j.user.id } : authSession.user };
    try { localStorage.setItem(LS_AUTH, JSON.stringify(authSession)); } catch (e) {}
    return true;
  } catch (e) { return false; }
}
function authHeaders() {
  return { 'apikey': CLOUD_KEY, 'Authorization': 'Bearer ' + (authSession ? authSession.access_token : CLOUD_KEY), 'Content-Type': 'application/json' };
}
function setAuthStatus(t) { var el = $('#authStatus'); if (el) el.textContent = t; }
function applyAuthGate() {
  var signedIn = !!(authSession && authSession.access_token) || (typeof window !== 'undefined' && window.__mockEngine);
  var gate = $('#authGate'); if (gate) gate.hidden = signedIn;
  var bar = $('#authBar'); if (bar) bar.hidden = !signedIn;
  if (!signedIn) { var cl = $('#chatList'); if (cl) cl.innerHTML = '<p class="note">Sign in to see saved debates.</p>'; }
  var who = $('#authWho');
  if (who) who.textContent = authSession && authSession.user ? authSession.user.email : '';
  if (signedIn) loadChatList();
  updateStartButton();
}
async function sendMagicLink() {
  var input = $('#authEmail');
  var email = input ? input.value.trim() : '';
  if (!email) { setAuthStatus('Type your email first.'); return; }
  setAuthStatus('Sending sign-in link…');
  try {
    var r = await fetch(SB_URL + '/auth/v1/otp?redirect_to=' + encodeURIComponent(location.href.split('#')[0]), {
      method: 'POST', headers: { 'apikey': CLOUD_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, create_user: false })
    });
    setAuthStatus(r.ok ? 'Link sent — open it on this device to sign in.' : 'Could not send link (' + r.status + '). Is that the email on your Supabase account?');
  } catch (e) { setAuthStatus('Network error sending link.'); }
}
function captureAuthFromUrl() {
  if (typeof location === 'undefined' || !location.hash) return;
  var h = new URLSearchParams(location.hash.slice(1));
  var at = h.get('access_token');
  if (!at) return;
  authSession = { access_token: at, refresh_token: h.get('refresh_token'), user: null };
  try { localStorage.setItem(LS_AUTH, JSON.stringify(authSession)); } catch (e) {}
  history.replaceState(null, '', location.pathname + location.search);
  fetch(SB_URL + '/auth/v1/user', { headers: authHeaders() }).then(function (r) { return r.json(); }).then(function (u) {
    if (u && u.email) { authSession.user = { email: u.email, id: u.id }; try { localStorage.setItem(LS_AUTH, JSON.stringify(authSession)); } catch (e) {} }
    applyAuthGate();
  }).catch(function () { applyAuthGate(); });
}
async function signInPassword() {
  var email = ($('#authEmail') || {}).value || '';
  var pw = ($('#authPassword') || {}).value || '';
  email = email.trim();
  if (!email || !pw) { setAuthStatus('Type your email and password.'); return; }
  setAuthStatus('Signing in…');
  try {
    var r = await fetch(SB_URL + '/auth/v1/token?grant_type=password', {
      method: 'POST', headers: { 'apikey': CLOUD_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: pw })
    });
    var j = await r.json();
    if (!r.ok || !j.access_token) { setAuthStatus('Sign-in failed — check email/password (same account as Bulk Finder).'); return; }
    authSession = { access_token: j.access_token, refresh_token: j.refresh_token, user: j.user ? { email: j.user.email, id: j.user.id } : null };
    try { localStorage.setItem(LS_AUTH, JSON.stringify(authSession)); } catch (e) {}
    setAuthStatus('');
    applyAuthGate();
  } catch (e) { setAuthStatus('Network error signing in.'); }
}
async function revokeOtherSessions() {
  if (!authSession) return;
  try {
    await fetch(SB_URL + '/auth/v1/logout?scope=others', { method: 'POST', headers: authHeaders() });
    setAuthStatus('Other sessions revoked. This device stays signed in.');
  } catch (e) { setAuthStatus('Could not revoke other sessions.'); }
}
function signOut() {
  if (authSession) { try { fetch(SB_URL + '/auth/v1/logout?scope=local', { method: 'POST', headers: authHeaders() }); } catch (e) {} }
  authSession = null;
  try { localStorage.removeItem(LS_AUTH); } catch (e) {}
  applyAuthGate();
}
/* Saved chats: left sidebar list, click to reopen, debate continues from it. */
var chatSaveTimer = null;
function queueChatSave() {
  if (!authSession || !debate.topic || !debate.transcript.length) return;
  if (chatSaveTimer) clearTimeout(chatSaveTimer);
  chatSaveTimer = setTimeout(saveChat, 800);
}
var chatSaving = false;
async function saveChat() {
  if (!authSession || chatSaving) { if (authSession) queueChatSave(); return; }
  chatSaving = true;
  var payload = { title: trimText(debate.topic, 80), topic: debate.topic, transcript: debate.transcript, updated_at: new Date().toISOString() };
  try {
    if (debate.chatId) {
      await fetch(SB_URL + '/rest/v1/debate_chats?id=eq.' + debate.chatId, { method: 'PATCH', headers: authHeaders(), body: JSON.stringify(payload) });
    } else {
      var r = await fetch(SB_URL + '/rest/v1/debate_chats', {
        method: 'POST',
        headers: Object.assign({ 'Prefer': 'return=representation' }, authHeaders()),
        body: JSON.stringify(payload)
      });
      var rows = await r.json();
      if (rows && rows[0]) debate.chatId = rows[0].id;
    }
    loadChatList();
  } catch (e) {} finally { chatSaving = false; }
}
async function loadChatList(_retried) {
  var list = $('#chatList');
  if (!list || !authSession) return;
  try {
    var r = await fetch(SB_URL + '/rest/v1/debate_chats?select=id,title,updated_at&order=updated_at.desc&limit=50', { headers: authHeaders() });
    if (r.status === 401 && !_retried && await refreshSession()) return loadChatList(true);
    if (!r.ok) { list.innerHTML = '<p class="note">Saved debates could not load (' + r.status + ') — sign in again if this persists.</p>'; return; }
    var rows = await r.json();
    if (!Array.isArray(rows)) { list.innerHTML = '<p class="note">Saved debates could not load — sign in again if this persists.</p>'; return; }
    list.innerHTML = '';
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      var wrap = document.createElement('div');
      wrap.className = 'chat-row';
      var b = document.createElement('button');
      b.className = 'chat-item' + (row.id === debate.chatId ? ' active' : '');
      b.textContent = row.title || 'Untitled debate';
      b.addEventListener('click', function () { openChat(row.id); });
      var x = document.createElement('button');
      x.className = 'chat-delete';
      x.textContent = '\u00d7';
      x.title = 'Delete this saved debate';
      x.addEventListener('click', function (ev) { ev.stopPropagation(); deleteChat(row.id, row.title); });
      wrap.appendChild(b);
      wrap.appendChild(x);
      list.appendChild(wrap);
    });
    if (!rows || !rows.length) list.innerHTML = '<p class="note">No saved debates yet.</p>';
  } catch (e) {}
}
async function deleteChat(id, title) {
  if (!authSession) return;
  if (typeof confirm !== 'undefined' && !confirm('Delete saved debate "' + (title || 'Untitled') + '"?')) return;
  try {
    await fetch(SB_URL + '/rest/v1/debate_chats?id=eq.' + id, { method: 'DELETE', headers: authHeaders() });
    if (debate.chatId === id) debate.chatId = null;
    loadChatList();
  } catch (e) {}
}
async function openChat(id) {
  if (!authSession) return;
  stopDebate();
  try {
    var r = await fetch(SB_URL + '/rest/v1/debate_chats?id=eq.' + id + '&select=*', { headers: authHeaders() });
    var rows = await r.json();
    if (!rows || !rows[0]) return;
    debate.chatId = rows[0].id;
    debate.topic = rows[0].topic || rows[0].title || '';
    debate.transcript = rows[0].transcript || [];
    debate.sourceContext = ''; debate.sourceLabel = ''; debate.pendingQuestion = null;
    debate.round = 0;
    var input = $('#topicInput'); if (input) input.value = debate.topic;
    var box = $('#transcript');
    if (box) {
      box.innerHTML = '';
      debate.transcript.forEach(function (e) {
        var div = document.createElement('div');
        div.className = 'bubble ' + e.speaker;
        renderEntry(div, e);
        box.appendChild(div);
      });
    }
    loadChatList();
    updateControlButtons();
  } catch (e) {}
}
/* Fact-check with real web lookups: the Edge Function searches the web for
   the statement's claims, then the model grades against what it found. */
async function cloudFactCheck(speaker, statement, onToken, _retried, _retried5xx) {
  var r;
  try {
    r = await fetchWithTimeout(CLOUD_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': CLOUD_KEY, 'Authorization': 'Bearer ' + (authSession ? authSession.access_token : CLOUD_KEY) },
      body: JSON.stringify({ mode: 'factcheck', speaker: PERSONAS[speaker].label, statement: statement, topic: debate.topic })
    }, debateTimeout('audit', 60000), 'Fact-check');
  } catch (e) {
    if (!_retried5xx) {
      await new Promise(function (res) { setTimeout(res, 1500); });
      return cloudFactCheck(speaker, statement, onToken, _retried, true);
    }
    throw e;
  }
  if (r && r.status === 401 && !_retried && await refreshSession()) return cloudFactCheck(speaker, statement, onToken, true, _retried5xx);
  if (r && r.status >= 500 && !_retried5xx) {
    await new Promise(function (res) { setTimeout(res, 1500); });
    return cloudFactCheck(speaker, statement, onToken, _retried, true);
  }
  if (!r || !r.ok) {
    var detail = '';
    try { var ej = await r.json(); detail = ej && ej.error ? ' ' + ej.error : ''; } catch (e) {}
    throw new Error('Fact-check server answered ' + (r ? r.status : 'nothing') + '.' + detail);
  }
  var out = '';
  var push = function (t) {
      // Gemini's stream sends cumulative text; Groq sends deltas. Handle both.
      if (t.length > out.length && t.indexOf(out) === 0) out = t;
      else if (out.indexOf(t) === -1 || t.length > 40) out += t;
      if (onToken) onToken(out);
    };
  var readLine = function (line) {
    line = line.trim();
    if (!line || line.indexOf('data:') !== 0) return;
    var data = line.slice(5).trim();
    if (data === '[DONE]') return;
    try { var j = JSON.parse(data); var c = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content; if (c) push(c); } catch (e) {}
  };
  try {
    if (r.body && r.body.getReader) {
      var reader = r.body.getReader(); var dec = new TextDecoder(); var buf = '';
      while (true) { var chunk = await reader.read(); if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true });
        var parts = buf.split('\n'); buf = parts.pop(); parts.forEach(readLine); }
      if (buf) readLine(buf);
    } else if (r.text) { (await r.text()).split('\n').forEach(readLine); }
  } catch (e) {
    if (r.__timedOut && r.__timedOut()) { var err = new Error('Fact-check timed out after ' + Math.round(r.__timeoutMs / 1000) + 's mid-stream — connection dropped.'); err.isTimeout = true; throw err; }
    throw e;
  } finally { if (r.__clearTimeout) r.__clearTimeout(); }
  return out.trim();
}
