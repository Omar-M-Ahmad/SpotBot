import {
  buildSniperFeatures, classifySession, runSniperBacktest, validateCandles, DEFAULT_SNIPER_CONFIG,
} from "../src/lib/research/sniper/engine";
import type { Candle } from "../src/lib/types";

let passed=0,failed=0;
function check(name:string,condition:boolean,detail:string):void{
  if(condition){passed++;console.log(`PASS — ${name}: ${detail}`);}
  else{failed++;console.error(`FAIL — ${name}: ${detail}`);}
}
function fixture(count=600):Candle[]{
  const start=Date.UTC(2024,0,1);
  const closes=Array.from({length:count},(_,i)=>100+i*0.025+Math.sin(i/8)*2.4+Math.sin(i/31)*1.2);
  return closes.map((c,i)=>{
    const o=i?closes[i-1]:c;
    return {t:start+i*3_600_000,o,h:Math.max(o,c)+0.7,l:Math.min(o,c)-0.7,c,v:1000+(i%11)*37};
  });
}
console.log("\n=== Sniper V12 integrated research checks ===");
const data=fixture();
try{validateCandles(data);check("OHLCV fixture validation",true,`${data.length} ordered hourly candles`);}
catch(e){check("OHLCV fixture validation",false,String(e));}
const features=buildSniperFeatures(data);
check("Feature pipeline length",features.length===data.length,`features=${features.length}`);
check("Estimated Delta provenance bounds",features.every((f,i)=>Math.abs(f.estimatedDelta)<=data[i].v+1e-8),"estimated candle delta never exceeds candle volume");
check("Confluence score bounds",features.every(f=>f.score>=0&&f.score<=6),"six transparent binary factors");
check("VWAP deviation bands are ordered",features.every(f=>f.vwap===null||(f.vwapLower!==null&&f.vwapUpper!==null&&f.vwapLower<=f.vwap&&f.vwap<=f.vwapUpper)),"weighted ±2σ bands around VWAP");
check("Moving-average overlays include the long EMA",features[220].ema10!==null&&features[220].ema20!==null&&features[220].ema50!==null&&features[220].ema210!==null,"EMA10/20/50/210 available after warmup");
const pivotFixture:Candle[]=Array.from({length:60},(_,i)=>({t:Date.UTC(2024,0,1)+i*3_600_000,o:100,h:i===25?110:101,l:99,c:100,v:1000}));
const pivotFeatures=buildSniperFeatures(pivotFixture);
check("Pivot confirmation is not backdated",pivotFeatures[27].structure.confirmedPivotHigh===null&&pivotFeatures[28].structure.confirmedPivotHigh===110,"pivot high at 25 becomes available at 28 (right=3)");
const fvgFixture:Candle[]=Array.from({length:100},(_,i)=>({t:Date.UTC(2024,0,1)+i*3_600_000,o:100,h:101,l:99,c:100,v:i===49?2500:1000}));
fvgFixture[48]={...fvgFixture[48],h:100.5};
fvgFixture[50]={...fvgFixture[50],o:102.8,h:104,l:102.5,c:103.5};
fvgFixture[51]={...fvgFixture[51],o:103.5,h:104,l:100.5,c:101.5};
const fvgFeatures=buildSniperFeatures(fvgFixture);
check("FVG remains active on its creation candle",fvgFeatures[50].fvg.bullish&&fvgFeatures[50].fvg.bullishActive,"new gap is not instantly self-mitigated");
check("FVG midpoint mitigation occurs on later candles",!fvgFeatures[51].fvg.bullishActive,"later midpoint cross clears active zone");

const cut=350;
const prefix=buildSniperFeatures(data.slice(0,cut));
const fullPrefix=features.slice(0,cut);
const causal=prefix.every((f,i)=>f.score===fullPrefix[i].score&&f.structure.direction===fullPrefix[i].structure.direction&&f.estimatedCvd===fullPrefix[i].estimatedCvd&&f.htfEma9===fullPrefix[i].htfEma9&&f.vwap===fullPrefix[i].vwap);
check("No future-candle leakage in historical features",causal,"prefix replay matches full-series values");
const alignedIndex=100;
const sameBucket=Math.floor(data[alignedIndex].t/14_400_000)===Math.floor(data[alignedIndex+1].t/14_400_000);
check("MTF timeframe bucket fixture",sameBucket,"adjacent hourly candles share a 4h bucket");
check("MTF only uses completed 4h buckets",features[alignedIndex].htfEma9===features[alignedIndex+1].htfEma9,"HTF state remains fixed inside an unfinished 4h bucket");

const orbStart=Date.UTC(2024,0,8,14,0);
const orbFixture:Candle[]=Array.from({length:100},(_,i)=>({t:orbStart+i*900_000,o:100,h:101+i*0.001,l:99,c:100,v:1000}));
orbFixture[7]={...orbFixture[7],o:100,h:103,l:99.5,c:102};
const orbFeatures=buildSniperFeatures(orbFixture,{...DEFAULT_SNIPER_CONFIG,candleMinutes:15});
check("15m ORB builds after the full 09:30–10:30 NY window",orbFeatures[6].orbReady,"ORB ready from 10:30 New York local time");
check("15m ORB breakout is surfaced as a confluence factor",orbFeatures[7].factors.orbBreakout,"close above completed opening-range high");

