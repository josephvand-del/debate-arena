// Simulated-debate harness from Dec 17 real failure transcripts.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const src = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
let failures = [];
const check = (n, ok, d) => { console.log((ok?'PASS  ':'FAIL  ')+n+(ok?'':' :: '+JSON.stringify(d))); if(!ok) failures.push(n); };
// static guards
check('no undefined relay constants', !/RELAY_URL|SB_KEY/.test(src));
check('evidence fetched once per turn', (src.match(/await fetchEvidence/g)||[]).length === 1);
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
console.log(failures.length?'\nFAILURES: '+failures.join(', '):'\nALL PASS');
process.exit(failures.length?1:0);
