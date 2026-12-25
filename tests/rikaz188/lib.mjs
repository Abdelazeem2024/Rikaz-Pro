// Rikaz 1.1.90 harness: reuse 1.1.87 extraction + new pure cores.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { C as C187, WA, CUST, story, snapshot, html, fnSrc, n2, isoDate, retNet, adjNet } from '../rikaz187/lib.mjs';
export { WA, CUST, story, snapshot, html, fnSrc, n2 };
const segC=(a,b)=>{const i=html.indexOf(a);const j=html.indexOf(b,i);return html.slice(i,j);};
export const C=new Function('n2','isoDate','retNet','adjNet',
  segC('/*B25-CORE-START*/','/*B25-CORE-END*/')
  +';return {acctId,acctSameId,acctKey,acctNormRec,acctBookNorm,acctDocSort,acctLastSale,'
  +'acctConsumptionProblems,acctCommission,acctCollectionAllocationProblems,acctPeriodLedger,'
  +'acctExpensesReport,acctSupplierLedger,acctInventory,acctCashLedger,acctClientLedger,'
  +'acctDelegateLedger,acctPerfLedger,acctProductLedger,acctAging,acctFifoOpen,acctReversalDoc,acctSplitExact,'
  +'acctCsvSafe,acctCollectionReceiptBalances,acctBookProblems,acctValidateDoc,acctFreezeLegacyCommRates,'
  +'acctNumStrict,acctCleanName,acctEditStale,acctDashSeries,ACCT_MAX_AMOUNT,acctEditGuardProblems};')
  (n2,isoDate,retNet,adjNet);
const seg=(a,b)=>{const i=html.indexOf(a);if(i<0)throw new Error('marker '+a);const j=html.indexOf(b,i);if(j<0)throw new Error('marker '+b);return html.slice(i,j);};
export const B1=new Function(seg('/*B1-CORE-START*/','/*B1-CORE-END*/')
  +';return {B1_STORES,B1_EXTRA_STORES,B1_LOCAL_KEYS,B1_SECRET_SETTINGS,b1ValidateBackup,'
  +'b1SanitizeSettings,b1Counters,b1NormalizeLegacy,b1SecretsInExport,b1EncryptBackup,'
  +'b1DecryptBackup,b1Diff,b1Stable,b1FindDangerKeys,b1SettingsErrors,b1CoerceSettings,'
  +'b1ParseBackupText,b1DepthExceeded,b1CleanText,b1IdOk,b1NumStrict};')();
export const B67=new Function(seg('/*B67-CORE-START*/','/*B67-CORE-END*/')
  +';return {licTrialDaysLeft,licRestorePlan,licClockPlan:typeof licClockPlan!=="undefined"?licClockPlan:null};')();
export const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'../..');
export const readTree=p=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');
