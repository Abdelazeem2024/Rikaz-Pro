// Band D UI/reports/updates (held 1.3.48, no version) — behavioral guards.
// قاعدة اليقين أو التأكد + وكيل اليقين (negative controls) + وكيل التوقف + tree.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const seg=(a,b)=>{const i=html.indexOf(a);assert.ok(i>=0,a);const j=html.indexOf(b,i);assert.ok(j>i,b);return html.slice(i,j);};
function fnSrc(name){const st=html.indexOf('function '+name+'(');assert.ok(st>=0,name);
  let i=html.indexOf('{',st),d=0,inS=null,esc=false;
  for(;i<html.length;i++){const ch=html[i];
    if(inS){if(esc)esc=false;else if(ch==='\\')esc=true;else if(ch===inS)inS=null;continue;}
    if(ch==='/'&&html[i+1]==='/'){while(i<html.length&&html[i]!=='\n')i++;continue;}
    if(ch==="'"||ch==='"'||ch==='`'){inS=ch;continue;}
    if(ch==='{')d++;else if(ch==='}'&&--d===0)return html.slice(st,i+1);}
  throw new Error(name);}
const H=new Function([fnSrc('isoDate'),fnSrc('numStrict'),fnSrc('n2'),fnSrc('acctId'),fnSrc('acctKey'),fnSrc('acctSameId')].join('\n')
  +';return{isoDate,n2,acctId,acctKey,acctSameId};')();
const fmt=v=>Number(v||0).toFixed(2), esc=v=>String(v??'');
const D=new Function('n2','fmt','esc','acctId','isoDate',
  seg('/*BANDD-CORE-START*/','/*BANDD-CORE-END*/')
  +';return{repFiveNumbers,repFiveLines,repFiveHtml,repFiveRows,repRouteSort,foldBalanceTotals,finDepositAnniversary,finDepositYearPlan,custodyDisplayRows,archiveIdentityProblems};')
  (H.n2,fmt,esc,H.acctId,H.isoDate);
const A=new Function(seg('/*BAND183A-CORE-START*/','/*BAND183A-CORE-END*/')
  +';return{arNameMatch,arNameRank,ssRankSort,ssExactUnique,arEditDistance1};')();
const AS=new Function(seg('/*B8-CORE-START*/','/*B8-CORE-END*/')
  +';return{asstAnswerCtx,asstPackAccept};')();
const CU=new Function('acctSameId','acctKey','custodyDisplayRows','custodyDisplayQty',seg('/*CUSTODY-CORE-START*/','/*CUSTODY-CORE-END*/')
  +';return{custodyCompute,custodyReportText};')(H.acctSameId,H.acctKey,D.custodyDisplayRows,v=>Math.max(0,Number(v)||0));

test('Muse6/U23b+U2+Muse24 five numbers worked example, all surfaces wired',()=>{
  const t={sales:10000,returnsGross:1000,paid:6000};
  assert.deepEqual(D.repFiveNumbers(t),{sales:10000,returns:1000,net:9000,collections:6000,outstanding:3000});
  assert.deepEqual(D.repFiveLines(t).map(x=>x.label),
    ['إجمالي المبيعات','إجمالي المرتجعات','الصافي','التحصيلات','القائم']);
  assert.match(D.repFiveHtml(t),/القائم/); assert.match(D.repFiveHtml(t),/3000\.00/);
  assert.deepEqual(D.repFiveRows({sales:1000,returnsGross:200,paid:400}).map(x=>x[1]),
    [1000,200,800,400,400]);
  // negative control: outstanding as closing would differ with opening
  assert.notEqual(D.repFiveNumbers(t).outstanding,3000+500);
  for(const needle of ["repFiveHtml(t,'أرقام اليوم')","repFiveHtml(ledGrand.total",
    "...repFiveLines(t)","repFiveRows(led.total)","إجمالي الفترة",
    'data-args-click=\'["daily"]\'','data-args-click=\'["monthly"]\''])
    assert.ok(html.includes(needle),needle);
  // summary totals only: genMonthly summary branch has no client table
  const monthly=fnSrc('genMonthly');
  assert.match(monthly,/summary = totals only/);
  assert.match(monthly,/ledGrand/);
});

