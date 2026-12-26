// Spec 1.2.0 suitable ideas implemented in held 1.3.28: identity appendix,
// compound questions, suppliers, routes, custom periods, average invoice.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/\r\n/g,'\n');
const core=html.split('/*B8-CORE-START*/')[1].split('/*B8-CORE-END*/')[0];
const A=new Function(core+';return{asstAnswerCtx,asstAnswer,asstPackAccept};')();
const data={
 clients:[{name:'محمد',remain:750,phone:'0111',route:'السلام'}],
 clientSales:[{name:'محمد',sales:3500,count:2}],delegateSales:[],delegates:[],
 products:[{name:'يوريا',price:950,stockDerived:3,minStock:10,lastSaleDays:5}],
 invoices:[{client:'محمد',net:1000,paid:400,date:'2026-12-01',ref:'11'},
   {client:'محمد',net:2500,paid:500,date:'2026-12-20',ref:'25'}],
 returnsRows:[{date:'2026-12-10',total:200}],collectionsRows:[{date:'2026-12-05',amount:300}],
 expensesRows:[{date:'2026-12-03',amount:150}],
 suppliers:[{name:'النور',balance:5000,purchases:9000,paid:4000}],
 routes:[{route:'السلام',clients:4,sales:20000,debt:6000}],
 today:'2026-12-26',todaySales:13000,todayInvoices:5,yesterdaySales:9000,yesterdayInvoices:4,totalDebt:750,
 custody:[],periods:{},monthCompare:{},overdue:{days:90,invoices:0,clients:0,amount:0,rows:[]}};
import {C as ACCT} from '../rikaz188/lib.mjs';
const ask=q=>A.asstAnswer(q,data,{});
test('identity appendix exact',()=>{
 for(const q of ['اسمك إيه؟','مين انت؟','انت مين؟','انت مين في البرنامج؟','مين عاملك؟'])
   assert.equal(ask(q),'مساعدك الشخصي من ريكاز',q);
 assert.match(ask('مين مالك برنامج ريكاز؟'),/مساعد داخل برنامج ريكاز/);
});
test('compound two questions',()=>{
 const r=ask('مبيعات اليوم كام وكام عليه محمد؟');
 assert.match(r,/13,000/); assert.match(r,/750/);
 const r2=ask('مبيعات اليوم كام؟ محمد عليه كام؟');
 assert.match(r2,/13,000/); assert.match(r2,/750/);
});
test('suppliers and routes',()=>{
 assert.match(ask('رصيد المورد النور كام؟'),/5,000/);
 assert.match(ask('مشتريات المورد النور'),/9,000/);
 assert.match(ask('خط السير السلام'),/6,000/);
 assert.match(ask('خطوط السير'),/السلام/);
});
test('custom periods and average',()=>{
 assert.match(ask('مبيعات من 2026-12-01 إلى 2026-12-31 كام؟'),/3,500/);
 assert.match(ask('مبيعات يوم 2026-12-20 كام؟'),/2,500/);
 assert.match(ask('تحصيلات من 2026-12-01 إلى 2026-12-31'),/1,200/);
 assert.match(ask('مرتجعات من 2026-12-01 إلى 2026-12-31'),/200/);
 assert.match(ask('مصروفات من 2026-12-01 إلى 2026-12-31'),/150/);
 assert.match(ask('مبيعات آخر 7 يوم كام؟'),/2,500/);
 assert.match(ask('متوسط الفاتورة كام؟'),/1,750/);
});
test('anti-misleading guards',()=>{
 assert.match(ask('توقع مبيعات الشهر الجاي'),/مش بقدر أتوقع/);
 assert.match(ask('مصروفات امبارح كام؟'),/مصروفات امبارح \(2026-12-25\): 0\.00/);
 assert.match(ask('الفرق بين مبيعات امبارح والنهارده؟'),/4,000/);
});

// ── 1.3.29 independent-verification defects ─────────────────────────────
// Hand-computed ledger scenario (December 2026, today 2026-12-26):
// invoices: محمد 1000/paid400 (1st) + 2500/500 (20th) + cancelled pair
// 800/800 (10th) & reversal -800/-800 (11th); frozen مجمد 2000/0 (5th);
// orphan 600/100 (6th); no-client 777 (excluded); future 9999 (Jan);
// 2026-11-28 محمد 400 (inside last-30, outside December/month).
// December ledger: sales 6100, count 4, paid-on-invoices 1000,
// collections 300-100=200 (no-client 5000 excluded) => collected 1200,
// collection % 19.7, average 1525, returns 200-50=150, expenses 380.
const d29={
 clients:[{name:'محمد',remain:750,route:'السلام'},
   {name:'مجمد',remain:2000,blacklisted:true,route:'السلام'},
   {name:'دائن',remain:-300,route:'السلام'}],
 clientSales:[],delegateSales:[],delegates:[],
 products:[{name:'يوريا',price:950,stockDerived:3,minStock:10,lastSaleDays:5}],
 invoices:[
  {id:1,client:'محمد',net:1000,paid:400,date:'2026-12-01',ref:'11'},
  {id:2,client:'محمد',net:2500,paid:500,date:'2026-12-20',ref:'25'},
  {id:3,client:'محمد',net:800,paid:800,date:'2026-12-10',ref:'13'},
  {id:31,client:'محمد',net:-800,paid:-800,date:'2026-12-11',kind:'reversal',reversalOf:3},
  {id:4,client:'مجمد',net:2000,paid:0,date:'2026-12-05',frozen:true},
  {id:5,client:'عميل يتيم (99)',net:600,paid:100,date:'2026-12-06',orphan:true},
  {id:7,client:null,net:777,paid:777,date:'2026-12-07'},
  {id:8,client:'محمد',net:400,paid:0,date:'2026-11-28'},
  {id:6,client:'محمد',net:9999,paid:0,date:'2027-01-05'}],
 returnsRows:[{date:'2026-12-10',total:200,client:'محمد'},
   {date:'2026-12-12',total:-50,client:'محمد',kind:'reversal',reversalOf:91}],
 collectionsRows:[{date:'2026-12-05',amount:300,client:'محمد'},
   {date:'2026-12-05',amount:5000,client:null},
   {date:'2026-12-06',amount:-100,client:'محمد',kind:'reversal',reversalOf:92}],
 expensesRows:[{date:'2026-12-25',amount:120,name:'بنزين'},
   {date:'2026-12-25',amount:80,name:'ضرائب'},
   {date:'2026-12-03',amount:150,name:'ضرائب'},
   {date:'2026-12-26',amount:30,name:'بنزين'}],
 suppliers:[{name:'النور',balance:5000,purchases:9000,paid:4000,opening:0,returns:0},
   {name:'النور الجديد',balance:-700,purchases:2000,paid:3300,opening:1000,returns:500,cashBack:100},
   {name:'مورد يتيم (77)',balance:900,purchases:900,paid:0,opening:0,returns:0,orphan:true},
   {name:'السلام',balance:100,purchases:100,paid:0,opening:0,returns:0},
   {name:'السلام',balance:200,purchases:200,paid:0,opening:0,returns:0}],
 routes:[{route:'السلام',clients:4,count:10,sales:20000,returns:1000,paid:9000,
     debt:6000,credit:400,periodLabel:'الشهر الحالي حتى اليوم',
     frozenNames:['مجمد'],orphanNames:['عميل يتيم (99)']},
   {route:'السلام الجديد',clients:1,count:2,sales:3000,debt:1000,
     periodLabel:'الشهر الحالي حتى اليوم'}],
 today:'2026-12-26',todaySales:0,todayInvoices:0,yesterdaySales:0,yesterdayInvoices:0,
 totalDebt:2450,custody:[],periods:{},monthCompare:{},
 overdue:{days:90,invoices:0,clients:0,amount:0,rows:[]}};
