import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const html=fs.readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const seg=(a,b)=>html.split(a)[1].split(b)[0];
const n2=v=>{const x=Number(v);return Number.isFinite(x)?Math.sign(x)*Math.round((Math.abs(x)+Number.EPSILON)*100)/100:0;};
const esc=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const fmt=v=>n2(v).toFixed(2);
const remLabel=v=>n2(v)>0?'مدين':n2(v)<0?'دائن (له)':'مسدد';
const acctId=v=>(v===null||v===undefined||v==='')?null:(/^[+-]?\d+(\.0+)?$/.test(String(v).trim())?Number(v):String(v).trim());
const acctKey=v=>{const x=acctId(v);return x===null?'':String(x);};
const acctSameId=(a,b)=>{const x=acctId(a),y=acctId(b);return x!==null&&y!==null&&String(x)===String(y);};
const C={delegates:[{id:10,name:'أحمد'},{id:11,name:'محمود'}],
  clients:[{id:1},{id:2},{id:3,blacklisted:true},{id:5,blacklisted:true}]};

// real grouping + table code from index.html
const tables=new Function('C','n2','esc','fmt','remLabel','acctSameId','acctKey',
  'function _clientRowsTable'+seg('function _clientRowsTable','// note17: daily-report')
  +';return{_clientRowsTable,_clientRowsByDelegate};')(C,n2,esc,fmt,remLabel,acctSameId,acctKey);
const row=(name,delegateId,closing,extra={})=>({name,delegateId,closing,route:'خط أ',
  opening:0,sales:closing,returnsGross:0,retDeducted:0,cashRefund:0,paid:0,adjNet:0,
  movement:closing,docCount:closing?1:0,frozen:false,orphan:false,...extra});

async function genClRep(dlVal,rows){
  const out={innerHTML:''}; let opts=null;
  const fn=new Function('document','_repPeriod','_repVal','acctId','_rangeRefusal','acctLoadBook',
    'acctClientLedger','_ledgerCards','_clientRowsByDelegate','_repCols','fmt','periodTxt',
    '_frozenNamed','_orphanNamed','waSnapLedger',
    'async function genClRep()'+seg('async function genClRep()','function printClRep')+';return genClRep;')(
    {getElementById:()=>out},()=>({from:'2026-12-01',to:'2026-12-31'}),()=>dlVal,acctId,()=>false,
    async()=>({}),(_b,o)=>{opts=o;return{rows,total:{},frozen:{debit:900,credit:0,closing:900},orphanRows:[]};},
    ()=>'',tables._clientRowsByDelegate,()=>new Set(),fmt,()=>'ديسمبر',()=>'',()=>'',()=>{});
  await fn(); return {html:out.innerHTML,opts};
}

test('customers report: chosen delegate filters other delegates zero rows, keeps his zero customer, transferred/orphan figures foot',async()=>{
  const rows=[row('عميل أحمد',10,1000),row('عميل أحمد الصفري',10,0),
    row('عميل أحمد المجمّد',10,900,{frozen:true}),
    row('عميل محمود الصفري',11,0),row('عميل منقول لمحمود',11,700),
    row('عميل يتيم',null,50,{orphan:true})];
  const {html:out,opts}=await genClRep('10',rows);
  assert.equal(opts.delegateId,10); assert.equal(opts.bl,'current');
  assert.ok(out.includes('المندوب: <b>أحمد</b> (5 عميل)'));
  assert.ok(out.includes('ختامي بدون مجمّد: <b>1750.00</b>'),out); // 1000+0+700+50, frozen 900 out
  for(const name of ['عميل أحمد','عميل أحمد الصفري','عميل أحمد المجمّد','عميل منقول لمحمود','عميل يتيم'])
    assert.ok(out.includes(name),name);
  assert.ok(!out.includes('عميل محمود الصفري'));
  assert.equal((out.match(/🧑‍💼 المندوب:/g)||[]).length,1);
});