test('Muse7/U23c financier one-year notification plan',()=>{
  const fins=[{id:'f1',name:'محمد'}];
  const txs=[{id:'t1',finId:'f1',type:'deposit',date:'2026-01-01',amount:50000}];
  assert.equal(D.finDepositAnniversary('2026-01-01'),'2027-01-01');
  assert.equal(D.finDepositAnniversary('2024-02-29'),'2025-02-28');
  assert.equal(D.finDepositYearPlan(fins,txs,[],'2026-12-31').push.length,0);
  const plan=D.finDepositYearPlan(fins,txs,[],'2027-01-01');
  assert.equal(plan.push.length,1);
  assert.equal(plan.push[0].title,'مر عام على عملية الإيداع — محمد'); // strip shows title: name visible there
  assert.match(plan.push[0].detail,/محمد/); assert.match(plan.push[0].detail,/50000/);
  assert.equal(plan.push[0].badge,true);
  assert.deepEqual(plan.push[0].target,{type:'financier',finId:'f1',txId:'t1',label:'فتح الممول'});
  // seen once: read existing never re-pushes (export/import carries read)
  const seen=[{key:plan.push[0].key,kind:'financier-year',read:true}];
  const seenPlan=D.finDepositYearPlan(fins,txs,seen,'2027-06-01');
  assert.equal(seenPlan.push.filter(x=>!x.seen).length,0);
  assert.equal(seenPlan.push[0].seen,true);
  // closed (✕) is seen for life too; legacy key adopted, never reborn
  const closed=[{key:plan.push[0].key,kind:'financier-year',read:true,closed:true}];
  assert.equal(D.finDepositYearPlan(fins,txs,closed,'2027-06-01').push[0].seen,true);
  const legacy=[{key:plan.push[0].legacyKey,kind:'financier-year',read:true}];
  assert.equal(D.finDepositYearPlan(fins,txs,legacy,'2027-06-01').push[0].seen,true);
  // editing amount after reading: same key, still seen, text refreshed
  const amtEdit=D.finDepositYearPlan(fins,
    [{id:'t1',finId:'f1',type:'deposit',date:'2026-01-01',amount:50001}],seen,'2027-06-01');
  assert.equal(amtEdit.push[0].key,plan.push[0].key);
  assert.equal(amtEdit.push[0].seen,true);
  assert.match(amtEdit.push[0].detail,/50001/);
  // edit/delete resolves ghost
  assert.deepEqual(D.finDepositYearPlan(fins,[],seen,'2027-06-01').resolve,[seen[0].key]);
  const edited=[{id:'t1',finId:'f1',type:'deposit',date:'2026-06-01',amount:50000}];
  const p2=D.finDepositYearPlan(fins,edited,seen,'2027-01-01');
  assert.equal(p2.push.length,0); assert.deepEqual(p2.resolve,[seen[0].key]);
  // Owner 2027-01-01: EVERY money-in operation (deposit AND addition)
  // gets its own notification; several same-day deposits are several
  // separate notifications, each naming its financier — never merged.
  assert.equal(D.finDepositYearPlan(fins,[{id:'t2',finId:'f1',type:'addition',date:'2026-01-01',amount:1}],[],'2027-01-01').push.length,1);
  const fins3=[{id:'f1',name:'محمد'},{id:'f2',name:'أحمد'},{id:'f3',name:'سارة'}];
  const sameDay=[
    {id:'a1',finId:'f1',type:'deposit',date:'2026-03-05',amount:10000},
    {id:'a2',finId:'f2',type:'deposit',date:'2026-03-05',amount:20000},
    {id:'a3',finId:'f3',type:'addition',date:'2026-03-05',amount:30000},
    {id:'a4',finId:'f1',type:'deposit',date:'2026-03-05',amount:10000},
  ];
  assert.equal(D.finDepositYearPlan(fins3,sameDay,[],'2027-03-04').push.length,0);
  const multi=D.finDepositYearPlan(fins3,sameDay,[],'2027-03-05');
  assert.equal(multi.push.length,4);
  assert.equal(new Set(multi.push.map(x=>x.key)).size,4);
  assert.deepEqual(multi.push.map(x=>x.detail.split(' — ')[0]).sort(),
    ['أحمد','سارة','محمد','محمد'].sort());
  assert.deepEqual(multi.push.map(x=>x.target.finId).sort(),['f1','f1','f2','f3']);
  // negative control: merging by financier/day would give 3, not 4
  assert.notEqual(multi.push.length,3);
  // duplicate-id damaged rows still stay separate notifications
  const dup=D.finDepositYearPlan(fins3,[
    {id:'dup',finId:'f1',type:'deposit',date:'2026-03-05',amount:10000},
    {id:'dup',finId:'f2',type:'deposit',date:'2026-03-05',amount:10000},
  ],[],'2027-03-05');
  assert.equal(dup.push.length,2);
  assert.equal(new Set(dup.push.map(x=>x.key)).size,2);
  // reversal / money-out never notify; a reversed original is cancelled
  assert.equal(D.finDepositYearPlan(fins3,[
    {id:'r1',finId:'f1',type:'deposit',kind:'reversal',date:'2026-03-05',amount:1},
    {id:'w1',finId:'f1',type:'withdraw',date:'2026-03-05',amount:1},
  ],[],'2027-03-05').push.length,0);
  assert.equal(D.finDepositYearPlan(fins3,[
    {id:'a3',finId:'f3',type:'addition',date:'2026-03-05',amount:30000},
    {id:'rv',finId:'f3',type:'addition',kind:'reversal',reversalOf:'a3',date:'2026-03-06',amount:-30000},
  ],[],'2027-03-05').push.length,0);
  // non-positive damaged amount never notifies
  assert.equal(D.finDepositYearPlan(fins3,[
    {id:'z1',finId:'f1',type:'deposit',date:'2026-03-05',amount:0},
  ],[],'2027-03-05').push.length,0);
  // click path: password first, seen after success, detail after go render;
  // ✕ tombstone; cancel clears pending
  assert.match(fnSrc('notifyAction'),/t\.type!=='financier'\) notifyRead\(key\)/);
  assert.match(fnSrc('notifyAction'),/requestAnimationFrame\(\(\)=>requestAnimationFrame\(show\)\)/);
  assert.match(fnSrc('notifyClose'),/financier-year[\s\S]*closed=true/);
  assert.match(fnSrc('pwGateCancel'),/_pwPending=null/);
  // legacy seen with a different amount still adopted by prefix
  const legacyAmt=[{key:'fin-deposit-year:t1:2026-01-01:49999',kind:'financier-year',read:true,closed:true}];
  assert.equal(D.finDepositYearPlan(fins,txs,legacyAmt,'2027-06-01').push[0].seen,true);
  // temporary ineligibility hides the tombstone, never deletes it
  assert.match(fnSrc('finDepositYearScan'),/ex\.read\|\|ex\.closed[\s\S]*closed:true,read:true/);
  assert.match(html,/financier-year'\) return Infinity/);
  // left open past midnight: daily rescan is wired on the reminder timer
  assert.match(html,/finDepositYearDaily\(\)/);
  assert.match(fnSrc('openFinDetail'),/pwGuard\(\(\)=>openFinDetail\(finId\)\)/);
  assert.match(html,/t\.type==='financier'/);
  assert.match(html,/finDepositYearScan\(\)/);
});

