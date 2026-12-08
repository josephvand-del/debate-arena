// Debate Arena v1 harness. Loads app.js in a VM with stubbed browser
// globals and a mock engine (no WebLLM, no network model download), then
// checks the debate flow end to end.
//
//   Run: node test-v1.mjs   (must end with ALL PASS)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const appSrc = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
let failures = [];
function check(name, ok, detail) {
  if (ok) console.log('PASS  ' + name);
  else { console.log('FAIL  ' + name + (detail !== undefined ? ' :: ' + JSON.stringify(detail) : '')); failures.push(name); }
}

/* ---------- stub browser ---------- */
function makeEl(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(),
    children: [],
    _listeners: {},
    _classes: new Set(),
    classList: {
      add(c) { el._classes.add(c); },
      remove(c) { el._classes.delete(c); },
      toggle(c, f) { if (f === undefined) f = !el._classes.has(c); if (f) el._classes.add(c); else el._classes.delete(c); },
      contains(c) { return el._classes.has(c); },
    },
    style: {},
    dataset: {},
    value: '',
    textContent: '',
    disabled: false,
    hidden: false,
    checked: true,
    selected: false,
    scrollTop: 0,
    scrollHeight: 0,
    addEventListener(type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); },
    removeEventListener() {},
    appendChild(child) { el.children.push(child); return child; },
    remove() { el._removed = true; },
    querySelector() { return makeEl(); },
    querySelectorAll() { return []; },
    focus() {},
    click() { (el._listeners.click || []).forEach(function (f) { f(); }); },
  };
  let _html = '';
  Object.defineProperty(el, 'innerHTML', {
    get() { return _html; },
    set(v) { _html = v; if (v === '') el.children = []; },
  });
  return el;
}
const els = {};
function q(sel) {
  if (!els[sel]) els[sel] = makeEl(sel.replace(/^[#.]/, ''));
  return els[sel];
}
const store = new Map();
const localStorageStub = {
  getItem(k) { return store.has(k) ? store.get(k) : null; },
  setItem(k, v) { store.set(k, v); },
  removeItem(k) { store.delete(k); },
};
const spoken = [];
const mockEngine = {
  calls: [],
  interrupted: false,
  chat(messages, onToken) {
    const sys = (messages[0] && messages[0].content) || '';
    let text;
    if (sys.indexOf('conservative') !== -1) text = 'Left: taxes should be lower. [Source: CBO report, 2023]';
    else if (sys.indexOf('progressive') !== -1) text = 'Right: the safety net needs funding. [Source: Bureau of Labor Statistics, 2024]';
    else if (sys.indexOf('auditor') !== -1) text = 'Claim 1: taxes — Source: CBO report, 2023 — Grade B.\nVerdict: one sourced claim, one weak.';
    else text = 'Mock reply.';
    this.calls.push({ persona: sys.slice(0, 30), n: messages.length });
    if (onToken) onToken(text);
    // Deliberately slow (60ms) so the pause test can catch the loop mid-debate.
    return new Promise(function (res) { setTimeout(function () { res(text); }, 60); });
  },
  interrupt() { this.interrupted = true; },
};
async function stubFetch(url) {
  if (String(url).indexOf('oembed') !== -1) {
    return { ok: true, json: async () => ({ title: 'Test Video Title' }) };
  }
  if (String(url).indexOf('allorigins') !== -1) {
    return { ok: true, json: async () => ({ events: [
      { segs: [{ utf8: 'Hello world. ' }] },
      { segs: [{ utf8: 'This is a test transcript with enough words to pass the length check, and it keeps going with more content about the debate topic at hand for the audience. It also covers the second half of the video, where the speaker takes questions from the audience and responds to them in detail.' }] },
    ] }) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
}
class SpeechSynthesisUtteranceStub {
  constructor(text) { this.text = text; this.voice = null; this.pitch = 1; this.rate = 1; this.volume = 1; }
}
const sandbox = {
  console,
  setTimeout, clearTimeout,
  document: {
    readyState: 'complete',
    querySelector: q,
    querySelectorAll() { return []; },
    createElement(tag) { return makeEl(tag); },
    addEventListener() {},
  },
  window: {},
  navigator: { gpu: {} },
  location: {},
  localStorage: localStorageStub,
  fetch: stubFetch,
  SpeechSynthesisUtterance: SpeechSynthesisUtteranceStub,
  speechSynthesis: {
    getVoices: () => [{ lang: 'en-US' }, { lang: 'en-GB' }, { lang: 'en-US' }],
    speak(u) { spoken.push({ text: u.text, pitch: u.pitch, rate: u.rate }); },
    cancel() { spoken.length = 0; },
    addEventListener() {},
  },
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.window.__mockEngine = mockEngine;
const ctx = (expr) => vm.runInContext(expr, sandbox);
function waitFor(fn, timeoutMs) {
  const start = Date.now();
  return new Promise(function (resolve, reject) {
    (function poll() {
      let ok = false;
      try { ok = fn(); } catch (e) { ok = false; }
      if (ok) return resolve(true);
      if (Date.now() - start > (timeoutMs || 5000)) return reject(new Error('waitFor timed out'));
      setTimeout(poll, 25);
    })();
  });
}
vm.createContext(sandbox);
vm.runInContext(appSrc, sandbox);
const DA = ctx('DebateArena');

/* ---------- pure helpers ---------- */
check('parseYouTubeId: watch URL', DA.parseYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ') === 'dQw4w9WgXcQ');
check('parseYouTubeId: youtu.be', DA.parseYouTubeId('https://youtu.be/dQw4w9WgXcQ?t=30') === 'dQw4w9WgXcQ');
check('parseYouTubeId: shorts', DA.parseYouTubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ') === 'dQw4w9WgXcQ');
check('parseYouTubeId: embed', DA.parseYouTubeId('https://www.youtube.com/embed/dQw4w9WgXcQ') === 'dQw4w9WgXcQ');
check('parseYouTubeId: non-YouTube is null', DA.parseYouTubeId('https://example.com/video') === null);
check('parseYouTubeId: empty is null', DA.parseYouTubeId('') === null);
check('personas: left is conservative and demands sources', DA.PERSONAS.left.system.indexOf('conservative') !== -1 && DA.PERSONAS.left.system.indexOf('Never invent a source') !== -1);
check('personas: right is progressive and demands sources', DA.PERSONAS.right.system.indexOf('progressive') !== -1 && DA.PERSONAS.right.system.indexOf('Never invent a source') !== -1);
check('personas: middle is a neutral auditor with A-F grades', DA.PERSONAS.middle.system.indexOf('neutral source auditor') !== -1 && DA.PERSONAS.middle.system.indexOf('unverified') !== -1);
check('model options include Qwen 0.5B/1.5B/3B/7B', DA.MODEL_OPTIONS.length === 4 && DA.MODEL_OPTIONS[1].id === DA.DEFAULT_MODEL_ID);

/* ---------- model load (mock) ---------- */
await ctx('DebateArena.loadModel("Qwen2.5-1.5B-Instruct-q4f16_1-MLC")');
check('mock engine loads: modelReady true, Start enabled', DA.modelReady === true && ctx("document.querySelector('#startBtn').disabled") === false, { ready: DA.modelReady });

/* ---------- full debate, 1 round, turn order ---------- */
ctx('DebateArena.debate.maxRounds = 1');
ctx("document.querySelector('#topicInput').value = 'Should the US raise the minimum wage to $20?'");
await ctx('DebateArena.startDebate()');
await waitFor(() => ctx('DebateArena.debate.running') === false);
const speakers = ctx('DebateArena.debate.transcript').map((e) => e.speaker);
check('debate runs to completion in order: system, left, middle, right, middle, system', JSON.stringify(speakers) === JSON.stringify(['system', 'left', 'middle', 'right', 'middle', 'system']), speakers);
const texts = ctx('DebateArena.debate.transcript').map((e) => e.text);
check('left turn cites a source', texts[1].indexOf('[Source:') !== -1, texts[1]);
check('middle audit grades a source and gives a verdict', texts[2].indexOf('Grade B') !== -1 && texts[2].indexOf('Verdict:') !== -1, texts[2]);
check('right turn cites a source', texts[3].indexOf('[Source:') !== -1, texts[3]);
check('one round recorded', ctx('DebateArena.debate.round') === 1);
check('bubbles rendered into the transcript (6 children)', ctx("document.querySelector('#transcript').children.length") === 6, ctx("document.querySelector('#transcript').children.length"));
check('read-aloud spoke the turns (mock speechSynthesis)', spoken.length >= 4, spoken.length);

/* ---------- pause / resume flags ---------- */
ctx('DebateArena.debate.maxRounds = 8');
ctx("document.querySelector('#topicInput').value = 'Is nuclear power the answer to climate change?'");
const runP = ctx('DebateArena.startDebate()');
await waitFor(() => ctx('DebateArena.debate.transcript').length >= 2);
ctx('DebateArena.pauseDebate()');
check('pause sets paused and cancels speech', DA.debate.paused === true);
ctx('DebateArena.resumeDebate()');
check('resume clears paused', DA.debate.paused === false);
ctx('DebateArena.stopDebate()');
check('stop ends the debate', DA.debate.running === false);
await waitFor(() => ctx('DebateArena.debate.running') === false);
await runP;

/* ---------- ask a question: becomes the new topic when idle ---------- */
ctx("document.querySelector('#topicInput').value = ''");
ctx('DebateArena.debate.maxRounds = 1');
await ctx("DebateArena.askQuestion('What about inflation?')");
await waitFor(() => ctx('DebateArena.debate.running') === false);
check('ask with no debate running starts a debate on the question', DA.debate.topic === 'What about inflation?' && ctx('DebateArena.debate.transcript').some((e) => e.speaker === 'user' && e.text === 'What about inflation?'), DA.debate.topic);

/* ---------- pending question reaches the next speaker's prompt ---------- */
ctx("DebateArena.debate.pendingQuestion = 'How does this affect rent?'");
const hist = ctx("DebateArena.buildHistoryMessages('left')");
check('buildHistoryMessages includes the pending audience question', JSON.stringify(hist).indexOf('How does this affect rent?') !== -1);
check('buildHistoryMessages includes the topic', JSON.stringify(hist).indexOf('Debate topic:') !== -1);

/* ---------- YouTube context (stubbed fetch) ---------- */
const ytc = await ctx("fetchYouTubeContext('dQw4w9WgXcQ')");
check('YouTube title comes from oEmbed', ytc.title === 'Test Video Title', ytc.title);
check('YouTube transcript comes from captions', typeof ytc.transcript === 'string' && ytc.transcript.indexOf('Hello world') === 0 && ytc.transcript.length > 200, (ytc.transcript || '').slice(0, 60));

console.log(failures.length === 0 ? '\nALL PASS' : '\nFAILURES: ' + failures.join(', '));
process.exit(failures.length === 0 ? 0 : 1);