const winterOverlap=Date.UTC(2026,0,5,14,30);
const summerOverlap=Date.UTC(2026,6,6,13,30);
check("IANA session/DST winter handling",classifySession(winterOverlap)==="overlap",classifySession(winterOverlap));
check("IANA session/DST summer handling",classifySession(summerOverlap)==="overlap",classifySession(summerOverlap));

const entryTestFeatures=buildSniperFeatures(data,{...DEFAULT_SNIPER_CONFIG,scoreThreshold:1});
const entrySignalIndex=entryTestFeatures.findIndex((f,i)=>i>=15&&f.signal==="BUY"&&i+1<data.length);
if(entrySignalIndex>=0){
  const forced=[...data];
  const fillIndex=entrySignalIndex+1;
  forced[fillIndex]={...forced[fillIndex],l:Math.max(0.01,Math.min(forced[fillIndex].l,data[entrySignalIndex].l-10))};
  const sameBar=runSniperBacktest(forced,{scoreThreshold:1});
  check("Entry-candle stop is simulated without lookahead",sameBar.trades.some(t=>t.entryTime===forced[fillIndex].t&&t.exitReason==="stop"&&t.barsHeld===0),"stop can trigger on the fill candle");
}else{
  check("Entry-candle stop is simulated without lookahead",false,"fixture did not create an eligible confirmed-pivot buy");
}

const permissive=runSniperBacktest(data,{scoreThreshold:1,candleMinutes:60,feeRate:0.001,slippageRate:0.0005});
check("Spot-only backtest emits valid long fills",permissive.trades.every(t=>t.quantity>0&&t.entryPrice>0&&t.exitPrice>0),`trades=${permissive.trades.length}`);
const reconciledPnl=permissive.trades.reduce((sum,t)=>sum+t.netPnl,0);
check("Execution costs reconcile to net equity",permissive.totalFees>0&&permissive.trades.length>0&&Math.abs(reconciledPnl-(permissive.finalEquity-permissive.initialCapital))<1e-6,`fees=${permissive.totalFees.toFixed(4)}, pnlDelta=${(permissive.finalEquity-permissive.initialCapital).toFixed(4)}, tradePnl=${reconciledPnl.toFixed(4)}`);
check("Backtest metrics are finite",Number.isFinite(permissive.returnPct)&&Number.isFinite(permissive.maxDrawdownPct)&&permissive.maxDrawdownPct>=0,"return and drawdown finite");
const boundedWindow=runSniperBacktest(data,{scoreThreshold:1,candleMinutes:60,evaluationStartIndex:100,evaluationEndIndex:300});
check("OOS window uses prior candles only for feature warmup",boundedWindow.dataFrom===data[100].t&&boundedWindow.dataTo===data[299].t,"metrics and equity begin/end exactly at requested OOS bounds");
check("OOS window return series is bounded",boundedWindow.returnPeriods===200,"200 equally spaced candle-return observations in the selected window");
check("Buy-and-hold benchmark shares the OOS open boundary",Math.abs(boundedWindow.buyHoldReturnPct-(data[299].c/data[100].o-1)*100)<1e-10,"benchmark starts at the same first-candle open as strategy fills");
check("Session and regime breakdowns reconcile",permissive.sessionBreakdown.reduce((n,x)=>n+x.trades,0)===permissive.trades.length&&permissive.regimeBreakdown.reduce((n,x)=>n+x.trades,0)===permissive.trades.length,"all closed trades classified exactly once");
const newsBlocked=runSniperBacktest(data,{scoreThreshold:1,blackoutWindows:[{start:data[0].t,end:data[data.length-1].t}]});
check("High-impact news blackout blocks new entries",newsBlocked.trades.length===0&&newsBlocked.rejectedByNews>0,`rejected=${newsBlocked.rejectedByNews}`);
const sessionBlocked=runSniperBacktest(data,{scoreThreshold:1,allowedSessions:["london"]});
check("Session allowlist rejects entries outside selected session",sessionBlocked.rejectedBySession>0,`non-London entries rejected=${sessionBlocked.rejectedBySession}`);
check("Filtered backtests retain every candle return period",sessionBlocked.returnPeriods===data.length-1,`periods=${sessionBlocked.returnPeriods}, expected=${data.length-1}`);

const nyOverlap=runSniperBacktest(data,{scoreThreshold:1,allowedSessions:["new_york","overlap"]});
check("NY + overlap filter restricts every new entry",nyOverlap.trades.every(t=>t.entrySession==="new_york"||t.entrySession==="overlap"),`trades=${nyOverlap.trades.length}, rejected=${nyOverlap.rejectedBySession}`);
check("NY + overlap filter retains exit management",nyOverlap.trades.every(t=>t.exitReason==="stop"||t.exitReason==="target"||t.exitReason==="signal"||t.exitReason==="end"),"positions can still exit regardless of entry-session allowlist");
check("1h data does not fabricate 09:30 ORB",features.every(f=>!f.orbReady),"ORB intentionally unavailable at 60m resolution");
let duplicateRejected=false;
try{const bad=[...data];bad[50]={...bad[50],t:bad[49].t};validateCandles(bad);}catch{duplicateRejected=true;}
check("Duplicate timestamps fail closed",duplicateRejected,"duplicate candle timestamp rejected");
let invalidCostRejected=false;
try{runSniperBacktest(data,{feeRate:-0.01});}catch(e){invalidCostRejected=e instanceof RangeError;}
check("Invalid fee assumptions fail closed",invalidCostRejected,"negative fee rejected");
console.log(`\nSniper checks: ${passed} passed / ${failed} failed`);
process.exit(failed?1:0);