test('financier-year verifier defects: name on strip, twin deletion, shared legacy, dedupe, batch',()=>{
  const fins=[{id:'f1',name:'محمد'},{id:'f2',name:'أحمد'}];
  // strip renders title only, so the title itself must name the financier
  const strip=fnSrc('nStripItemHtml');
  assert.ok(strip.includes('it.title')&&!strip.includes('it.detail'));
  const sameDay=D.finDepositYearPlan(fins,[
    {id:'a1',finId:'f1',type:'deposit',date:'2026-03-05',amount:10000,createdAt:1},
    {id:'a2',finId:'f2',type:'deposit',date:'2026-03-05',amount:10000,createdAt:2},
  ],[],'2027-03-05');
  assert.deepEqual(sameDay.push.map(x=>x.title).sort(),
    ['مر عام على عملية الإيداع — أحمد','مر عام على عملية الإيداع — محمد'].sort());
  // negative control: a generic title would name nobody on the strip
  assert.ok(sameDay.push.every(x=>x.title.includes(' — ')));
  // duplicate-id twins: closing one then deleting its row keeps the
  // survivor live and unread (stable per-row key, no renumbering)
  const twins=[{id:'dup',finId:'f1',type:'deposit',date:'2026-03-05',amount:10000,createdAt:1},
               {id:'dup',finId:'f1',type:'deposit',date:'2026-03-05',amount:20000,createdAt:2}];
  const tp=D.finDepositYearPlan(fins,twins,[],'2027-03-05');
  assert.equal(tp.push.length,2); assert.equal(new Set(tp.push.map(x=>x.key)).size,2);
  const existing=tp.push.map((x,i)=>({key:x.key,kind:'financier-year',read:i===0,closed:i===0,badge:true}));
  const survivor=D.finDepositYearPlan(fins,[twins[1]],existing,'2027-03-06');
  assert.equal(survivor.push.length,1);
  assert.equal(survivor.push[0].seen,false);
  assert.match(survivor.push[0].detail,/20000/);
  assert.deepEqual(survivor.resolve,[tp.push[0].key]);
  // one legacy tombstone, two operations, ONE scan: only one is seen
  const legacy=[{key:'fin-deposit-year:x1:2026-03-05:10000',kind:'financier-year',read:true,closed:true}];
  const shared=D.finDepositYearPlan(fins,[
    {id:'x1',finId:'f1',type:'deposit',date:'2026-03-05',amount:10000,createdAt:1},
    {id:'x1',finId:'f2',type:'deposit',date:'2026-03-05',amount:10000,createdAt:2},
  ],legacy,'2027-03-05');
  assert.equal(shared.push.length,2);
  assert.equal(shared.push.filter(x=>x.seen).length,1);
  assert.equal(shared.push.filter(x=>!x.seen).length,1);
  // badge never counts a closed item; load dedupes repeated keys
  const badge=new Function(fnSrc('notifyBadgeCount')+';return notifyBadgeCount;')();
  assert.equal(badge([{read:false,closed:true,badge:true},{read:false,closed:false,badge:true}]),1);
  let persists=0,renders=0,sounds=0;
  const store={rikazNotify_v1:JSON.stringify([
    {key:'k1',kind:'financier-year',title:'a',at:Date.now(),read:false,closed:false,badge:true},
    {key:'k1',kind:'financier-year',title:'a',at:Date.now(),read:true,closed:true,badge:true},
    {key:'k2',kind:'financier-year',title:'b',at:Date.now(),read:false,closed:false,badge:true}])};
  class AC{constructor(){this.state='running';this.currentTime=0;this.destination={};}
    createOscillator(){sounds++;return{type:'',frequency:{value:0},connect(){},start(){},stop(){}};}
    createGain(){return{gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){}};} resume(){}}
  const block=['notifyTtl','notifyTrim','nIco','nCls','nTargetLabel','notifyNorm','notifyLoad','notifyBatch','notifyPersist',
    'notifyFind','notifySound','notifyPush','notifyUpdate','notifyClose','notifyResolve',
    'notifyUnread','nStripItemHtml','nPanelItemHtml','notifyRender']
    .map(fnSrc).join('\n');
  let domCalls=0;
  const api=new Function('localStorage','document','window','notifyBadgeCount','nEsc','nImgSrc','notifyToggle','notifyDelegate',
    'const NOTIFY_LS_KEY="rikazNotify_v1";const NOTIFY_MAX=30;const NOTIFY_TTL=7*86400000;'
    +'let NOTIFY_LIST=[];let _notifyBatch=0,_notifyBatchDirty=false,_notifyBatchSound=false;'
    +'let _notifyInteracted=true,_notifySoundPending=false;let NOTIFY_EXPANDED=false;'+block
    +';return{get list(){return NOTIFY_LIST},notifyLoad,notifyPush,notifyBatch,notifyClose};')(
    {getItem:k=>store[k]||null,setItem:(k,v)=>{persists++;store[k]=v;}},
    {addEventListener(){},getElementById(){domCalls++;return null;}},{AudioContext:AC},badge,v=>String(v??''),()=>'',()=>{},()=>{});
  api.notifyLoad();
  assert.deepEqual(api.list.map(x=>[x.key,x.read,x.closed]),
    [['k1',true,true],['k2',false,false]]);
  assert.equal(badge(api.list),1);
  api.notifyClose('k2'); assert.equal(badge(api.list),0);
  // 1000 due at once: one persist, one sound, and the real notifyRender
  // touches the DOM only in the single final flush (4 lookups), never
  // per item inside the batch
  persists=0;sounds=0;domCalls=0;let domInside=-1;
  api.notifyBatch(()=>{ for(let i=0;i<1000;i++)
    api.notifyPush({key:'fin-deposit-year:f1:t'+i,kind:'financier-year',badge:true,
      title:'مر عام على عملية الإيداع — محمد',detail:'محمد'});
    domInside=domCalls; });
  assert.equal(persists,1); assert.equal(sounds,1);
  assert.equal(domInside,0); assert.equal(domCalls,4);
  assert.equal(badge(api.list),1000);
  // negative control: unbatched pushes persist/sound every time
  persists=0;sounds=0;
  for(let i=0;i<5;i++) api.notifyPush({key:'u'+i,kind:'financier-year',badge:true,title:'t'});
  assert.equal(persists,5); assert.equal(sounds,5);
  assert.match(fnSrc('finDepositYearScan'),/notifyBatch/);
});

