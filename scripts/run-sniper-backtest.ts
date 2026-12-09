import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { runSniperBacktest, validateCandles, type SessionName } from "../src/lib/research/sniper/engine";
import type { Candle } from "../src/lib/types";

const args:Record<string,string>={};
for(let i=2;i<process.argv.length;i++){
  if(!process.argv[i].startsWith("--")) continue;
  const key=process.argv[i].slice(2),value=process.argv[i+1];
  if(!value||value.startsWith("--")) throw new Error(`Missing value for --${key}`);
  args[key]=value;i++;
}
const input=resolve(args.input??"data/BTCUSDT_1h.csv");
const output=resolve(args.output??"reports/sniper-btcusdt-1h.json");
const interval=args.interval??"1h";
const candleMinutes=interval==="1h"?60:interval==="30m"?30:interval==="15m"?15:interval==="5m"?5:NaN;
if(!Number.isFinite(candleMinutes)) throw new Error("Supported intervals: 5m, 15m, 30m, 1h");
const validSessions:SessionName[]=["sydney","asia","london","new_york","overlap","off"];
const allowedSessions=args.sessions?args.sessions.split(",").map(x=>x.trim()) as SessionName[]:[];
if(allowedSessions.some(x=>!validSessions.includes(x))||new Set(allowedSessions).size!==allowedSessions.length){
  throw new Error(`Invalid --sessions value. Allowed values: ${validSessions.join(",")}`);
}
const raw=await readFile(input,"utf8");
const lines=raw.trim().split(/\r?\n/);
const rows=lines[0].toLowerCase().includes("timestamp")?lines.slice(1):lines;
const candles:Candle[]=rows.filter(Boolean).map((line,index)=>{
  const c=line.split(",").map(Number);
  if(c.length<6||!c.slice(0,6).every(Number.isFinite)) throw new Error(`Invalid CSV row ${index+2}`);
  let t=c[0];if(t<100_000_000_000)t*=1000;
  return {t,o:c[1],h:c[2],l:c[3],c:c[4],v:c[5]};
});
validateCandles(candles);
const result=runSniperBacktest(candles,{candleMinutes,allowedSessions});
const report={
  schemaVersion:1,
  generatedAt:new Date().toISOString(),
  symbol:args.symbol??"BTCUSDT",
  market:"Binance Spot",
  interval,
  candleCount:candles.length,
  dataIntegrity:"strictly ordered unique timestamps and valid OHLCV",
  newsCalendar:"NOT PROVIDED — this report is explicitly unfiltered for economic news",
  parameterPolicy:"fixed documented defaults; no optimization or parameter search",
  configuration:"DEFAULT_SNIPER_CONFIG",
  allowedSessions:allowedSessions.length?allowedSessions:"ALL",
  sessionFilterSemantics:"Restricts new entries only; existing positions remain managed and may exit outside allowed sessions.",
  sessionResolutionWarning:interval==="1h"?"Hourly candles cannot resolve the 09:30 New York boundary exactly; session labels are hourly approximations.":"Session labels use candle timestamps and IANA time zones.",
  ...result,
  warnings:[
    "No verified historical economic-news calendar was supplied; event windows are not filtered.",
    "1h candles cannot resolve the 09:30 New York opening range; ORB is intentionally disabled at this resolution.",
    "On 1h data, the 09:30 New York session boundary is approximate because candles are hourly.",
    "Estimated OHLCV delta/CVD is not aggressor-side exchange order flow.",
    "Absorption is not measured from trades or order-book depth in this run.",
    "A single full-position exit is simulated; Pine TP1/TP2/TP3 drawings are not partial fills.",
    "This is a fixed-rule historical diagnostic, not an untouched forward test and not evidence of future profitability."
  ]
};
await mkdir(dirname(output),{recursive:true});
await writeFile(output,JSON.stringify(report,null,2)+"\n","utf8");
console.log(JSON.stringify({
  report:output,symbol:report.symbol,market:report.market,interval,sessions:report.allowedSessions,
  sessionFilterSemantics:report.sessionFilterSemantics,sessionResolutionWarning:report.sessionResolutionWarning,
  candles:candles.length,from:new Date(result.dataFrom).toISOString(),to:new Date(result.dataTo).toISOString(),
  initialCapital:result.initialCapital,finalEquity:Number(result.finalEquity.toFixed(2)),
  returnPct:Number(result.returnPct.toFixed(4)),buyHoldReturnPct:Number(result.buyHoldReturnPct.toFixed(4)),
  maxDrawdownPct:Number(result.maxDrawdownPct.toFixed(4)),trades:result.trades.length,
  wins:result.wins,losses:result.losses,winRatePct:Number(result.winRatePct.toFixed(2)),
  profitFactor:result.profitFactor===null?null:Number(result.profitFactor.toFixed(4)),
  totalFees:Number(result.totalFees.toFixed(4)),exposurePct:Number(result.exposurePct.toFixed(2)),
  sharpe:result.sharpe===null?null:Number(result.sharpe.toFixed(4)),
  buySignals:result.buySignals,rejectedByNews:result.rejectedByNews,rejectedBySession:result.rejectedBySession,
  sessionBreakdown:result.sessionBreakdown,regimeBreakdown:result.regimeBreakdown,
  newsCalendar:"UNFILTERED",orb:"DISABLED_AT_1H"
},null,2));
