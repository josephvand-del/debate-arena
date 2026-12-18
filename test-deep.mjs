// Simulated-debate harness from Dec 17 real failure transcripts.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const src = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
let failures = [];
const check = (n, ok, d) => { console.log((ok?'PASS  ':'FAIL  ')+n+(ok?'':' :: '+JSON.stringify(d))); if(!ok) failures.push(n); };
// static guards
check('no undefined relay constants', !/RELAY_URL|SB_KEY/.test(src));
check('evidence fetch + one variant refetch max', (src.match(/await fetchEvidence/g)||[]).length === 2);
check('exact points enforced', src.includes('pointCount !== debate.pointsPerTurn') && src.includes('trimToPoints'));
const relay = readFileSync(new URL('./supabase/functions/debate/index.ts', import.meta.url), 'utf8');
check('relay token cap >= client ask (2000)', relay.includes('Math.min(2000'));
check('auditor single-model (consistency)', relay.includes('geminiStream(auditMessages'));
check('parallel claim searches', relay.includes('Promise.all(queries.map'));
// richText behaviour via VM
function makeEl(){ const el={children:[],_l:{},style:{},dataset:{},value:'',textContent:'',classList:{add(){},remove(){},toggle(){},contains(){return false}},addEventListener(){},appendChild(c){el.children.push(c);return c},remove(){},querySelector(){return makeEl()},focus(){}}; let h=''; Object.defineProperty(el,'innerHTML',{get(){return h},set(v){h=v}}); return el; }
const els={}; const sandbox={console,setTimeout,clearTimeout,URLSearchParams,TextDecoder,
 document:{querySelector(s){return els[s]||(els[s]=makeEl())},createElement(){return makeEl()},readyState:'complete',addEventListener(){}},
 localStorage:{getItem(){return null},setItem(){},removeItem(){}},
 navigator:{}, location:{hash:'',href:'https://x/',pathname:'/',search:''}, history:{replaceState(){}},
 fetch: async()=>({ok:false,json:async()=>({})}), speechSynthesis:undefined};
sandbox.window=sandbox; sandbox.window.__mockEngine={chat:async()=> 'x',interrupt(){}};
vm.createContext(sandbox); vm.runInContext(src,sandbox);
const DA=sandbox.window.DebateArena;
const lancet=DA.richText('[Source: Lancet](https://www.thelancet.com/a/PIIS2213-2600(17)30118-2/fulltext)');
check('Lancet paren link intact, single anchor', lancet.includes('href="https://www.thelancet.com/a/PIIS2213-2600(17)30118-2/fulltext"') && (lancet.match(/<a /g)||[]).length===1, lancet);
check('gov evidence outranks social', DA.evidenceScore({url:'https://cbo.gov/x',title:'Report',snippet:'data '.repeat(50)}) >
 DA.evidenceScore({url:'https://facebook.com/x',title:'Opinion',snippet:'data '.repeat(50)}));
// Kirk failure: same-title evidence excluded, creativity junk gated
DA.debate.topic='was shooting charlie kirck a good thing or bad thing';
DA.debate.transcript=[{speaker:'left',text:'Point 1: anger study [Source: American voters are angry](https://a.example/1)'}];
check('persona bans strawman + agreement', DA.PERSONAS.left.system.includes('never invent a claim') && DA.PERSONAS.left.system.includes('Agreement is not a turn'));
check('left progressive / right conservative', DA.PERSONAS.left.system.includes('progressive') && DA.PERSONAS.right.system.includes('conservative'));
// round 2 failure cases
check('no DuckDuckGo fake citation links', !src.includes('duckduckgo.com'));
const cit=DA.richText('Point 1: x [Source: JAMA Study](https://jamanetwork.com/x)');
check('citation renders clickable anchor', cit.includes('<a href="https://jamanetwork.com/x"') && cit.includes('Source: JAMA Study'), cit);
const plain=DA.richText('[Source: Invented Thing]');
check('unlinked citation stays plain, no fake link', !plain.includes('<a '), plain);
const essay='According to documents:\n\nClaim: "a"\nVerdict: Supported — x [1].\nSource grade: A — y\n\nContext and Nuance:\nlong essay\n\nSources checked:\n[1] [T](https://t.example)';
const cleaned=DA.cleanAudit(essay);
check('auditor preamble+essay stripped, sources kept', cleaned.startsWith('Claim:') && !cleaned.includes('Context and Nuance') && cleaned.includes('Sources checked:'), cleaned);
check('opening-turn strawman guard present', src.includes('OPENING TURN') && src.includes('openingStrawman'));
check('stance check in evidence rules', src.includes('STANCE CHECK'));
check('rejected text decided before bubble render', src.indexOf('[Turn rejected') < src.indexOf("div.innerHTML = '<span class=\"who\">' + esc(PERSONAS[speaker].label) + '</span>' + richText(text);\n  }\n  debate.transcript.push({ speaker: speaker"));
check('auditor budget 1600 relay', relay.includes('auditMessages, 0.2, 1600'));
check('auditor strict format relay', relay.includes('STRICT OUTPUT FORMAT'));
check('saved list error != empty', src.includes('Saved debates could not load'));
check('continue extends rounds', src.includes('debate.maxRounds = debate.round + extra'));
// academic evidence (OpenAlex + Semantic Scholar)
check('openalex + s2 in relay', relay.includes('api.openalex.org/works') && relay.includes('api.semanticscholar.org/graph/v1/paper/search'));
check('academic ranked first, cap 3 up front', relay.includes('academicHits.slice(0, 3)'));
check('academic timeout + graceful 429', relay.includes('AbortController') && relay.includes('if (!r.ok) return null'));
check('optional academic keys supported', relay.includes('OPENALEX_API_KEY') && relay.includes('SEMANTIC_SCHOLAR_API_KEY'));
{ // abstract reconstruction, extracted verbatim from relay
  const fnSrc = relay.slice(relay.indexOf('function reconstructAbstract'), relay.indexOf('async function openAlexSearch')).replace(': Record<string, number[]> | null | undefined','').replace(': string','').replace('const words: string[]','const words');
  const reconstructAbstract = new Function(fnSrc + '; return reconstructAbstract;')();
  check('abstract inverted-index reconstruction', reconstructAbstract({Abortion:[0],does:[1],not:[2],harm:[3],'mental':[4],health:[5]}) === 'Abortion does not harm mental health');
  check('abstract null -> empty', reconstructAbstract(null) === '');
}

