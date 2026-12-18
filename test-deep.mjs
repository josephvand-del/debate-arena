// Simulated-debate harness from Dec 17 real failure transcripts.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const src = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
let failures = [];
const check = (n, ok, d) => { console.log((ok?'PASS  ':'FAIL  ')+n+(ok?'':' :: '+JSON.stringify(d))); if(!ok) failures.push(n); };
// static guards
check('no undefined relay constants', !/RELAY_URL|SB_KEY/.test(src));
check('evidence fetch + variant refetch + prefetch only', (src.match(/await fetchEvidence/g)||[]).length === 3);
check('exact points enforced', src.includes('pointCount !== debate.pointsPerTurn') && src.includes('trimToPoints'));
const relay = readFileSync(new URL('./supabase/functions/debate/index.ts', import.meta.url), 'utf8');
check('relay token cap >= client ask (2000)', relay.includes('Math.min(2000'));
check('auditor single-model (consistency)', relay.includes('geminiStream(auditMessages'));
check('parallel claim searches', relay.includes('Promise.all(queries.map'));
// richText behaviour via VM
function makeEl(){ const el={children:[],_l:{},style:{},dataset:{},value:'',textContent:'',classList:{add(){},remove(){},toggle(){},contains(){return false}},addEventListener(){},appendChild(c){el.children.push(c);return c},remove(){},querySelector(){return makeEl()},focus(){}}; let h=''; Object.defineProperty(el,'innerHTML',{get(){return h},set(v){h=v}}); return el; }
const els={}; const sandbox={console,setTimeout,clearTimeout,URLSearchParams,TextDecoder,AbortController,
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
check('rejected text decided before bubble render', src.indexOf('[Turn rejected') < src.indexOf('debate.transcript.push({ speaker: speaker'));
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
check('one failed turn cannot kill run, never silent', src.includes("await speakTurn('left'); } catch (e) { addBubble") && src.includes("await auditTurn('right'); } catch (e) { addBubble") && src.includes('tap Continue debate to resume'));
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

// ---- round 4: Kirk consensus-topic failures ----
check('persona never instructs no-source placeholder', !DA.PERSONAS.left.system.includes('write "no source" instead') && DA.PERSONAS.left.system.includes('never write a placeholder'));
check('consensus response pivot in persona', DA.PERSONAS.right.system.includes('RESPONSE') && DA.PERSONAS.right.system.includes('against speech codes'));
check('no-source placeholder stripped', DA.cleanTurnText('Point 1: x [Source: no source](no source).') === 'Point 1: x .');
check('speaker prefix + truncated citation stripped', DA.cleanTurnText('[Left]: Point 1: abc [Source: no') === 'Point 1: abc');
check('truncated citation detected', DA.hasTruncatedCitation('...public figures [') === false && DA.hasTruncatedCitation('x [Source: Foo') === true);
const kirkActs = 'the National Civil Dialogue and Safety Act, the Secure Speech Enforcement Act, the Community Peace and De-Escalation Initiative, the National Defense and Domestic Security Enhancement Act';
check('Kirk fake Acts/Initiative all detected', DA.inventedActNames(kirkActs, 'news about kirk').length === 4, DA.inventedActNames(kirkActs,''));
check('fake Acts stripped to our policy', !/Act|Initiative/.test(DA.stripInventedActs('So my policy is the Secure Speech Enforcement Act, which helps.', '')));
check('agreement-only detected, attack turn ok',
  DA.isAgreementOnly('Point 1: No one deserves to die. We must reject political violence completely.') === true &&
  DA.isAgreementOnly('Point 1: No one deserves to die, but that misses how their policy would silence speakers.') === false);
const kirkStmt = 'Point 1: no human being deserves to die for their public speech today. Wishing harm turns communities into places of fear.';
const kirkAudit = 'Claim: "no human being deserves to die for their public speech"\nVerdict: Supported — x [7].\nSource grade: F — no source.\n\nClaim: "The assassination of Charlie Kirk at Utah Valley University is a tragedy that defies politics."\nVerdict: Unverified — y.\nSource grade: F — no source.\n\nClaim: "Wishing harm turns communities into places of fear"\nVerdict: Unverified — z.\nSource grade: F — no source.\n\nSources checked:\n[1] T';
const kirkClean = DA.cleanAudit(kirkAudit, kirkStmt);
check('auditor invented claim dropped, verbatim kept', !kirkClean.includes('Utah Valley') && kirkClean.includes('Wishing harm') && kirkClean.includes('Sources checked:'), kirkClean);
check('moral opinion labelled Opinion not graded', kirkClean.includes('Verdict: Opinion') && kirkClean.includes('not graded'), kirkClean);
check('error bubble skips audit (guard)', src.includes("last.text.charAt(0) === '['") && DA.lastTurnRejected !== undefined);
check('5xx retry cloud chat + factcheck', src.includes('_retried5xx') && (src.match(/status >= 500/g)||[]).length >= 2);
check('evidence gate fallback present', src.includes('FALLBACK: search succeeded') && src.includes('topicWords.some'));
check('relay auditor verbatim + opinion', relay.includes('VERBATIM') && relay.includes('Verdict: Opinion'));
// evidence starvation simulation: relay returns news hits lacking "deserved"
{
  DA.debate.topic = 'charlie kirk deserved to die?';
  DA.debate.transcript = [];
  sandbox.authSession = undefined;
  // fetchEvidence uses authSession global; inject via sandbox window scope is module var — instead test gate logic via fetch mock on wiki path
  const origFetch = sandbox.fetch;
  sandbox.fetch = async (url) => {
    if (String(url).includes('wikipedia')) return { ok:true, json: async()=>({query:{search:[
      {title:'Assassination of Charlie Kirk', snippet:'Charlie Kirk was assassinated at a university event in Utah during a speaking tour.'},
      {title:'Charlie Kirk', snippet:'Charlie Kirk was an American conservative activist and founder of Turning Point USA.'}]}}) };
    return { ok:false, json: async()=>({}) };
  };
  const ev = await DA.fetchEvidence('left');
  check('Kirk news evidence passes gate (no starvation)', ev.includes('Assassination of Charlie Kirk') && !ev.includes('none found'), ev.slice(0,200));
  sandbox.fetch = origFetch;
}

// ---- round 5: disconnect — loading, timeouts, loop resilience, fake Acts ----
check('thinking label names speaker+phase', DA.thinkingLabel('right','searching sources') === 'Right is thinking… searching sources' && DA.thinkingLabel('middle','checking sources').startsWith('Fact-checker is thinking'));
check('loading bubble set before evidence fetch', src.indexOf("setBubbleThinking(div, speaker, 'searching sources')") < src.indexOf('evidence = await fetchEvidence(speaker)'));
check('audit thinking bubble', src.includes("setBubbleThinking(div, 'middle', 'checking sources')"));
check('timeouts wired chat90/audit60/evidence25', src.includes("debateTimeout('chat', 90000)") && src.includes("debateTimeout('audit', 60000)") && src.includes("debateTimeout('evidence', 25000)"));
check('relay upstream timeouts', (relay.match(/fetchT\(/g)||[]).length >= 8 && relay.includes('Groq timed out'));
check('auditor partisan cap C, A neutral only', relay.includes('grades C AT MOST, never A') && relay.includes('A ONLY for neutral primary'));
check('auditor checks cited title before F', relay.includes('citedTitles') && relay.includes('grade F only if that check also finds nothing'));
const musk = "So my side's policy is the Federal Ethics Reform Act, which permanently bans billionaires. So my side's policy is the Special Employee Accountability Act, which strips authority.";
check('Musk fake Acts detected', DA.inventedActNames(musk,'warren report musk').length === 2, DA.inventedActNames(musk,''));
check('Musk fake Acts stripped unconditional', !/Ethics Reform Act|Accountability Act/.test(DA.stripInventedActs(musk,'')) && DA.stripInventedActs(musk,'').includes('policy is this, which'));
check('strip unconditional in speakTurn final', src.includes('Fake-Act strip is UNCONDITIONAL') && src.indexOf('text = stripInventedActs(cleanTurnText(text), evidence);') < src.indexOf("if (text && text[0] !== '[')"));
// simulated hang: cloud fetch never resolves -> timeout + one retry -> error, fast
{
  sandbox.window.__debateTimeouts = { chat: 60, audit: 60 };
  let calls = 0;
  const origFetch = sandbox.fetch;
  sandbox.fetch = (url, opts) => { calls++; return new Promise((res, rej) => {
    if (opts && opts.signal) opts.signal.addEventListener('abort', () => rej(new Error('aborted')));
  }); };
  const t0 = Date.now();
  let err = null;
  try { await DA.cloudEngine.chat([{role:'user',content:'x'}], null, {}); } catch (e) { err = e; }
  check('hanging cloud chat times out + retries once', !!err && err.isTimeout === true && calls === 2 && Date.now()-t0 < 5000, {err: err && err.message, calls});
  calls = 0; err = null;
  try { await DA.cloudFactCheck('left', 'Point 1: claim [Source: T](https://t.example)', null); } catch (e) { err = e; }
  check('hanging fact-check times out + retries once', !!err && err.isTimeout === true && calls === 2, {err: err && err.message, calls});
  sandbox.fetch = origFetch;
  sandbox.window.__debateTimeouts = undefined;
}
// loading bubble lifecycle + loop continues after every turn fails
{
  let release;
  sandbox.window.__mockEngine = { chat: () => new Promise(r => { release = () => r('Point 1:\n\n' + 'Working families need evidence based policy that actually helps people every single day here. '.repeat(6) + '\n\nSo our policy is to act.'); }), interrupt(){} };
  DA.debate.topic='loading test'; DA.debate.transcript=[]; DA.debate.running=true; DA.debate.stopping=false; DA.debate.paused=false; DA.debate.pointsPerTurn=1; DA.debate.runId++;
  const before = (els['#transcript'] ? els['#transcript'].children.length : 0);
  const turnP = DA.speakTurn('right');
  await new Promise(r=>setTimeout(r,30));
  const kids = els['#transcript'].children;
  const bubble = kids[kids.length-1];
  check('Right thinking bubble visible during turn', kids.length === before+1 && bubble.innerHTML.includes('Right is thinking'), bubble && bubble.innerHTML);
  release();
  const txt = await turnP;
  check('thinking replaced by streamed/final text', txt.includes('Point 1:') && !bubble.innerHTML.includes('is thinking'), bubble.innerHTML.slice(0,120));
}
{
  sandbox.window.__mockEngine = { chat: async () => { throw new Error('server hung up'); }, interrupt(){} };
  DA.debate.topic='failure test'; DA.debate.transcript=[]; DA.debate.round=0; DA.debate.maxRounds=2;
  DA.debate.pointsPerTurn=1; DA.debate.running=true; DA.debate.stopping=false; DA.debate.paused=false; DA.debate.runId++;
  await DA.debateLoop();
  const sp = DA.debate.transcript.map(e=>e.speaker+':'+e.text.slice(0,30));
  check('loop continues + finishes despite all turns failing', DA.debate.round===2 && DA.debate.running===false &&
    DA.debate.transcript[DA.debate.transcript.length-1].text.includes('finished after 2 rounds'), sp);
  check('failures visible, not silent', DA.debate.transcript.some(e=>e.text.includes('could not answer')));
}


{
  const partials=[];
  sandbox.window.__mockEngine={chat:async(msgs,onToken)=>{onToken('Hello ');onToken('Hello world');onToken('Hello world again');return 'Hello world again';},interrupt(){}};
  const final=await DA.chatComplete('sys',[{role:'user',content:'x'}],{onToken:p=>partials.push(p)});
  check('cumulative stream not duplicated in partials', final==='Hello world again' && partials[2]==='Hello world again', partials);
}

// ---- round 6: novelty, primary sources, retrieval, definitions, stance ----
{
  DA.debate.topic='is elon musk a evil billionaire';
  DA.debate.transcript=[
    {speaker:'left',text:'Point 1:\n\nWealth concentration drives inequality and trillionaire fortune accumulation through stock ownership gains.\n\nOxfam reveals net worth nearing nine hundred billion [Source: Oxfam analysis](https://oxfam.org/x).\n\nSo our policy is to enact wealth taxes.\n\nPoint 2:\n\nPolitical meddling undermines democracy through government agency conflicts.\n\nPoll shows distrust [Source: UMass poll](https://umass.edu/x).\n\nSo our policy is to ban unelected roles.'},
    {speaker:'right',text:'Point 1:\n\nThey said wealth drives inequality. But ownership is productive assets innovation stock not cash.\n\nEvidence [Source: Benzinga](https://benzinga.com/x).\n\nSo our policy is to protect enterprise.'}
  ];
  const args = DA.argumentsAlreadyMade();
  check('arguments already made listed both sides', args.length>=3 && args.some(a=>a.startsWith('Left:')) && args.some(a=>a.startsWith('Right:')), args);
  const repeat = 'Point 1:\n\nWealth concentration drives inequality and trillionaire fortune accumulation through stock ownership gains again.\n\nMore evidence about net worth billion fortune.\n\nSo our policy is to enact wealth taxes on concentration.';
  const fresh = 'Point 1:\n\nSpaceX launch contracts create military dependence on private rocket infrastructure and satellite networks.\n\nPentagon reliance data shows single vendor risk for orbital payloads.\n\nSo our policy is to require redundant public launch capacity.';
  check('repeat turn overlap high, fresh angle low', DA.turnOverlap(repeat,'left') > 0.5 && DA.turnOverlap(fresh,'left') < 0.35,
    [DA.turnOverlap(repeat,'left'), DA.turnOverlap(fresh,'left')]);
  check('novelty instruction + angle rotation present', src.includes('ARGUMENTS ALREADY MADE') && src.includes('NOVELTY RULE') && src.includes('EVIDENCE_ANGLES'));
}
check('primary source outranks advocacy', DA.evidenceScore({url:'https://www.sec.gov/filing',title:'10-K filing',snippet:'data '.repeat(60)}) >
  DA.evidenceScore({url:'https://oxfam.org/report',title:'Inequality report',snippet:'data '.repeat(60)}) &&
  DA.evidenceScore({url:'https://www.bls.gov/news',title:'Employment data',snippet:'x'.repeat(200)}) >
  DA.evidenceScore({url:'https://heritage.org/report',title:'Wealth report',snippet:'x'.repeat(200)}));
check('evidence query asks primary terms', src.includes('official data statistics filing report'));
check('relay exa contents retrieval for cited urls', relay.includes('api.exa.ai/contents') && relay.includes('exaContents(citedUrls)'));
check('relay primary ranking', relay.includes('primaryScore') && relay.includes('webHits.sort'));
check('longer snippets relay+client', relay.includes('slice(0, 900)') && src.includes('i < 3 ? 900 : 450'));
check('loaded term detected + definition check', DA.loadedTerm('is elon musk a evil billionaire')==='evil' &&
  DA.loadedTerm('is trump corrupt?')==='corrupt' && DA.loadedTerm('minimum wage effects')===null &&
  DA.definesTerm('By "evil" I mean using power to harm others for gain. Point 1: x','evil') &&
  !DA.definesTerm('Point 1: Musk is bad because wealth.','evil'));
check('define-term instruction in opening', src.includes('DEFINE THE TERM'));
check('stance violation: right citing Oxfam unframed', DA.stanceViolations('Point 1: growth [Source: Oxfam trillionaire](https://oxfam.org/x)','right').length===1);
check('stance ok framed even-their-source', DA.stanceViolations('Even their own source admits growth [Source: Oxfam trillionaire](https://oxfam.org/x)','right').length===0);
check('stance ok own-side advocacy', DA.stanceViolations('Point 1: x [Source: Oxfam trillionaire](https://oxfam.org/x)','left').length===0 &&
  DA.stanceViolations('Point 1: x [Source: Heritage wealth](https://heritage.org/x)','left').length===1);
{
  const dup = DA.cleanAudit('Claim: "x is y"\nVerdict: Verdict: Supported — z [1].\nSource grade: Source grade: C — advocacy\n\nVerdict: Verdict: strongest x.', 'x is y and more');
  check('double Verdict prefix normalized', !dup.includes('Verdict: Verdict') && !dup.includes('Source grade: Source grade') && dup.includes('Verdict: Supported'), dup);
}
check('prefetch no self-await deadlock', src.includes('internalPrefetch') && src.includes('fetchEvidence(speaker, false, true)'));
check('prefetch during audit + quota logged', src.includes("prefetchEvidence('right')") && src.includes('quotaEstimate()') && DA.quotaEstimate().includes('estimate'));
check('export has header+sources section', src.includes('## Sources cited') && src.includes('# Debate Arena transcript'));
check('mobile readability css', readFileSync(new URL('./styles.css', import.meta.url),'utf8').includes('overflow-wrap: anywhere'));

console.log(failures.length?'\nFAILURES: '+failures.join(', '):'\nALL PASS');
process.exit(failures.length?1:0);