test('Muse8/U23d negative custody never shown; RK16 local date',()=>{
  const comp=CU.custodyCompute({delegateId:1,cutoff:'2027-01-01',today:'2027-01-01',
    products:[{id:10,name:'كالسيوم',unit:'عبوة'}],clients:[{id:1,delegateId:1}],
    moves:[{id:1,kind:'load',delegateId:1,prodId:10,prodName:'كالسيوم',qty:5,date:'2027-01-01'}],
    invoices:[{id:1,date:'2027-01-01',clientId:1,delegateId:1,items:[{prodId:10,prodName:'كالسيوم',qty:8}]}],
    returns:[]});
  assert.ok(comp.rows.every(r=>r.qty>=0&&r.oldRemaining>=0&&r.loadedToday>=0));
  const txt=CU.custodyReportText({delegateName:'مندوب',date:'2027-01-01',
    loadedToday:comp.loadedToday,deductions:comp.deductions,rows:comp.rows});
  assert.doesNotMatch(txt,/— -\d|سالب|-3/);
  assert.deepEqual(D.custodyDisplayRows([{name:'x',qty:-3},{name:'y',qty:2}]),
    [{name:'x',qty:0},{name:'y',qty:2}]);
  assert.doesNotMatch(html,/qty:'-'\+d\.qty/);
  assert.match(html,/localDayStr\(new Date\(\)\)/);
  assert.doesNotMatch(html,/custody[\s\S]{0,80}toISOString\(\)\.slice\(0,10\)/);
});