// ---- round 3: auto rounds, strict points, fake Acts, stats, audit variants ----
const indexHtml = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
check('no arrow pacing in loop (auto rounds)', !/await waitForNext/.test(src));
check('stop+pause buttons replace arrow', indexHtml.includes('id="stopBtn"') && indexHtml.includes('id="pauseBtn"') && !indexHtml.includes('id="nextBtn"'));
check('countPoints 3 when 2 selected', DA.countPoints('Point 1:\na\n\nPoint 2:\nb\n\nPoint 3:\nc') === 3);
check('trimToPoints cuts extra point', DA.countPoints(DA.trimToPoints('Point 1:\na\n\nPoint 2:\nb\n\nPoint 3:\nc', 2)) === 2 && !DA.trimToPoints('Point 1:\na\n\nPoint 2:\nb\n\nPoint 3:\nc',2).includes('\nc'));
check('countPoints 1 when 3 selected (under)', DA.countPoints('Point 1:\nonly') === 1);
check('unnumbered points count 0', DA.countPoints('First, taxes. Second, jobs.') === 0);
check('fake Act detected, real Act in evidence ok',
  DA.inventedActNames('So my policy is the Progressive Economic Justice Act, which helps.', 'evidence about taxes').length === 1 &&
  DA.inventedActNames('Under the Affordable Care Act, coverage rose.', 'the Affordable Care Act expanded coverage').length === 0);
check('persona bans invented Acts', DA.PERSONAS.left.system.includes('NEVER invent a bill or Act name'));
check('unsupported precise stat flagged, snippet stat ok, year ok',
  DA.unsupportedNumbers('deregulation saved 23,858,014 hours in 2018', 'paperwork fell in 2018').includes('23,858,014') &&
  DA.unsupportedNumbers('saved 23,858,014 hours', 'saved 23858014 hours total').length === 0);
const statusAudit = DA.cleanAudit('Claim: "x"\nStatus: Supported\nEvidence:** The abstract states y [1].\n---\n### Claim 2: Shifts\nClaim: "z"\nStatus: Unverified\nEvidence: not present.\nSources checked:\n[1] T');
check('Status/Evidence audit normalized', statusAudit.includes('Verdict: Supported') && statusAudit.includes('Verdict: Unverified') && !statusAudit.includes('Status:') && !statusAudit.includes('Evidence:') && !statusAudit.includes('###') && statusAudit.includes('Sources checked:'), statusAudit);
check('evidence requires snippet text', src.includes("String(h.snippet || '').trim().length >= 40") && src.includes('snippetUrls'));
check('one failed turn cannot kill run', src.includes("try { await speakTurn('left'); } catch (e) {}") && src.includes("try { await auditTurn('right'); } catch (e) {}"));
// full auto-run: 5 rounds, no arrow, exact counts
{
  const longPoint = 'Point 1:\n\n' + 'Evidence matters here and the policy works for working families across the country today. '.repeat(6) + '\n\nSo our policy is to act on this evidence now.';
  sandbox.window.__mockEngine = { chat: async (msgs) => {
    const sys = msgs && msgs[0] && msgs[0].content || '';
    return sys.includes('auditor') ? 'Claim: "x"\nVerdict: Supported — y [1].\nSource grade: B — z' : longPoint;
  }, interrupt(){} };
  DA.debate.topic = 'test topic'; DA.debate.transcript = []; DA.debate.round = 0;
  DA.debate.maxRounds = 5; DA.debate.pointsPerTurn = 1; DA.debate.running = true; DA.debate.stopping = false; DA.debate.paused = false;
  await DA.debateLoop();
  const sp = DA.debate.transcript.map(e => e.speaker);
  check('auto-run exactly 5 rounds L/audit/R/audit', DA.debate.round === 5 &&
    sp.filter(x=>x==='left').length===5 && sp.filter(x=>x==='right').length===5 && sp.filter(x=>x==='middle').length===10, sp.join(','));
  check('auto-run finished message + stopped', DA.debate.running === false && DA.debate.transcript[DA.debate.transcript.length-1].text.includes('finished after 5 rounds'));
}

console.log(failures.length?'\nFAILURES: '+failures.join(', '):'\nALL PASS');
process.exit(failures.length?1:0);
