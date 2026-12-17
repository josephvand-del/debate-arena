// Simulated-debate harness from Dec 17 real failure transcripts.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const src = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
let failures = [];
const check = (n, ok, d) => { console.log((ok?'PASS  ':'FAIL  ')+n+(ok?'':' :: '+JSON.stringify(d))); if(!ok) failures.push(n); };
// static guards
check('no undefined relay constants', !/RELAY_URL|SB_KEY/.test(src));
check('evidence fetch + one variant refetch max', (src.match(/await fetchEvidence/g)||[]).length === 2);
check('exact points enforced', src.includes('pointCount === debate.pointsPerTurn'));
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
console.log(failures.length?'\nFAILURES: '+failures.join(', '):'\nALL PASS');
process.exit(failures.length?1:0);