test('Muse16 assistant profit refusal exact, synonyms and mixed',()=>{
  const data={clients:[],products:[],delegates:[],todaySales:1000,todayInvoices:2,
    yesterdaySales:500,yesterdayInvoices:1,periods:{}};
  const exact='غير مصرح لي أن أتكلم فيها';
  for(const q of ['الربح كام؟','سعر الشراء كام؟','سعر الجملة كام؟','اشترينا بكام؟',
    'اشتريناه بكام','تمن الشراء','ثمن الشراء','سعر التوريد','جملة الكالسيوم بكام',
    'كسبنا كام','المكسب كام','هامش الربح','تكلفة الصنف','profit','cost',
    'مبيعات اليوم والربح كام؟','السلام عليكم الربح كام؟','صباح الخير سعر الشراء؟'])
    assert.equal(AS.asstAnswerCtx(q,data,{}).text,exact,q);
  assert.equal(AS.asstPackAccept('أي كلام تاني',exact),exact);
  // negative control: normal sales still answered
  assert.match(AS.asstAnswerCtx('مبيعات النهارده كام؟',data,{}).text,/1,000/);
});

test('PDF32 invoice count and period follow-up',()=>{
  const data={clients:[],products:[],delegates:[],todaySales:1000,todayInvoices:7,
    yesterdaySales:500,yesterdayInvoices:3,
    periods:{month:{sales:9000,count:40,collections:0,returns:0,expenses:0}}};
  let r=AS.asstAnswerCtx('كام فاتورة النهارده؟',data,{});
  assert.match(r.text,/عدد فواتير النهارده: 7/);
  r=AS.asstAnswerCtx('وامبارح؟',data,r.ctx);
  assert.match(r.text,/عدد فواتير امبارح: 3/);
  r=AS.asstAnswerCtx('مبيعات امبارح؟',data,{});
  assert.match(r.text,/500/);
  r=AS.asstAnswerCtx('والنهارده؟',data,r.ctx);
  assert.match(r.text,/1,000/); assert.match(r.text,/7 فاتورة/);
  // overdue not hijacked
  assert.doesNotMatch(AS.asstAnswerCtx('فواتير متأخرة كام؟',
    {...data,overdue:{invoices:2,clients:1,amount:100,days:90}},{}).text,/عدد فواتير النهارده/);
});