const ask29=q=>A.asstAnswer(q,d29,{});
test('1.3.29 period/average/collection% match the ledger (reversal/orphan/frozen)',()=>{
 assert.match(ask29('مبيعات من 2026-12-01 إلى 2026-12-31 كام؟'),/6,100\.00 جنيه \(4 فاتورة\)/);
 assert.match(ask29('مبيعات من 2026-12-01 إلى 2026-12-31 كام؟'),/مجمّد موسوم: مجمد/);
 assert.match(ask29('مبيعات من 2026-12-01 إلى 2026-12-31 كام؟'),/عميل يتيم/);
 assert.match(ask29('تحصيلات من 2026-12-01 إلى 2026-12-31'),/1,200\.00/);
 assert.match(ask29('نسبة التحصيل من 2026-12-01 إلى 2026-12-31'),/19\.7%/);
 assert.match(ask29('مرتجعات من 2026-12-01 إلى 2026-12-31'),/150\.00/);
 assert.match(ask29('مصروفات من 2026-12-01 إلى 2026-12-31'),/380\.00/);
 // named client inside a period is answered for that client only
 assert.match(ask29('مبيعات محمد من 2026-12-01 إلى 2026-12-31 كام؟'),/3,500\.00 جنيه \(2 فاتورة\)/);
 assert.match(ask29('مبيعات محمد الشهر ده كام؟'),/3,500\.00/);
 assert.match(ask29('نسبة تحصيل محمد من 2026-12-01 إلى 2026-12-31'),/31\.4%/);
 // average: future invoice excluded, cancelled pair excluded together;
 // overall = (1000+2500+2000+600+400)/5 = 1300
 assert.match(ask29('متوسط الفاتورة كام؟'),/1,300\.00 جنيه \(5 فاتورة/);
 assert.match(ask29('متوسط الفاتورة من 2026-12-01 إلى 2026-12-31'),/1,525\.00/);
 // last 30 days is 30 days (from 2026-11-27), not the calendar month
 assert.match(ask29('مبيعات آخر 30 يوم كام؟'),/آخر 30 يوم: 6,500\.00 جنيه \(5 فاتورة\)/);
 assert.match(ask29('مبيعات آخر ثلاثين يوم كام؟'),/6,500\.00/);
 assert.match(ask29('مبيعات الشهر ده كام؟'),/6,100\.00/);
});
test('1.3.29 routes match the report period, frozen/credit named',()=>{
 const r=ask29('خط السير السلام كام؟');
 assert.match(r,/مديونية 6,000\.00/); assert.match(r,/دائن 400\.00/);
 assert.match(r,/الشهر الحالي حتى اليوم، كما في تقرير خطوط السير/);
 assert.match(r,/مجمّد موسوم: مجمد/); assert.match(r,/عميل يتيم/);
 assert.doesNotMatch(r,/3,000\.00/); // السلام الجديد is a different route
 assert.match(ask29('خط السير السلام الجديد'),/3,000\.00/);
});
test('1.3.29 no silent swallow: compound forms and three questions',()=>{
 const two=ask29('مبيعات الشهر ده كام ومحمد عليه كام؟');
 assert.match(two,/6,100\.00/); assert.match(two,/750\.00/);
 const two2=ask29('مبيعات الشهر ده ومصروفات الشهر ده كام؟');
 assert.match(two2,/6,100\.00/); assert.match(two2,/380\.00/);
 const three=ask29('مبيعات الشهر ده كام؟ محمد عليه كام؟ مصروفات امبارح كام؟');
 assert.match(three,/6,100\.00/); assert.match(three,/750\.00/); assert.match(three,/200\.00/);
 assert.ok(three.indexOf('6,100')<three.indexOf('750')&&three.indexOf('750')<three.indexOf('200'));
 const unk=ask29('مبيعات الشهر ده كام؟ ايه رأيك في الجو؟');
 assert.match(unk,/6,100\.00/); assert.match(unk,/مش فاهمه/);
});
test('1.3.29 yesterday expenses and expense items',()=>{
 assert.match(ask29('مصروفات امبارح كام؟'),/200\.00/);
 assert.match(ask29('مصروفات أمس كام؟'),/200\.00/);
 assert.match(ask29('مصروفات الضرايب كام؟'),/230\.00/);
 assert.match(ask29('مصروفات الضرايب امبارح كام؟'),/80\.00/);
});
test('1.3.29 supplier sign, opening/returns, orphan, partial duplicate',()=>{
 const r=ask29('رصيد المورد النور الجديد كام؟');
 assert.doesNotMatch(r,/اسم مكرر/);
 assert.match(r,/لنا عند المورد/); assert.match(r,/افتتاحي 1,000\.00/);
 assert.match(r,/مرتجعات مشتريات 500\.00/);
 assert.match(ask29('رصيد المورد النور كام؟'),/دين على الشركة/);
 assert.match(ask29('الموردين كلهم كام؟'),/مورد يتيم \(77\)/);
 assert.match(ask29('رصيد المورد السلام كام؟'),/اسم مكرر/);
});
test('1.3.29 impossible date and market price',()=>{
 const r=ask29('مبيعات يوم 2026-02-30 كام؟');
 assert.match(r,/مش تاريخ حقيقي/); assert.doesNotMatch(r,/0\.00/);
 const m=ask29('سعر اليوريا في السوق كام؟');
 assert.match(m,/سعر السوق مش مسجل/); assert.match(m,/950\.00/);
 assert.match(m,/مش سعر سوق/);
});
test('1.3.29 identity exact for every phrasing, pack cannot rephrase it',()=>{
 for(const q of ['عرف بنفسك','من أنت؟','ما اسمك؟','مين اللي عملك؟','مين صممك؟',
   'انت تبع مين؟','اسمك إيه؟','مين انت؟','هويتك إيه؟'])
   assert.equal(ask29(q),'مساعدك الشخصي من ريكاز',q);
 assert.match(ask29('مين مالك البرنامج؟'),/مساعد داخل برنامج ريكاز/);
 assert.equal(A.asstPackAccept('أنا روبوت ذكي','مساعدك الشخصي من ريكاز'),
   'مساعدك الشخصي من ريكاز');
 // asstData wiring: report routes, orphan suppliers, reversal rows kept
 assert.match(html,/acctDelegateLedger\(book,_curFrom,td\(\)\)/);
 assert.match(html,/acctSupplierOrphans\(book\)/);
 assert.doesNotMatch(html,/_invoices=\(book\.invoices\|\|\[\]\)\.filter\(inv=>inv\.kind!=='reversal'\)/);
});
test('1.3.29 identity inside compound, market price with لام',()=>{
 const r=ask29('اسمك ايه ومبيعات الشهر ده كام؟');
 assert.match(r,/^مساعدك الشخصي من ريكاز مبيعات/); assert.match(r,/6,100\.00/);
 assert.match(ask29('سعر السوق لليوريا كام؟'),/950\.00/);
 assert.match(ask29('مبيعات آخر 30 يومًا كام؟'),/6,500\.00/);
});
// ── مقارنة آخر شهرين (مثال المالك): الشهر الأول ثم الثاني ثم المقارنة ──
// عبدالعظيم: نوفمبر كامل 10,000 (10 فواتير)، نفس أيام ديسمبر (حتى 26)
// من نوفمبر 8,000 (8)، ديسمبر حتى 26: 12,000 (9) => فرق عادل +4,000 (+50%).
const dCmp={...d29,compare2m:{
 prevLabel:'الشهر اللي فات كامل',curLabel:'الشهر الحالي حتى اليوم',
 prevFrom:'2026-11-01',prevTo:'2026-11-30',prevSameTo:'2026-11-26',
 curFrom:'2026-12-01',curTo:'2026-12-26',
 delegates:[
  {name:'عبدالعظيم محمد',prev:{sales:10000,count:10,collections:6000,returns:500,comm:300},
   prevSame:{sales:8000,count:8,collections:5000,returns:400,comm:250},
   cur:{sales:12000,count:9,collections:7000,returns:200,comm:350}},
  {name:'سامي',prev:{sales:4000,count:4,collections:4000,returns:0,comm:200},
   prevSame:{sales:4000,count:4,collections:4000,returns:0,comm:200},
   cur:{sales:2000,count:2,collections:1000,returns:0,comm:50}},
  {name:'بلا مندوب',prev:{sales:1000,count:1},prevSame:{sales:1000,count:1},cur:{sales:500,count:1}}],
 clients:[{name:'محمد',prev:{sales:3000,count:3},prevSame:{sales:2500,count:2},cur:{sales:3500,count:2}}],
 total:{prev:{sales:15000,count:15,collections:10000,returns:500,comm:500},
  prevSame:{sales:13000,count:13,collections:9000,returns:400,comm:450},
  cur:{sales:14500,count:12,collections:8000,returns:200,comm:400}}}};
const askCmp=q=>A.asstAnswer(q,dCmp,{});
test('delegate last-two-months comparison, understood not memorized',()=>{
 for(const q of ['قارن مبيعات المندوب عبدالعظيم آخر شهرين',
   'مبيعات عبدالعظيم الشهر ده والشهر اللي فات قارنهم',
   'المندوب عبدالعظيم باع آخر شهرين كام، الشهر الأول والثاني والفرق؟',
   'أداء المندوب عبدالعظيم آخر شهرين زاد ولا قل؟',
   'عبدالعظيم مبيعاته في الشهرين اللي فاتوا عاملة إيه؟']){
   const r=askCmp(q);
   assert.match(r,/الشهر الأول \(الشهر اللي فات كامل، 2026-11-01 إلى 2026-11-30\): 10,000\.00 جنيه \(10 فاتورة\)/,q+' => '+r);
   assert.match(r,/الشهر الثاني \(الشهر الحالي حتى اليوم، 2026-12-01 إلى 2026-12-26\): 12,000\.00 جنيه \(9 فاتورة\)/,q);
   assert.match(r,/المقارنة العادلة بنفس عدد الأيام من الشهر الأول \(حتى 2026-11-26\): 8,000\.00/,q);
   assert.match(r,/الفرق: \+4,000\.00 جنيه \(\+50\.0%\) — زادت/,q);
   assert.ok(r.indexOf('الشهر الأول')<r.indexOf('الشهر الثاني'),q);
 }
 // metric follows the question: collections / commission (collected only)
 assert.match(askCmp('قارن تحصيلات المندوب عبدالعظيم آخر شهرين'),/تحصيلات مندوب عبدالعظيم/);
 assert.match(askCmp('قارن تحصيلات المندوب عبدالعظيم آخر شهرين'),/الفرق: \+2,000\.00/);
 const comm=askCmp('عمولة المندوب عبدالعظيم آخر شهرين قارنها');
 assert.match(comm,/عمولة مندوب عبدالعظيم/); assert.match(comm,/على المحصّل فعليًا فقط/);
 assert.match(comm,/الفرق: \+100\.00/);
 // client comparison and no-name total + delegates, nothing swallowed
 assert.match(askCmp('قارن مبيعات العميل محمد آخر شهرين'),/مبيعات عميل محمد/);
 const all=askCmp('قارن مبيعات آخر شهرين');
 assert.match(all,/إجمالي الشركة كلها/); assert.match(all,/عبدالعظيم محمد/);
 assert.match(all,/سامي/); assert.doesNotMatch(all,/بلا مندوب —/);
 // unknown delegate name asks, never invents
 assert.match(askCmp('قارن مبيعات المندوب آخر شهرين'),/مندوب مين/);
 // asstData builds it from the ledgers themselves, three windows
 assert.match(html,/acctDelegateLedger\(book,_prevFrom,_prevMonthEnd\)/);
 assert.match(html,/acctDelegateLedger\(book,_prevFrom,_prevTo\)/);
 assert.match(html,/compare2m:_compare2m/);
});
// ── ترتيب عام: أحسن/أقل خط، أحسن عميل، أعلى عميل عند مندوب ──────────
const dRank={...dCmp,
 delegateRoutes:{month:{label:'الشهر الحالي حتى اليوم',rows:[
   {name:'عبدالعظيم محمد',routes:[
     {route:'السلام',sales:9000,paid:3000,returns:0,count:6},
     {route:'النصر',sales:3000,paid:6500,returns:0,count:3},
     {route:'الهدى',sales:1000,paid:500,count:1}]},
   {name:'سامي',routes:[{route:'السلام',sales:2000,paid:2000,count:2}]}]},
  prevMonth:{label:'الشهر اللي فات كامل',rows:[
   {name:'عبدالعظيم محمد',routes:[{route:'النصر',sales:8000,paid:8000,count:8}]}]},
  last30:{label:'آخر 30 يوم',rows:[]},all:{label:'كل المسجل حتى اليوم',rows:[]}},
 delegatePeriods:{month:[
   {name:'عبدالعظيم محمد',sales:13000,count:10,collections:10000,returns:0,comm:500,routes:[]},
   {name:'سامي',sales:2000,count:2,collections:2000,returns:0,comm:100,routes:[]}]},
 clientPeriods:{month:[
   {name:'محمد',sales:7000,count:4,collections:4000,returns:0,debt:3000},
   {name:'سارة',sales:9000,count:5,collections:9000,returns:0,debt:0},
   {name:'منى',sales:1000,count:1,collections:0,returns:0,debt:1000}]},
 delegateClients:{month:[
   {delegate:'عبدالعظيم محمد',client:'محمد',sales:7000,count:4,collections:4000,returns:0},
   {delegate:'عبدالعظيم محمد',client:'منى',sales:1000,count:1,collections:0,returns:0},
   {delegate:'سامي',client:'سارة',sales:9000,count:5,collections:9000,returns:0}]}};
const askRank=q=>A.asstAnswer(q,dRank,{});
test('best route for delegate X: sales and collection separately',()=>{
 for(const q of ['ايه احسن خط سير للمندوب عبدالعظيم؟',
   'أعلى خط مبيعات عند عبدالعظيم واعلى خط تحصيل؟',
   'خطوط عبدالعظيم انهي احسن واحد فيهم؟']){
   const r=askRank(q);
   assert.match(r,/أعلى خط مبيعات: خط السلام \(9,000\.00 جنيه، 6 فاتورة\)/,q+' => '+r);
   assert.match(r,/أعلى خط تحصيل: خط النصر \(6,500\.00 جنيه\)/,q);
 }
 const low=askRank('اقل خط عند المندوب عبدالعظيم؟');
 assert.match(low,/أقل خط مبيعات: خط الهدى/); assert.match(low,/أقل خط تحصيل: خط الهدى/);
 assert.match(askRank('اسوأ خط سير في الشركة؟'),/أقل خط مبيعات: خط الهدى/);
 assert.match(askRank('احسن خط سير الشهر اللي فات للمندوب عبدالعظيم؟'),
   /الشهر اللي فات كامل.*أعلى خط مبيعات: خط النصر/);
});
test('best customer company / for delegate X, variants',()=>{
 for(const q of ['مين احسن عميل مبيعات في الشركة؟','اعلى عميل مبيعات عندنا مين؟',
   'اكتر عميل بياخد مننا؟']){
   const r=askRank(q);
   assert.match(r,/أعلى عميل مبيعات في الشركة كلها.*سارة \(9,000\.00/,q+' => '+r);
 }
 for(const q of ['اعلى عميل مبيعات عند المندوب عبدالعظيم مين؟',
   'احسن عميل عند عبدالعظيم؟','اكبر عميل بيبيع له عبدالعظيم؟']){
   const r=askRank(q);
   assert.match(r,/أعلى عميل مبيعات عند المندوب عبدالعظيم محمد.*محمد \(7,000\.00/,q+' => '+r);
 }
 assert.match(askRank('اقل عميل مبيعات في الشركة؟'),/أقل عميل مبيعات.*منى/);
 assert.match(askRank('اعلى مندوب مبيعات مين؟'),/أعلى مندوب مبيعات.*عبدالعظيم محمد \(13,000\.00/);
 assert.match(askRank('اقل مندوب تحصيل؟'),/أقل مندوب تحصيل.*سامي/);
 // wiring: delegate routes/clients built from the ledgers in asstData
 assert.match(html,/delegateRoutes:_delegateRoutes/);
 assert.match(html,/delegateClients:_delegateClients/);
 assert.match(html,/acctReturnAllocations\(r,_invById\)/);
});

// ── جولة مراجعة ثانية 1.3.29 (مراجعان مستقلان على لقطة أقدم) ──────────
// Hand numbers: Dec sales 9,100 (محمد 3,500 + كريم حسن 2,000 + أحمد سمير
// 600 + مجمد 2,000 + يتيم 600 + بلا عميل 777 خارجة + نوفمبر 400 خارجة).
const dR2={
 clients:[{id:1,name:'محمد',remain:750,route:'السلام'},
  {id:2,name:'كريم حسن',remain:1000,route:'السلام'},
  {id:3,name:'أحمد سمير',remain:500,route:'النصر'},
  {id:4,name:'أحمد محمود',remain:700,route:'النصر'},
  {id:5,name:'مجمد',remain:2000,blacklisted:true,route:'السلام'},
  {id:6,name:'عميل الخط القديم',remain:5000,route:'القديم'}],
 clientSales:[],delegateSales:[{name:'كريم حسن',comm:450,payable:150}],
 delegates:[{id:7,name:'كريم حسن'},{id:8,name:'سامي حسن'}],
 products:[{name:'يوريا',price:950,stockDerived:3,minStock:10,lastSaleDays:5},
  {name:'يوريا محببة',price:1100,stockDerived:8,minStock:10,lastSaleDays:2}],
 invoices:[
  {id:1,client:'محمد',clientId:1,net:1000,paid:400,date:'2026-12-01'},
  {id:2,client:'محمد',clientId:1,net:2500,paid:500,date:'2026-12-20'},
  {id:3,client:'كريم حسن',clientId:2,net:2000,paid:1000,date:'2026-12-10',delegate:'كريم حسن',delegateId:7},
  {id:4,client:'أحمد سمير',clientId:3,net:600,paid:600,date:'2026-12-11'},
  {id:5,client:'مجمد',clientId:5,net:2000,paid:0,date:'2026-12-05',frozen:true},
  {id:6,client:'عميل يتيم (99)',clientId:99,net:600,paid:100,date:'2026-12-06',orphan:true},
  {id:7,client:null,clientId:null,net:777,paid:777,date:'2026-12-07'},
  {id:8,client:'محمد',clientId:1,net:400,paid:0,date:'2026-11-28'}],
 returnsRows:[{date:'2026-12-10',total:200,client:'محمد',clientId:1,docId:1},
  {date:'2026-12-12',total:100,client:'كريم حسن',clientId:2,docId:2},
  {date:'2026-12-13',total:50,client:'محمد',clientId:1,docId:3}],
 collectionsRows:[{date:'2026-12-05',amount:300,client:'محمد',clientId:1},
  {date:'2026-12-15',amount:800,client:'كريم حسن',clientId:2,delegate:'كريم حسن',delegateId:7}],
 expensesRows:[{date:'2026-12-25',amount:120,name:'بنزين'},
  {date:'2026-12-25',amount:90,name:'ضرائب'},
  {date:'2026-12-25',amount:700,name:'ضرائب عقارية'},
  {date:'2026-12-03',amount:150,name:'ضرائب ورسوم'}],
 suppliers:[{name:'النور',balance:5000,purchases:9000,paid:4000,opening:0,returns:0},
  {name:'النور الجديد',balance:-700,purchases:2000,paid:3300,opening:1000,returns:500,cashBack:100},
  {name:'الشرق الأوسط',balance:3000,purchases:3000,paid:0,opening:0,returns:0},
  {name:'الأدنى',balance:2000,purchases:2000,paid:0,opening:0,returns:0},
  {name:'مصفى',balance:0,purchases:1000,paid:1000,opening:0,returns:0}],
 supplierRows:{purchases:[{supplier:'النور',date:'2026-12-10',net:4000,paid:1000,kind:''},
   {supplier:'النور',date:'2026-11-10',net:5000,paid:3000,kind:''}],
  payments:[{supplier:'النور',date:'2026-12-15',amount:500}],returns:[]},
 routes:[{route:'السلام',clients:3,count:5,sales:7500,returns:300,paid:2600,debt:3750,credit:300,
     periodLabel:'الشهر الحالي حتى اليوم',frozenNames:['مجمد'],orphanNames:['عميل يتيم (99)']},
  {route:'القديم',clients:0,count:0,sales:0,paid:0,debt:5000,credit:0,
     periodLabel:'الشهر الحالي حتى اليوم',noMovement:true}],
 today:'2026-12-26',todaySales:0,todayInvoices:0,yesterdaySales:0,yesterdayInvoices:0,
 totalDebt:9950,custody:[],
 periods:{month:{sales:9100,count:6,collections:3700,returns:350,retCount:3,expenses:1060,
    frozenNames:['مجمد'],orphanNames:['عميل يتيم (99)']},
  last30:{sales:9500,count:7,collections:3700,returns:350,retCount:3,expenses:1060,
    frozenNames:['مجمد'],orphanNames:['عميل يتيم (99)']}},
 monthCompare:{},overdue:{days:90,invoices:0,clients:0,amount:0,rows:[]},
 delegatePeriods:{month:[{name:'كريم حسن',sales:2000,count:1,collections:1800,returns:100,comm:90,routes:[]},
   {name:'سامي',sales:600,count:1,collections:600,returns:0,comm:30,routes:[]}]},
 clientPeriods:{month:[]},delegateClients:{month:[]},
 delegateRoutes:{month:{label:'الشهر الحالي حتى اليوم',rows:[]}}};
const askR2=q=>A.asstAnswer(q,dR2,{});
test('r2-أ unknown/first-name in period never answers company total',()=>{
 const multi=askR2('مبيعات أحمد الشهر ده');
 assert.match(multi,/أحمد سمير/); assert.match(multi,/أحمد محمود/);
 assert.doesNotMatch(multi,/9,100/);
 const unk=askR2('مبيعات خالد الشهر ده');
 assert.match(unk,/خالد.*مش معروف/); assert.doesNotMatch(unk,/9,100/);
 // كريم حسن is both client and delegate: clarify, never company total
 const both=askR2('مبيعات كريم الشهر ده');
 assert.match(both,/عميل كريم حسن، مندوب كريم حسن/); assert.doesNotMatch(both,/9,100/);
 const one=askR2('مبيعات سامي الشهر ده');
 assert.match(one,/للمندوب سامي حسن/); assert.match(one,/الاسم المسجل الوحيد المطابق: سامي حسن/);
 assert.doesNotMatch(one,/9,100/);
 // duplicate real name: each separately by id, never merged
 const dupData={...dR2,clients:[{id:1,name:'محمد',remain:750,route:'السلام'},
   {id:2,name:'محمد',remain:300,route:'النصر'}],delegates:[],
  invoices:[{id:1,client:'محمد',clientId:1,net:1000,paid:0,date:'2026-12-01'},
   {id:2,client:'محمد',clientId:2,net:2000,paid:0,date:'2026-12-02'}]};
 const dup=A.asstAnswer('مبيعات محمد الشهر ده',dupData,{});
 assert.match(dup,/اسم مكرر/); assert.match(dup,/خط السلام\): 1,000\.00/);
 assert.match(dup,/خط النصر\): 2,000\.00/); assert.doesNotMatch(dup,/مجموعهم/);
});
test('r2-ب route with debt and no movement shows with its debt',()=>{
 const r=askR2('خط السير القديم');
 assert.match(r,/بلا حركة في فترة التقرير/); assert.match(r,/مديونية 5,000\.00/);
 assert.match(askR2('خطوط السير'),/خط القديم:.*مديونية 5,000\.00/);
 assert.match(askR2('خط السير السلام'),/مديونية 3,750\.00/);
 assert.match(askR2('خط السير المجهول'),/مفيش خط سير مسجل باسم/);
 // asstData seeds no-movement routes and debt covers every route client
 assert.match(html,/noMovement:true/);
 assert.match(html,/clients:_perLed\.rows\.filter\(r=>r\.docCount>0\)\.length/);
});
test('r2-ج no-client documents earn no commission anywhere',()=>{
 const dl={id:7,name:'كريم',commRate:10};
 const clients=[{id:1,name:'محمد',delegateId:7}];
 const invs=[{id:1,clientId:1,delegateId:7,net:1000,paid:400,date:'2026-12-01',commRate:10},
  {id:2,clientId:null,delegateId:7,net:5000,paid:5000,date:'2026-12-02',commRate:10}];
 const cols=[{id:1,clientId:1,delegateId:7,amount:600,date:'2026-12-05',commRate:10},
  {id:2,clientId:null,delegateId:7,amount:3000,date:'2026-12-06',commRate:10}];
 // collected 1,000 at 10% = 100; with no-client docs it used to be 900
 assert.equal(ACCT.acctCommission(invs,[],cols,dl,null,null,[],clients).comm,100);
 assert.equal(ACCT.acctCommission([invs[0]],[],[cols[0]],dl,null,null,[],clients).comm,100);
 // overpayment excess still earns; a return still claws back
 const over=[{id:1,clientId:1,delegateId:7,net:1000,paid:1500,date:'2026-12-01',commRate:10}];
 assert.equal(ACCT.acctCommission(over,[],[],dl,null,null,[],clients).comm,150);
 assert.equal(ACCT.acctCommission(over,
   [{id:1,clientId:1,delegateId:7,total:200,date:'2026-12-10'}],[],dl,null,null,[],clients).comm,130);
});
test('r2-د standard periods name frozen/orphan from real periods data',()=>{
 for(const q of ['مبيعات الشهر ده كام؟','مبيعات آخر 30 يوم كام؟','نسبة التحصيل الشهر ده',
   'متوسط الفاتورة الشهر ده','مرتجعات الشهر ده كام؟']){
   const r=askR2(q);
   assert.match(r,/مجمّد موسوم: مجمد/,q+' => '+r);
   assert.match(r,/عميل يتيم/,q+' => '+r);
 }
 assert.match(askR2('مرتجعات الشهر ده كام؟'),/350\.00 جنيه \(3 مرتجع\)/);
 // the note does not leak into an expenses answer
 assert.doesNotMatch(askR2('مصروفات الشهر ده كام؟'),/مجمّد|يتيم/);
 assert.match(html,/retCount:L\.retCount,frozenNames:fz,orphanNames:or/);
});
test('r2-هـ commission period, both phrasings, collected only',()=>{
 assert.match(askR2('عمولة كريم حسن الشهر ده'),/عمولة المندوب كريم حسن الشهر الحالي حتى اليوم: 90\.00/);
 const r=askR2('عمولة كريم حسن على مبيعات الشهر ده');
 assert.match(r,/عمولة المندوب كريم حسن.*90\.00/); assert.doesNotMatch(r,/مبيعات الشهر الحالي حتى اليوم للعميل/);
 assert.match(askR2('عمولة كريم الشهر ده'),/90\.00/);
 assert.match(askR2('عمولة كريم حسن كام؟'),/450\.00.*كل المسجل حتى النهارده/);
});
test('r2-و expenses longest/multi/bare/partial',()=>{
 assert.match(askR2('مصروفات ضرائب عقارية امبارح'),/700\.00/);
 assert.match(askR2('مصروفات البنزين والضرايب امبارح'),/210\.00.*بنزين 120\.00.*ضرائب 90\.00/);
 assert.match(askR2('الضرايب امبارح كام؟'),/مصروفات ضرائب امبارح.*90\.00/);
 const partialData={...dR2,expensesRows:[{date:'2026-12-25',amount:150,name:'ضرائب ورسوم'}]};
 const r=A.asstAnswer('مصروفات الضرايب كام؟',partialData,{});
 assert.match(r,/ضرائب ورسوم.*150\.00/); assert.doesNotMatch(r,/مفيش/);
 assert.match(A.asstAnswer('الضرايب كام؟',partialData,{}),/150\.00/);
});
test('r2-ز identity phrasings, owner+identity order, pack guard',()=>{
 for(const q of ['عرفنا بنفسك','قدم نفسك','مين اللي أنشأك؟','مين مخترعك؟',
   'انت من صنع مين؟','انت تبع شركة ايه؟','مين مالكك؟','صاحب الشركة مين؟',
   'الشركة دي بتاعة مين؟','انت روبوت ولا بني آدم؟','انت ذكاء اصطناعي؟','بتشتغل عند مين؟'])
   assert.equal(askR2(q),'مساعدك الشخصي من ريكاز',q);
 for(const q of ['اسمك ايه؟ مين مالك البرنامج؟','اسمك ايه ومين مالك البرنامج؟']){
   const r=askR2(q);
   assert.match(r,/^مساعدك الشخصي من ريكاز أنا مساعد داخل برنامج ريكاز\.$/,q+' => '+r);
 }
 assert.match(askR2('مين مالك البرنامج؟'),/مساعد داخل برنامج ريكاز/);
 // pack: identity claim swapped in, direction flipped — both rejected
 assert.equal(A.asstPackAccept('أنا روبوت ذكي. مساعدك الشخصي من ريكاز مبيعات: 9,100.00 جنيه',
   'مساعدك الشخصي من ريكاز مبيعات: 9,100.00 جنيه'),'');
 assert.equal(A.asstPackAccept('دين علينا للمورد: 700.00 جنيه',
   'رصيد المورد النور الجديد: لنا عند المورد 700.00 جنيه'),'');
 assert.equal(A.asstPackAccept('رصيد محمد: 750.00 جنيه (دائن).',
   'رصيد محمد: 750.00 جنيه (مدين).'),'');
 assert.match(A.asstPackAccept('المورد النور الجديد لنا عنده 700.00 جنيه',
   'رصيد المورد النور الجديد: لنا عند المورد 700.00 جنيه'),/700/);
});
test('r2-ح market price matching and labelling',()=>{
 for(const q of ['سعر السوق لليوريا المحببة','سعر اليوريا المحببة في السوق']){
   const r=askR2(q);
   assert.match(r,/يوريا محببة.*1,100\.00/,q+' => '+r);
   assert.match(r,/مش سعر سوق/,q);
 }
 for(const q of ['اليوريا بكام بره؟','سعر اليوريا عند المنافسين']){
   const r=askR2(q);
   assert.match(r,/سعر السوق مش مسجل/,q+' => '+r);
   assert.match(r,/950\.00.*مش سعر سوق/,q);
 }
 assert.match(askR2('سعر اليوريا المحببة كام؟'),/يوريا محببة: السعر 1,100\.00/);
});
test('r2-ط Arabic-digit dates, impossible date, last week dated',()=>{
 assert.match(askR2('مبيعات يوم ٢٠٢٦-١٢-٢٠ كام؟'),/2,500\.00/);
 const bad=askR2('مبيعات يوم ٢٠٢٦-٠٢-٣٠ كام؟');
 assert.match(bad,/مش تاريخ حقيقي/); assert.doesNotMatch(bad,/0\.00/);
 assert.match(askR2('مبيعات يوم 30 فبراير 2026 كام؟'),/مش تاريخ حقيقي/);
 // today Sat 2026-12-26: last week Sat 19th to Fri 25th, sales 2,500
 assert.match(askR2('مبيعات الأسبوع اللي فات كام؟'),
   /الأسبوع اللي فات \(من 2026-12-19 إلى 2026-12-25\): 2,500\.00/);
});
test('r2-ي supplier pair/owed/period, profit, weather part named',()=>{
 const pair=askR2('رصيد مورد الشرق الأوسط والأدنى');
 assert.match(pair,/الشرق الأوسط: الرصيد 3,000\.00/);
 assert.match(pair,/الأدنى: الرصيد 2,000\.00/);
 const owed=askR2('الموردين اللي ليهم فلوس عندنا');
 assert.match(owed,/النور: الرصيد 5,000\.00/);
 assert.doesNotMatch(owed,/النور الجديد/); assert.doesNotMatch(owed,/مصفى/);
 const per=askR2('مشتريات المورد النور من 2026-12-01 إلى 2026-12-31');
 assert.match(per,/مشتريات المورد النور من 2026-12-01 إلى 2026-12-31: 4,000\.00/);
 assert.match(per,/الرصيد الحالي كله: 5,000\.00/);
 const prof=askR2('مبيعات الشهر ده وربحها كام؟');
 assert.doesNotMatch(prof,/9,100/); assert.match(prof,/غير مصرح لي أن أتكلم فيها/);
 const w=askR2('مبيعات الشهر ده كام؟ الجو حلو النهارده');
 assert.match(w,/9,100\.00/); assert.match(w,/الجو حلو النهارده.*مش فاهمه/);
});

// ── جولة إصلاح ثالثة 1.3.29 (مدقق إغلاق مستقل: 3 عيوب + ملاحظتان) ─────
// Hand numbers: route أسوان sales 9,999 / debt 8,888; الجيزة 100 (lowest
// with movement); النيل 2,000; الفارغ zero/no movement; الأول 7,000;
// الأقل 8,000; الإقليم 9,000. حسن علي sales 6,000, عاقل 1,234, صفر zero.
// Supplier النور 3,500 only («النور الجديد» NOT registered here).
const dR3={
 clients:[{id:1,name:'حسن علي',remain:3100,route:'أسوان',phone:'0111'},
  {id:2,name:'عاقل',remain:234,route:'النيل'}],
 clientSales:[{name:'حسن علي',sales:6000,count:3}],
 delegateSales:[{name:'وليد',comm:400,payable:100,sales:5000,count:2}],
 delegates:[{id:7,name:'وليد'}],
 products:[{name:'يوريا محببة',price:1100,stockDerived:8,minStock:10,lastSaleDays:2}],
 invoices:[{id:1,client:'حسن علي',clientId:1,net:6000,paid:1000,date:'2026-12-10'},
  {id:2,client:'عاقل',clientId:2,net:1234,paid:1000,date:'2026-12-11'}],
 returnsRows:[],collectionsRows:[],expensesRows:[],
 suppliers:[{name:'النور',balance:3500,purchases:3500,paid:0,opening:0,returns:0}],
 routes:[{route:'أسوان',clients:2,count:3,sales:9999,paid:1111,debt:8888,credit:0,
     periodLabel:'الشهر الحالي حتى اليوم'},
  {route:'الجيزة',clients:1,count:1,sales:100,paid:50,debt:50,credit:0,
     periodLabel:'الشهر الحالي حتى اليوم'},
  {route:'النيل',clients:1,count:1,sales:2000,paid:500,debt:1500,credit:0,
     periodLabel:'الشهر الحالي حتى اليوم'},
  {route:'الأول',clients:1,count:2,sales:7000,paid:700,debt:700,credit:0,
     periodLabel:'الشهر الحالي حتى اليوم'},
  {route:'الأقل',clients:1,count:2,sales:8000,paid:800,debt:800,credit:0,
     periodLabel:'الشهر الحالي حتى اليوم'},
  {route:'الإقليم',clients:1,count:2,sales:9000,paid:900,debt:900,credit:0,
     periodLabel:'الشهر الحالي حتى اليوم'},
  {route:'الفارغ',clients:0,count:0,sales:0,paid:0,debt:0,credit:0,
     periodLabel:'الشهر الحالي حتى اليوم',noMovement:true}],
 delegateRoutes:{month:{label:'الشهر الحالي حتى اليوم',rows:[{name:'وليد',routes:[
   {route:'أسوان',sales:9999,paid:1111,count:3},{route:'الجيزة',sales:100,paid:50,count:1},
   {route:'النيل',sales:2000,paid:500,count:1},{route:'الأول',sales:7000,paid:700,count:2},
   {route:'الأقل',sales:8000,paid:800,count:2},{route:'الإقليم',sales:9000,paid:900,count:2}]}]}},
 clientPeriods:{month:[{name:'حسن علي',sales:6000,count:3,collections:1000,debt:3100},
   {name:'صفر',sales:0,count:0,collections:0,debt:0}]},
 delegatePeriods:{month:[{name:'وليد',sales:5000,count:2,collections:2000,returns:0,comm:200,routes:[]}]},
 delegateClients:{month:[]},
 today:'2026-12-26',todaySales:0,todayInvoices:0,yesterdaySales:0,yesterdayInvoices:0,
 totalDebt:3334,custody:[{name:'وليد',rows:[{name:'يوريا محببة',qty:2}],loadedToday:[]}],
 periods:{},monthCompare:{},overdue:{days:90,invoices:0,clients:0,amount:0,rows:[]}};
const askR3=q=>A.asstAnswer(q,dR3,{});
test('r3-1 «أسوان» is a route name, not «أسوأ» ranking',()=>{
 for(const q of ['خط السير أسوان','خط أسوان كام؟','مديونية خط أسوان']){
   const r=askR3(q);
   assert.match(r,/خط أسوان:.*مبيعات 9,999\.00/,q+' => '+r);
   assert.match(r,/مديونية 8,888\.00/,q);
   assert.doesNotMatch(r,/أقل خط/,q);
 }
 // explicit ranking still ranks
 for(const q of ['أسوأ خط في الشركة','أقل خط في الشركة','الأقل خط في الشركة']){
   const r=askR3(q);
   assert.match(r,/أقل خط مبيعات: خط الجيزة \(100\.00/,q+' => '+r);
 }
 // unregistered أسوان: said so with the list, never a silent ranking
 const noAswan={...dR3,routes:dR3.routes.filter(r=>r.route!=='أسوان'),
  delegateRoutes:{month:{label:'الشهر الحالي حتى اليوم',rows:[{name:'وليد',routes:[
   {route:'الجيزة',sales:100,paid:50,count:1}]}]}}};
 const un=A.asstAnswer('خط أسوان كام؟',noAswan,{});
 assert.match(un,/مفيش خط سير مسجل باسم «اسوان»/);
 assert.match(un,/الخطوط المسجلة: الجيزة، النيل/);
 assert.doesNotMatch(un,/أقل خط/);
 // same mechanism, other names a ranking word could eat
 assert.match(askR3('خط الأول كام؟'),/خط الأول:.*مبيعات 7,000\.00/);
 assert.match(askR3('خط الأقل كام؟'),/خط الأقل:.*مبيعات 8,000\.00/);
 assert.match(askR3('خط الإقليم كام؟'),/خط الإقليم:.*مبيعات 9,000\.00/);
 assert.doesNotMatch(askR3('خط الأول كام؟'),/أعلى خط/);
 // «عاقل» contains «اقل» as a substring: still that client, no ranking
 const aq=askR3('مبيعات العميل عاقل الشهر ده');
 assert.match(aq,/للعميل عاقل: 1,234\.00/); assert.doesNotMatch(aq,/أقل عميل/);
});
test('r3-2 longer unregistered name never silently answers the shorter',()=>{
 const cases=[
  ['رصيد المورد النور الجديد كام؟','النور الجديد','مورد «النور»',/3,500/],
  ['خط السير النيل الجديد','النيل الجديد','خط سير «النيل»',/2,000/],
  ['مبيعات حسن علي الجديد الشهر ده','حسن علي الجديد','عميل «حسن علي»',/6,000/],
  ['عمولة وليد الجديد','وليد الجديد','مندوب «وليد»',/400\.00/],
  ['سعر اليوريا المحببة الجديدة','اليوريا المحببة الجديدة','صنف «يوريا محببة»',/1,100/],
  ['مديونية حسن علي الجديد','حسن علي الجديد','عميل «حسن علي»',/3,100/],
  ['رصيد حسن علي الجديد','حسن علي الجديد','عميل «حسن علي»',/3,100/],
  ['موبايل حسن علي الجديد','حسن علي الجديد','عميل «حسن علي»',/0111/],
  ['مخزون اليوريا المحببة الجديدة','اليوريا المحببة الجديدة','صنف «يوريا محببة»',/المخزون 8/],
  ['عهدة وليد الجديد','وليد الجديد','مندوب «وليد»',/qty|يوريا محببة 2/],
 ];
 for(const [q,asked,closest,figure] of cases){
   const r=askR3(q);
   assert.ok(r.includes('الاسم «'+asked+'» مش مسجل'),q+' => '+r);
   assert.ok(r.includes('الأقرب المسجل '+closest),q+' => '+r);
   assert.doesNotMatch(r,figure,q+' => '+r);
 }
 // reverse direction preserved: the longer REGISTERED name wins
 const sup=ask29('رصيد المورد النور الجديد كام؟');
 assert.match(sup,/لنا عند المورد/); assert.doesNotMatch(sup,/مش مسجل|اسم مكرر/);
 assert.match(ask29('خط السير السلام الجديد'),/خط السلام الجديد:.*3,000\.00/);
 assert.match(askR2('مصروفات ضرائب عقارية امبارح'),/700\.00/);
 // compound: warning kept, second question still answered
 const comp=askR3('مبيعات حسن علي الجديد الشهر ده؟ مبيعات عاقل الشهر ده كام؟');
 assert.match(comp,/حسن علي الجديد.*مش مسجل/); assert.match(comp,/1,234\.00/);
});
test('r3-3 pack guard catches دائن flip and amount moved between tags',()=>{
 // (أ) مديونية/مدين -> دائن, same amount: rejected
 assert.equal(A.asstPackAccept('رصيد حسن: 3,100.00 جنيه (دائن)',
   'الفلوس اللي على حسن: 3,100.00 جنيه (مديونية/مدين)'),'');
 assert.equal(A.asstPackAccept('رصيد حسن: 3,100.00 جنيه (دائن)',
   'الفلوس اللي على حسن: 3,100.00 جنيه (مديونية)'),'');
 // (ب) amounts swapped between مديونية and دائن: rejected
 assert.equal(A.asstPackAccept('خط السلام: مديونية 500.00 جنيه ودائن 5,700.00 جنيه',
   'خط السلام: مديونية 5,700.00 جنيه ودائن 500.00 جنيه'),'');
 // (ج) لنا عند <-> علينا flips: rejected both ways
 assert.equal(A.asstPackAccept('دين علينا للمورد: 700.00 جنيه',
   'رصيد المورد النور الجديد: لنا عند المورد 700.00 جنيه'),'');
 assert.equal(A.asstPackAccept('لنا عند المورد: 700.00 جنيه',
   'رصيد المورد النور: دين علينا للمورد 700.00 جنيه'),'');
 // (د) sound rephrasing, same direction and amounts: accepted
 assert.match(A.asstPackAccept('خط السلام: دائن 500.00 جنيه ومديونية 5,700.00 جنيه',
   'خط السلام: مديونية 5,700.00 جنيه ودائن 500.00 جنيه'),/5,700/);
 assert.match(A.asstPackAccept('المورد النور الجديد لنا عنده 700.00 جنيه',
   'رصيد المورد النور الجديد: لنا عند المورد 700.00 جنيه'),/700/);
 assert.match(A.asstPackAccept('حسن مدين بـ3,100.00 جنيه',
   'الفلوس اللي على حسن: 3,100.00 جنيه (مديونية/مدين)'),/3,100/);
});
test('r3-4 identity phrasings exact',()=>{
 for(const q of ['هل انت انسان؟','انت تابع لريكاز؟','نفسك تعرفنا بيك؟'])
   assert.equal(askR3(q),'مساعدك الشخصي من ريكاز',q);
});
test('r3-5 lowest ranking labelled «بين اللي ليهم حركة في الفترة»',()=>{
 // zero route الفارغ / zero client صفر exist but ranking data is the
 // ledger movement rows, so the answer names that scope explicitly
 const route=askR3('أسوأ خط في الشركة');
 assert.match(route,/\(بين اللي ليهم حركة في الفترة\) — أقل خط مبيعات: خط الجيزة/);
 assert.doesNotMatch(route,/الفارغ/);
 const cust=askR3('أقل عميل مبيعات في الشركة؟');
 assert.match(cust,/أقل عميل مبيعات في الشركة كلها في الشهر الحالي حتى اليوم \(بين اللي ليهم حركة في الفترة\): حسن علي/);
 assert.doesNotMatch(cust,/صفر/);
 const del=askRank('اقل مندوب تحصيل؟');
 assert.match(del,/بين المناديب اللي لهم حركة في الفترة/);
});

// ── جولة إصلاح رابعة 1.3.29 (مدقق مستقل: عيبان مؤكدان) ────────────────
// Hand numbers: أسوان 9,999 highest with movement, الجيزة 100 lowest;
// ranking-word routes الأكبر 7,000 / الأحسن 8,000 / الأعلى 6,000.
const dR4A={...dR3,
 routes:[...dR3.routes,
  {route:'الأكبر',clients:1,count:2,sales:7000,paid:700,debt:700,credit:0,
   periodLabel:'الشهر الحالي حتى اليوم'},
  {route:'الأحسن',clients:1,count:2,sales:8000,paid:800,debt:800,credit:0,
   periodLabel:'الشهر الحالي حتى اليوم'},
  {route:'الأعلى',clients:1,count:2,sales:6000,paid:600,debt:600,credit:0,
   periodLabel:'الشهر الحالي حتى اليوم'}],
 delegateRoutes:{month:{label:'الشهر الحالي حتى اليوم',rows:[{name:'وليد',routes:[
   ...dR3.delegateRoutes.month.rows[0].routes,
   {route:'الأكبر',sales:7000,paid:700,count:2},
   {route:'الأحسن',sales:8000,paid:800,count:2},
   {route:'الأعلى',sales:6000,paid:600,count:2}]}]}}};
const askR4A=q=>A.asstAnswer(q,dR4A,{});
test('r4-1 bare route ranking ranks, scope labelled; named routes by name',()=>{
 // bare forms (no qualifier after «خط») rank exactly like qualified ones
 for(const q of ['أسوأ خط','أقل خط','ايه أسوأ خط؟','مين أسوأ خط؟']){
   const r=askR4A(q);
   assert.match(r,/\(بين اللي ليهم حركة في الفترة\) — أقل خط مبيعات: خط الجيزة \(100\.00/,q+' => '+r);
   assert.doesNotMatch(r,/خطوط السير \(/,q);
 }
 for(const q of ['أحسن خط','أعلى خط','مين أعلى خط؟','أكبر خط','أفضل خط']){
   const r=askR4A(q);
   assert.match(r,/\(بين اللي ليهم حركة في الفترة\) — أعلى خط مبيعات: خط أسوان \(9,999\.00/,q+' => '+r);
   assert.doesNotMatch(r,/خطوط السير \(/,q);
 }
 // qualified forms unchanged, same scope label
 assert.match(askR4A('أسوأ خط في الشركة'),/أقل خط مبيعات: خط الجيزة \(100\.00/);
 assert.match(askR4A('أحسن خط سير الشهر ده'),/أعلى خط مبيعات: خط أسوان \(9,999\.00/);
 // registered route أسوان still answered by its name, never a ranking
 for(const q of ['خط السير أسوان','خط أسوان كام؟']){
   const r=askR4A(q);
   assert.match(r,/خط أسوان:.*مبيعات 9,999\.00/,q+' => '+r);
   assert.doesNotMatch(r,/أقل خط|أعلى خط/,q);
 }
 // a route NAMED a ranking word, asked by name after «خط», is that route
 for(const [q,fig] of [['خط الأكبر كام؟','7,000'],['خط السير الأحسن','8,000'],
     ['مديونية خط الأعلى','6,000'],['خط الأحسن','8,000'],['خط الأعلى','6,000']]){
   const r=askR4A(q);
   assert.match(r,new RegExp('مبيعات '+fig+'\\.00'),q+' => '+r);
   assert.doesNotMatch(r,/أعلى خط مبيعات|أقل خط مبيعات/,q);
 }
});
// Hand numbers: فادي comm 100 / فادي حسن 250 (period 90); سليم رزق debt
// 1,111 / سليم رزق الدين 2,222, sales 3,000 / 4,444; النور 5,000 owed by
// company / النور الجديد -700 لنا عند; السلام 7,500 / السلام الجديد 3,000;
// ضرائب 90 / ضرائب عقارية 700; يوريا 950 / يوريا محببة 1,100.
const dR4B={
 clients:[{id:1,name:'سليم رزق',remain:1111,route:'النيل',phone:'0101'},
  {id:2,name:'سليم رزق الدين',remain:2222,route:'النيل',phone:'0102'}],
 clientSales:[{name:'سليم رزق',sales:3000,count:2},
  {name:'سليم رزق الدين',sales:4444,count:3}],
 delegateSales:[{name:'فادي',comm:100,payable:10,sales:1000,count:1},
  {name:'فادي حسن',comm:250,payable:20,sales:2500,count:2}],
 delegates:[{id:7,name:'فادي'},{id:8,name:'فادي حسن'}],
 products:[{name:'يوريا',price:950,stockDerived:3,minStock:10,lastSaleDays:5},
  {name:'يوريا محببة',price:1100,stockDerived:8,minStock:10,lastSaleDays:2}],
 invoices:[{id:1,client:'سليم رزق',clientId:1,net:3000,paid:0,date:'2026-12-10',ref:'5'},
  {id:2,client:'سليم رزق الدين',clientId:2,net:4444,paid:0,date:'2026-12-11',ref:'6'}],
 returnsRows:[],collectionsRows:[],
 expensesRows:[{date:'2026-12-25',amount:90,name:'ضرائب'},
  {date:'2026-12-25',amount:700,name:'ضرائب عقارية'}],
 suppliers:[{name:'النور',balance:5000,purchases:9000,paid:4000,opening:0,returns:0},
  {name:'النور الجديد',balance:-700,purchases:2000,paid:3300,opening:0,returns:0}],
 routes:[{route:'السلام',clients:3,count:5,sales:7500,paid:2600,debt:3750,credit:0,
     periodLabel:'الشهر الحالي حتى اليوم'},
  {route:'السلام الجديد',clients:1,count:2,sales:3000,paid:900,debt:1000,credit:0,
     periodLabel:'الشهر الحالي حتى اليوم'}],
 delegateRoutes:{month:{label:'الشهر الحالي حتى اليوم',rows:[
  {name:'فادي',routes:[{route:'السلام',sales:1000,paid:500,count:1}]},
  {name:'فادي حسن',routes:[{route:'السلام الجديد',sales:2500,paid:900,count:2}]}]}},
 clientPeriods:{month:[]},
 delegatePeriods:{month:[{name:'فادي',sales:1000,count:1,collections:500,comm:50,routes:[]},
  {name:'فادي حسن',sales:2500,count:2,collections:900,comm:90,routes:[]}]},
 delegateClients:{month:[]},
 compare2m:{prevLabel:'الشهر اللي فات كامل',curLabel:'الشهر الحالي حتى اليوم',
  prevFrom:'2026-11-01',prevTo:'2026-11-30',prevSameTo:'2026-11-26',
  curFrom:'2026-12-01',curTo:'2026-12-26',
  delegates:[{name:'فادي',prev:{sales:500,count:1},prevSame:{sales:500,count:1},cur:{sales:1000,count:1}},
   {name:'فادي حسن',prev:{sales:1000,count:1},prevSame:{sales:1000,count:1},cur:{sales:2500,count:2}}],
  clients:[{name:'سليم رزق',prev:{sales:1000,count:1},prevSame:{sales:1000,count:1},cur:{sales:3000,count:2}},
   {name:'سليم رزق الدين',prev:{sales:2000,count:1},prevSame:{sales:2000,count:1},cur:{sales:4444,count:3}}],
  total:{prev:{sales:3000,count:2},prevSame:{sales:3000,count:2},cur:{sales:7444,count:5}}},
 today:'2026-12-26',todaySales:0,todayInvoices:0,yesterdaySales:0,yesterdayInvoices:0,
 totalDebt:3333,
 custody:[{name:'فادي',rows:[{name:'يوريا',qty:1}],loadedToday:[]},
  {name:'فادي حسن',rows:[{name:'يوريا محببة',qty:2}],loadedToday:[]}],
 periods:{},monthCompare:{},overdue:{days:90,invoices:0,clients:0,amount:0,rows:[]}};
const askR4B=q=>A.asstAnswer(q,dR4B,{});
test('r4-2 longest full name answered alone on every surface, no partial «اسم مكرر»',()=>{
 // [question, expected figure, shorter name's figure that must NOT appear]
 const cases=[
  ['عمولة فادي حسن',/عمولة المندوب فادي حسن: 250\.00/,/100\.00/],
  ['عمولة فادي حسن الشهر ده',/عمولة المندوب فادي حسن الشهر الحالي حتى اليوم: 90\.00/,/50\.00/],
  ['مديونية سليم رزق الدين',/سليم رزق الدين: 2,222\.00/,/1,111\.00/],
  ['سليم رزق الدين عليه كام؟',/سليم رزق الدين: 2,222\.00/,/1,111\.00/],
  ['رصيد سليم رزق الدين',/رصيد سليم رزق الدين: 2,222\.00/,/1,111\.00/],
  ['موبايل سليم رزق الدين',/موبايل سليم رزق الدين: 0102/,/0101/],
  ['آخر فاتورة سليم رزق الدين',/آخر فاتورة لـسليم رزق الدين: 2026-12-11، 4,444\.00/,/3,000\.00/],
  ['مبيعات سليم رزق الدين',/إجمالي مبيعات عميل سليم رزق الدين: 4,444\.00/,/3,000\.00/],
  ['إجمالي مبيعات فادي حسن',/إجمالي مبيعات مندوب فادي حسن: 2,500\.00/,/1,000\.00/],
  ['مبيعات سليم رزق الدين الشهر ده',/للعميل سليم رزق الدين: 4,444\.00/,/3,000\.00/],
  ['قارن مبيعات المندوب فادي حسن آخر شهرين',/مبيعات مندوب فادي حسن/,/مندوب فادي —/],
  ['قارن مبيعات العميل سليم رزق الدين آخر شهرين',/مبيعات عميل سليم رزق الدين/,/عميل سليم رزق —/],
  ['أحسن خط للمندوب فادي حسن',/للمندوب فادي حسن .*أعلى خط مبيعات: خط السلام الجديد \(2,500\.00/,/اسم مكرر/],
  ['رصيد المورد النور الجديد كام؟',/المورد النور الجديد: الرصيد -700\.00.*لنا عند المورد/,/5,000\.00/],
  ['خط السير السلام الجديد',/خط السلام الجديد:.*مبيعات 3,000\.00/,/7,500\.00/],
  ['مصروفات ضرائب عقارية امبارح',/مصروفات ضرائب عقارية امبارح \(2026-12-25\): 700\.00/,/90\.00/],
  ['سعر اليوريا المحببة',/يوريا محببة: السعر 1,100\.00/,/950\.00/],
  ['مخزون اليوريا المحببة',/يوريا محببة: السعر 1,100\.00 جنيه، المخزون 8/,/950\.00/],
  ['عهدة فادي حسن',/عهدة فادي حسن .*يوريا محببة 2/,/يوريا 1/],
 ];
 for(const [q,want,notWant] of cases){
   const r=askR4B(q);
   assert.match(r,want,q+' => '+r);
   assert.doesNotMatch(r,notWant,q+' => '+r);
   assert.doesNotMatch(r,/اسم مكرر/,q+' => '+r);
 }
 // the shorter exact name alone still answers that person alone
 assert.match(askR4B('عمولة فادي'),/عمولة المندوب فادي: 100\.00/);
 assert.doesNotMatch(askR4B('عمولة فادي'),/اسم مكرر/);
 assert.match(askR4B('مديونية سليم رزق'),/سليم رزق: 1,111\.00/);
 assert.doesNotMatch(askR4B('مديونية سليم رزق'),/اسم مكرر/);
 // both names mentioned separately: both figures shown, none dropped
 const both=askR4B('عمولة فادي وفادي حسن');
 assert.match(both,/عمولة المندوب فادي: 100\.00/);
 assert.match(both,/عمولة المندوب فادي حسن: 250\.00/);
 // genuinely ambiguous first name only: «اسم مكرر» with both matches
 const amb=askR4B('مديونية سليم');
 assert.match(amb,/اسم مكرر/); assert.match(amb,/1,111\.00/);
 assert.match(amb,/2,222\.00/);
 // true same-name duplicate: «اسم مكرر», each match with its own figure
 const dup={...dR4B,
  delegateSales:[...dR4B.delegateSales,
   {name:'فادي حسن',comm:999,payable:99,sales:9999,count:9}],
  clients:[...dR4B.clients,
   {id:3,name:'سليم رزق الدين',remain:3333,route:'النيل',phone:'0103'}]};
 const dc=A.asstAnswer('عمولة فادي حسن',dup,{});
 assert.match(dc,/اسم مكرر/); assert.match(dc,/250\.00/);
 assert.match(dc,/999\.00/); assert.doesNotMatch(dc,/100\.00/);
 const dd=A.asstAnswer('مديونية سليم رزق الدين',dup,{});
 assert.match(dd,/اسم مكرر/); assert.match(dd,/2,222\.00/);
 assert.match(dd,/3,333\.00/); assert.doesNotMatch(dd,/1,111\.00/);
});
test('emoji moderate: thanks red heart, question topic emoji, identity bare',()=>{
 const count=s=>[...s.matchAll(/\p{Extended_Pictographic}/gu)].length;
 const th=ask('شكرا'); assert.match(th,/العفو/); assert.ok(th.includes('❤️'),th);
 assert.equal(count(th),1,th);
 assert.ok(ask('تسلم').includes('❤️'));
 const sales=ask('مبيعات اليوم كام؟'); assert.match(sales,/13,000/);
 assert.equal(count(sales),1,sales); assert.ok(sales.startsWith('💰'),sales);
 const debt=ask('محمد عليه كام؟'); assert.equal(count(debt),1,debt);
 assert.ok(debt.startsWith('📒'),debt);
 const compound=ask('مبيعات اليوم كام وكام عليه محمد؟');
 assert.ok(count(compound)<=2,compound);
 assert.equal(ask('اسمك إيه؟'),'مساعدك الشخصي من ريكاز');
 const unknown=ask('الجو عامل ايه النهارده في الشارع؟');
 assert.ok(count(unknown)<=1,unknown);
});