test('customers report: all delegates grouped in registered order, subtotals foot to total',async()=>{
  const rows=[row('بلا مندوب عميل',null,20),row('عميل محمود',11,300),
    row('عميل أحمد',10,1000),row('عميل مندوب يتيم',99,40)];
  const {html:out,opts}=await genClRep('',rows);
  assert.equal(opts.delegateId,null);
  const at=s=>out.indexOf(s);
  assert.ok(at('المندوب: <b>أحمد</b>')<at('المندوب: <b>محمود</b>'));
  assert.ok(at('المندوب: <b>محمود</b>')<at('المندوب: <b>بلا مندوب</b>'));
  assert.ok(at('المندوب: <b>بلا مندوب</b>')<at('مندوب يتيم (99)'));
  for(const sub of ['1000.00','300.00','20.00','40.00'])
    assert.ok(out.includes('ختامي بدون مجمّد: <b>'+sub+'</b>'),sub); // sum 1360
  assert.ok(html.includes('id="rClDl"'));
  assert.match(html,/\['rDailyDl','rMonthDl','rClDl'/); // delegate filter populated
});

test('customers report: chosen delegate with no customers shows empty table, no crash',async()=>{
  const {html:out}=await genClRep('10',[row('عميل محمود الصفري',11,0)]);
  assert.ok(out.includes('لا توجد بيانات'));
});

// real routes report code from index.html
async function genRouteRep(vals,cols){
  const out={innerHTML:''};
  const rt=(route,count,sales,returnsGross,retDeducted,cashRefund,paid,movement)=>
    ({route,count,sales,returnsGross,retDeducted,cashRefund,paid,movement});
  const dled={rows:[
    {delegateId:10,routes:[rt('خط أ',2,1000,100,80,20,600,320),rt('خط ب',3,500,50,50,0,200,250)]},
    {delegateId:11,routes:[rt('خط أ',1,200,0,0,0,200,0)]}]};
  const fn=new Function('document','_repPeriod','_repVal','acctId','_rangeRefusal','acctLoadBook',
    'acctClientLedger','acctDelegateLedger','acctSameId','n2','_repCols','_ledgerCards','esc','fmt',
    'periodTxt','_clientRowsTable','_frozenNamed','_orphanNamed','waSnapLedger',
    'async function genRouteRep()'+seg('async function genRouteRep()','function printRouteRep')+';return genRouteRep;')(
    {getElementById:()=>out},()=>({from:'2026-12-01',to:'2026-12-31'}),id=>vals[id]||'',acctId,
    ()=>false,async()=>({}),()=>({total:{},rows:[],orphanRows:[]}),()=>dled,acctSameId,n2,
    ()=>cols,()=>'',esc,fmt,()=>'ديسمبر',()=>'',()=>'',()=>'',()=>{});
  await fn(); return out.innerHTML;
}

test('routes report: bold total row sums displayed routes incl optional columns',async()=>{
  const out=await genRouteRep({},new Set(['retDeducted','cashRefund','movement']));
  // count 2+3+1=6, sales 1700, returns 150, deducted 130, cash 20, paid 1000, movement 570
  assert.ok(out.includes('<tfoot><tr style="font-weight:800"><td><b>الإجمالي</b></td>'
    +'<td><b>6</b></td><td><b>1700.00</b></td><td><b>150.00</b></td>'
    +'<td><b>130.00</b></td><td><b>20.00</b></td><td><b>1000.00</b></td>'
    +'<td><b>570.00</b></td></tr></tfoot>'),out);
});

test('routes report: total row follows delegate+route filter, core columns only',async()=>{
  const out=await genRouteRep({rRtDl:'10',rRtRoute:'خط ب'},new Set());
  assert.ok(out.includes('<td><b>الإجمالي</b></td><td><b>3</b></td><td><b>500.00</b></td>'
    +'<td><b>50.00</b></td><td><b>200.00</b></td>'),out);
  assert.ok(!out.includes('<b>خط أ</b>'));
});

// real existing-ledger debt total from index.html
test('dashboard debt: totalDebt excludes blacklist, includes orphan, never nets credit',()=>{
  const remains={1:1000,2:-200,3:500,4:300,5:-100};
  const BAL=new Map(Object.keys(remains).map(k=>[Number(k),{}]));
  const debt=new Function('BAL','C','clRemain','acctSameId','n2',
    'function _balTotals()'+seg('function _balTotals()','function totalFrozenCredit(){ return _balTotals().frozenCredit; }')
    +';return{totalDebt,totalCredit};')(BAL,C,cid=>remains[cid]||0,acctSameId,n2);
  assert.equal(debt.totalDebt(),1300);   // 1000 + orphan 300; blacklisted 500 out
  assert.equal(debt.totalCredit(),200);  // credit separate, not netted
});

test('dashboard card: returns-today replaced by total debts excluding blacklist',()=>{
  assert.ok(html.includes('<div class="sl">إجمالي المديونيات</div><div class="sv" id="s7">'));
  assert.ok(!html.includes('مرتجعات إجمالية اليوم'));
  const dash=seg('async function refreshDash()','// ═══════════════════════════════════════════════════════════\n//  INVOICE FORM');
  assert.match(dash,/getElementById\('s7'\)\.innerHTML=fmt\(totalDebt\(\)\)/);
  assert.ok(dash.includes('بدون القائمة السوداء'));
  assert.ok(!/getElementById\('s7'\)[^;]*returnsGross/.test(dash));
});

test('version bumped to 1.3.50',()=>{
  const pkg=JSON.parse(fs.readFileSync(new URL('../../package.json',import.meta.url),'utf8'));
  assert.equal(pkg.version,'1.3.50');
  assert.ok(html.includes("const APP_VERSION = '1.3.50';"));
});