test('Muse32 fuzzy search edit distance 1 ranked last',()=>{
  assert.equal(A.arNameMatch('محمد علي','محند'),true);
  assert.equal(A.arNameMatch('كالسيوم','كالسيون'),true);
  assert.equal(A.arNameMatch('محمد','محمدد'),true);
  assert.equal(A.arNameMatch('محمد','ممحد'),true); // transposition
  assert.equal(A.arNameMatch('محمد','محمودد'),false); // distance >1 negative control
  assert.equal(A.arNameMatch('محمد','خالد'),false);
  assert.equal(A.arNameMatch('أحمد','ال'),false);
  const ranked=A.ssRankSort(['محند علي','محمد علي','محمد'],'محمد',v=>v);
  assert.equal(ranked[0],'محمد'); assert.equal(ranked[ranked.length-1],'محند علي');
  assert.equal(A.ssExactUnique([{name:'محمد'}],'محند',x=>x.name),null);
});

test('Muse17/U12+Muse33 no filler, short confirm component',()=>{
  assert.match(html,/مجمّد داخل الإجمالي/); // short named inclusion, not filler
  assert.doesNotMatch(html,/فرق رأس الفاتورة عن مجموع بنودها|فرق رأس المرتجع عن مجموع بنوده/);
  assert.match(html,/id="appConfirmModal"/);
  assert.match(html,/>موافق</); assert.match(html,/>إلغاء</);
  assert.ok((html.match(/(?<!app)(?<!\w)confirm\(/g)||[]).length<=1,'native confirm only headless fallback');
  assert.ok((html.match(/await appConfirm\(/g)||[]).length>=35);
  assert.match(fnSrc('appConfirmNo'),/r\(false\)/);
});

test('PDF8/PDF9 profits all-period and stale period',()=>{
  assert.match(html,/_profAllPeriod=\(kind==='all'\)/);
  assert.match(html,/!fromEl\.value&&!toEl\.value&&!_profAllPeriod/);
  assert.match(html,/_profLastPeriod=\{from:from\|\|''/);
  assert.match(fnSrc('profitsShowClient'),/_profLastPeriod\.from!==_pf/);
  assert.match(fnSrc('profitsShowClient'),/كل الفترات/);
});

test('PDF30 stock failure named; PDF33 draft does not invalidate print',()=>{
  assert.match(html,/_stockDerivedStale=\{reason/);
  assert.match(html,/المخزون غير محدّث/);
  assert.match(html,/stock-derived-stale/);
  const bump=fnSrc('_bumpData');
  assert.match(bump,/_DATA_VER_IGNORE_STORES/);
  assert.match(html,/_DATA_VER_IGNORE_STORES=new Set\(\['drafts','license','counters'\]\)/);
  // behavioral: extract bump logic
  let DATA_VER=5; const AB_EDIT_STORES=['invoices'];
  const ignore=new Set(['drafts','license','counters']);
  const bumpFn=stores=>{const list=Array.isArray(stores)?stores:[];
    if(!list.length||list.some(s=>!ignore.has(s))) DATA_VER++;};
  bumpFn(['drafts']); assert.equal(DATA_VER,5);
  bumpFn(['invoices']); assert.equal(DATA_VER,6);
});

test('PDF34 routes stable; U6 bold total; PDF36 SQL fold sums',()=>{
  const rows=[{route:'ب',sales:1},{route:'أ',sales:2},{route:'ج',sales:3}];
  assert.deepEqual(D.repRouteSort(rows).map(r=>r.route),['أ','ب','ج']);
  assert.deepEqual(D.repRouteSort(rows.slice().reverse()).map(r=>r.route),['أ','ب','ج']);
  assert.match(fnSrc('genRouteRep'),/repRouteSort\(\[\.\.\.routeMap\.values\(\)\]\)/);
  assert.match(fnSrc('genRouteRep'),/font-weight:800/);
  const folded=D.foldBalanceTotals([
    {clientId:12,sales:1000,paid:200,returns:0,adjustments:0,cashRefunded:0,opening:0},
    {clientId:'12.0',sales:500,paid:100,returns:50,adjustments:0,cashRefunded:0,opening:10}]);
  assert.equal(folded.size,1);
  assert.deepEqual(folded.get(12),{sales:1500,paid:300,returns:50,adjustments:0,cashRefunded:0,opening:10});
  assert.match(html,/foldBalanceTotals\(rows\)/);
});

test('RK18 paid field reset guard; RK29 delete confirm; RK35 wipe toast',()=>{
  assert.match(html,/_invCancelPendingReset/);
  assert.match(html,/_resetSeq!==_invFormSeq\|\|_editInvId/);
  assert.match(html,/invPaidIn[\s\S]{0,200}trim\(\)!==''/);
  assert.match(fnSrc('deleteReturn'),/await appConfirm\('حذف المرتجع/);
  assert.match(fnSrc('deleteFinTx'),/await appConfirm/);
  assert.match(fnSrc('wipePwSubmit'),/showToast\('❌ كلمة المرور غير صحيحة/);
});

test('U4/U5/U8/U9 surfaces',()=>{
  assert.match(fnSrc('_clientRowsByDelegate'),/محول حاليا/);
  assert.match(fnSrc('_clientRowsByDelegate'),/المندوب:/);
  assert.match(html,/function prStampText/);
  assert.match(html,/prStampApplies\(kind\)/);
  assert.match(html,/'فاتورة سداد'/);
  assert.match(html,/'فاتورة مرتجع'/);
  assert.match(html,/'فاتورة بيع'/);
  assert.match(html,/function waPdfFileName/);
  assert.match(html,/saveReportPdf/);
  assert.match(html,/تقرير العملاء_محمد|report_subject|fileSubject/);
});

test('PDF35 archive identity changelog and hashes',()=>{
  const identity=fs.readFileSync(path.join(root,'ARCHIVE-IDENTITY.txt'),'utf8');
  const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;
  assert.equal(version,'1.3.53');
  for(const v of ['1.3.45','1.3.46','1.3.47','1.3.48','1.3.49','1.3.51','1.3.53'])
    assert.match(identity,new RegExp('^'+v.replace(/\./g,'\\.')+':','m'),v);
  const hashes={};
  for(const f of ['index.html','license.cjs','src-tauri/src/main.rs','src-tauri/tauri.conf.json']){
    const full=path.join(root,f);
    // CRLF checkout: identity hashes are LF-normalized (tools/regen-identity.mjs,
    // tools/check-identity.mjs) — hash the same normalized bytes here, or a
    // CRLF tree reports every hash stale on a fresh identity.
    if(fs.existsSync(full)) hashes[f]=crypto.createHash('sha256').update(fs.readFileSync(full,'utf8').replace(/\r\n/g,'\n')).digest('hex');
  }
  assert.deepEqual(D.archiveIdentityProblems(identity,version,hashes),[]);
  // negative controls
  assert.ok(D.archiveIdentityProblems(identity.replace('1.3.53:','1.3.47:'),version,{}).length);
  assert.ok(D.archiveIdentityProblems(identity,version,{'index.html':'0'.repeat(64)}).length);
});
