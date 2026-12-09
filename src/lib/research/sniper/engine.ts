import type { Candle } from "../../types";

export type SessionName = "sydney" | "asia" | "london" | "new_york" | "overlap" | "off";
export interface SniperConfig {
  pivotLeft: number;
  pivotRight: number;
  equalAtrTolerance: number;
  minFvgAtr: number;
  volumeLookback: number;
  minVolumeRatio: number;
  scoreThreshold: number;
  stopAtrBuffer: number;
  rewardRisk: number;
  feeRate: number;
  slippageRate: number;
  initialCapital: number;
  orderFraction: number;
  riskFraction: number;
  candleMinutes: number;
  allowedSessions: SessionName[];
  blackoutWindows: Array<{ start: number; end: number }>;
  evaluationStartIndex?: number;
  evaluationEndIndex?: number;
}
export const DEFAULT_SNIPER_CONFIG: SniperConfig = {
  pivotLeft: 3, pivotRight: 3, equalAtrTolerance: 0.12,
  minFvgAtr: 0.08, volumeLookback: 20, minVolumeRatio: 1.15,
  scoreThreshold: 4, stopAtrBuffer: 0.2, rewardRisk: 2,
  feeRate: 0.001, slippageRate: 0.0005, initialCapital: 10_000,
  orderFraction: 0.2, riskFraction: 0.01, candleMinutes: 60, allowedSessions: [],
  blackoutWindows: [],
};
export interface StructureState {
  direction: -1 | 0 | 1;
  bos: boolean;
  choch: boolean;
  confirmedPivotHigh: number | null;
  confirmedPivotLow: number | null;
  equalHigh: number | null;
  equalLow: number | null;
  sweptLow: boolean;
  sweptHigh: boolean;
}
export interface FvgState {
  bullish: boolean;
  bearish: boolean;
  bullishMid: number | null;
  bearishMid: number | null;
  bullishActive: boolean;
  bearishActive: boolean;
}
export interface SniperFeature {
  t: number;
  structure: StructureState;
  fvg: FvgState;
  estimatedDelta: number;
  estimatedCvd: number;
  estimatedCvdBullishDivergence: boolean;
  estimatedCvdBearishDivergence: boolean;
  priceRejectionProxy: boolean;
  vwap: number | null;
  vwapUpper: number | null;
  vwapLower: number | null;
  ema10: number | null;
  ema20: number | null;
  ema50: number | null;
  ema210: number | null;
  htfEma9: number | null;
  session: SessionName;
  orbHigh: number | null;
  orbLow: number | null;
  orbReady: boolean;
  score: number;
  factors: {
    bullishStructure: boolean;
    liquiditySweep: boolean;
    bullishFvg: boolean;
    positiveEstimatedDelta: boolean;
    valueAndMtf: boolean;
    orbBreakout: boolean;
  };
  signal: "BUY" | "SELL" | null;
}
export interface SniperTrade {
  entryTime: number; exitTime: number; entryPrice: number; exitPrice: number;
  quantity: number; netPnl: number; returnPct: number; barsHeld: number;
  entrySession: SessionName; entryRegime: "bullish" | "bearish" | "range"; entryScore: number;
  exitReason: "stop" | "target" | "signal" | "end";
}
export interface SniperBacktest {
  initialCapital: number; finalEquity: number; returnPct: number;
  buyHoldReturnPct: number; maxDrawdownPct: number; trades: SniperTrade[];
  wins: number; losses: number; winRatePct: number; profitFactor: number | null;
  totalFees: number; exposurePct: number; sharpe: number | null;
  featureCount: number; buySignals: number; rejectedByNews: number; returnPeriods: number;
  rejectedBySession: number; dataFrom: number; dataTo: number;
  sessionBreakdown: Array<{ session: SessionName; trades: number; wins: number; netPnl: number }>;
  regimeBreakdown: Array<{ regime: "bullish" | "bearish" | "range"; trades: number; wins: number; netPnl: number }>;
  assumptions: string[];
}

function finiteCandle(c: Candle): boolean {
  return [c.t,c.o,c.h,c.l,c.c,c.v].every(Number.isFinite) &&
    c.t > 0 && c.o > 0 && c.h >= Math.max(c.o,c.c) &&
    c.l > 0 && c.l <= Math.min(c.o,c.c) && c.v >= 0;
}
export function validateCandles(candles: Candle[]): void {
  if (candles.length < 100) throw new RangeError("At least 100 candles are required");
  for (let i=0;i<candles.length;i++) {
    if (!finiteCandle(candles[i])) throw new RangeError(`Invalid OHLCV candle at index ${i}`);
    if (i && candles[i].t <= candles[i-1].t) throw new RangeError("Candles must be strictly chronological and unique");
  }
}
function trueRange(c: Candle, prev: Candle | undefined): number {
  return prev ? Math.max(c.h-c.l,Math.abs(c.h-prev.c),Math.abs(c.l-prev.c)) : c.h-c.l;
}
function atrAt(data: Candle[], i: number, period=14): number | null {
  if (i < period) return null;
  let sum=0;
  for(let k=i-period+1;k<=i;k++) sum+=trueRange(data[k],data[k-1]);
  return sum/period;
}
function emaSeries(data: Candle[], period: number): Array<number|null> {
  const out:Array<number|null>=Array(data.length).fill(null);
  if(data.length<period) return out;
  let value=0;
  for(let i=0;i<period;i++) value+=data[i].c;
  value/=period; out[period-1]=value;
  const alpha=2/(period+1);
  for(let i=period;i<data.length;i++){value=data[i].c*alpha+value*(1-alpha);out[i]=value;}
  return out;
}
const SESSION_FORMATTERS = new Map<string, Intl.DateTimeFormat>();
function localClock(timestamp:number, zone:string):{date:string;minute:number} {
  let formatter=SESSION_FORMATTERS.get(zone);
  if(!formatter){formatter=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});SESSION_FORMATTERS.set(zone,formatter);}
  const parts=formatter.formatToParts(new Date(timestamp));
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  return {date:`${p.year}-${p.month}-${p.day}`,minute:Number(p.hour)*60+Number(p.minute)};
}
export function classifySession(timestamp:number, nyClock?:{date:string;minute:number}):SessionName {
  const sydney=localClock(timestamp,"Australia/Sydney").minute;
  const tokyo=localClock(timestamp,"Asia/Tokyo").minute;
  const london=localClock(timestamp,"Europe/London").minute;
  const ny=(nyClock??localClock(timestamp,"America/New_York")).minute;
  const inRange=(m:number,a:number,b:number)=>m>=a&&m<b;
  const isLondon=inRange(london,8*60,17*60);
  const isNy=inRange(ny,9*60+30,16*60);
  if(isLondon&&isNy) return "overlap";
  if(isLondon) return "london";
  if(isNy) return "new_york";
  if(inRange(tokyo,9*60,18*60)) return "asia";
  if(inRange(sydney,7*60,16*60)) return "sydney";
  return "off";
}
function isPivot(data:Candle[], pivotIndex:number, left:number,right:number, high:boolean):boolean {
  const v=high?data[pivotIndex].h:data[pivotIndex].l;
  for(let j=pivotIndex-left;j<=pivotIndex+right;j++){
    if(j===pivotIndex) continue;
    const x=high?data[j].h:data[j].l;
    if(high ? x>=v : x<=v) return false;
  }
  return true;
}
export function buildSniperFeatures(data:Candle[], cfg:SniperConfig=DEFAULT_SNIPER_CONFIG):SniperFeature[] {
  const ema10=emaSeries(data,10), ema20=emaSeries(data,20), ema50=emaSeries(data,50), ema210=emaSeries(data,210);
  // Build completed 4-hour closes; current incomplete bucket is deliberately excluded.
  const htfBuckets=new Map<number,Candle>();
  for(const c of data){
    const bucket=Math.floor(c.t/14_400_000);
    const old=htfBuckets.get(bucket);
    if(old) {old.h=c.h;old.l=c.l;old.c=c.c;old.v+=c.v;}
    else htfBuckets.set(bucket,{...c});
  }
  const htfKeys=[...htfBuckets.keys()].sort((a,b)=>a-b);
  const htfEma=new Map<number,number>();
  let htfValue:number|null=null, htfCount=0, htfSeed=0;
  for(const key of htfKeys){
    const close=htfBuckets.get(key)!.c;
    htfCount++;
    if(htfCount<=9){htfSeed+=close;if(htfCount===9){htfValue=htfSeed/9;htfEma.set(key,htfValue);}}
    else {htfValue=close*(2/10)+htfValue!*(8/10);htfEma.set(key,htfValue);}
  }
  const out:SniperFeature[]=[];
  let lastHigh:number|null=null,lastLow:number|null=null,prevHigh:number|null=null,prevLow:number|null=null;
  let direction:-1|0|1=0,cvd=0,pv=0,pvSq=0,pv2=0,utcDay=-1;
  let activeBullMid:number|null=null,activeBearMid:number|null=null;
  let bullFvgCreatedAt=-1,bearFvgCreatedAt=-1;
  const cvdHistory:number[]=[];
  let priorPivotLowPrice:number|null=null,priorPivotLowCvd:number|null=null,priorPivotLowDay:number|null=null;
  let priorPivotHighPrice:number|null=null,priorPivotHighCvd:number|null=null,priorPivotHighDay:number|null=null;
  let nyDate="",orbHigh:number|null=null,orbLow:number|null=null,orbReady=false;
  let htfPointer=-1;
  for(let i=0;i<data.length;i++){
    const c=data[i],atr=atrAt(data,i);
    const day=Math.floor(c.t/86_400_000);
    if(day!==utcDay){cvd=0;pv=0;pvSq=0;pv2=0;utcDay=day;}
    const spread=c.h-c.l;
    const estimatedDelta=spread>0 ? c.v*((2*c.c-c.h-c.l)/spread) : 0;
    cvd+=estimatedDelta; cvdHistory.push(cvd);
    const typical=(c.h+c.l+c.c)/3;
    pv+=typical*c.v;pvSq+=typical*typical*c.v;pv2+=c.v;
    const vwap=pv2>0?pv/pv2:null;
    const vwapVariance=vwap===null?null:Math.max(0,pvSq/pv2-vwap*vwap);
    const vwapDeviation=vwapVariance===null?null:Math.sqrt(vwapVariance);
    const vwapUpper=vwap!==null&&vwapDeviation!==null?vwap+2*vwapDeviation:null;
    const vwapLower=vwap!==null&&vwapDeviation!==null?vwap-2*vwapDeviation:null;
    const pivotIndex=i-cfg.pivotRight;
    let bos=false,choch=false,cvdBullDiv=false,cvdBearDiv=false;
    if(pivotIndex>=cfg.pivotLeft && pivotIndex+cfg.pivotRight===i){
      if(isPivot(data,pivotIndex,cfg.pivotLeft,cfg.pivotRight,true)){
        prevHigh=lastHigh;lastHigh=data[pivotIndex].h;
        const pivotCvd=cvdHistory[pivotIndex],pivotDay=Math.floor(data[pivotIndex].t/86_400_000);
        cvdBearDiv=priorPivotHighPrice!==null&&priorPivotHighCvd!==null&&priorPivotHighDay===pivotDay&&lastHigh>priorPivotHighPrice&&pivotCvd<priorPivotHighCvd;
        priorPivotHighPrice=lastHigh;priorPivotHighCvd=pivotCvd;priorPivotHighDay=pivotDay;
      }
      if(isPivot(data,pivotIndex,cfg.pivotLeft,cfg.pivotRight,false)){
        prevLow=lastLow;lastLow=data[pivotIndex].l;
        const pivotCvd=cvdHistory[pivotIndex],pivotDay=Math.floor(data[pivotIndex].t/86_400_000);
        cvdBullDiv=priorPivotLowPrice!==null&&priorPivotLowCvd!==null&&priorPivotLowDay===pivotDay&&lastLow<priorPivotLowPrice&&pivotCvd>priorPivotLowCvd;
        priorPivotLowPrice=lastLow;priorPivotLowCvd=pivotCvd;priorPivotLowDay=pivotDay;
      }
    }
    if(lastHigh!==null && c.c>lastHigh && data[i-1]?.c<=lastHigh){
      choch=direction===-1;bos=!choch;direction=1;
    } else if(lastLow!==null && c.c<lastLow && data[i-1]?.c>=lastLow){
      choch=direction===1;bos=!choch;direction=-1;
    }
    const tol=atr===null?0:atr*cfg.equalAtrTolerance;
    const equalHigh=lastHigh!==null&&prevHigh!==null&&Math.abs(lastHigh-prevHigh)<=tol?Math.max(lastHigh,prevHigh):null;
    const equalLow=lastLow!==null&&prevLow!==null&&Math.abs(lastLow-prevLow)<=tol?Math.min(lastLow,prevLow):null;
    const sweptLow=equalLow!==null&&c.l<equalLow&&c.c>equalLow;
    const sweptHigh=equalHigh!==null&&c.h>equalHigh&&c.c<equalHigh;
    let bullishFvg=false,bearishFvg=false;
    if(i>=2&&atr!==null){
      const gapUp=c.l-data[i-2].h, gapDown=data[i-2].l-c.h;
      const avgVol= i>=cfg.volumeLookback ? data.slice(i-cfg.volumeLookback,i).reduce((s,x)=>s+x.v,0)/cfg.volumeLookback : 0;
      const volOk=avgVol>0&&data[i-1].v/avgVol>=cfg.minVolumeRatio;
      bullishFvg=gapUp>=atr*cfg.minFvgAtr&&volOk;
      bearishFvg=gapDown>=atr*cfg.minFvgAtr&&volOk;
      if(bullishFvg){activeBullMid=(c.l+data[i-2].h)/2;bullFvgCreatedAt=i;}
      if(bearishFvg){activeBearMid=(data[i-2].l+c.h)/2;bearFvgCreatedAt=i;}
      if(activeBullMid!==null&&i>bullFvgCreatedAt&&c.l<=activeBullMid) activeBullMid=null;
      if(activeBearMid!==null&&i>bearFvgCreatedAt&&c.h>=activeBearMid) activeBearMid=null;
    }
    const ny=localClock(c.t,"America/New_York");
    const session=classifySession(c.t,ny);
    if(ny.date!==nyDate){nyDate=ny.date;orbHigh=null;orbLow=null;orbReady=false;}
    if(cfg.candleMinutes<=30&&ny.minute>=570&&ny.minute<630){
      orbHigh=orbHigh===null?c.h:Math.max(orbHigh,c.h);
      orbLow=orbLow===null?c.l:Math.min(orbLow,c.l);
    }
    if(ny.minute>=630&&orbHigh!==null&&orbLow!==null) orbReady=true;
    const bucket=Math.floor(c.t/14_400_000);
    while(htfPointer+1<htfKeys.length&&htfKeys[htfPointer+1]<bucket) htfPointer++;
    const htfKey=htfPointer<0?undefined:htfKeys[htfPointer];
    const htf=htfKey===undefined?null:htfEma.get(htfKey)??null;
    const bullishStructure=direction===1&&c.c>(ema20[i]??Infinity);
    const liquiditySweep=sweptLow;
    const bullishFvgActive=activeBullMid!==null;
    const positiveEstimatedDelta=estimatedDelta>0&&cvd>0;
    const priceRejectionProxy=sweptLow&&c.c>c.o;
    const valueAndMtf=vwap!==null&&c.c>vwap&&ema20[i]!==null&&ema50[i]!==null&&ema20[i]!>ema50[i]!&&htf!==null&&c.c>htf;
    const orbBreakout=orbReady&&orbHigh!==null&&c.c>orbHigh;
    const factors={bullishStructure,liquiditySweep,bullishFvg:bullishFvgActive||bullishFvg,positiveEstimatedDelta:positiveEstimatedDelta||cvdBullDiv,valueAndMtf,orbBreakout};
    const score=Object.values(factors).filter(Boolean).length;
    const signal=score>=cfg.scoreThreshold?"BUY":((direction===-1&&sweptHigh)||(cvdBearDiv&&ema20[i]!==null&&c.c<ema20[i]!))?"SELL":null;
    out.push({t:c.t,structure:{direction,bos,choch,confirmedPivotHigh:lastHigh,confirmedPivotLow:lastLow,equalHigh,equalLow,sweptLow,sweptHigh},fvg:{bullish:bullishFvg,bearish:bearishFvg,bullishMid:activeBullMid,bearishMid:activeBearMid,bullishActive:activeBullMid!==null,bearishActive:activeBearMid!==null},estimatedDelta,estimatedCvd:cvd,estimatedCvdBullishDivergence:cvdBullDiv,estimatedCvdBearishDivergence:cvdBearDiv,priceRejectionProxy,vwap,vwapUpper,vwapLower,ema10:ema10[i],ema20:ema20[i],ema50:ema50[i],ema210:ema210[i],htfEma9:htf,session,orbHigh,orbLow,orbReady,score,factors,signal});
  }
  return out;
}
function inBlackout(t:number,windows:Array<{start:number;end:number}>):boolean {
  return windows.some(w=>t>=w.start&&t<=w.end);
}
export function runSniperBacktest(candles:Candle[], overrides:Partial<SniperConfig>={}):SniperBacktest {
  const cfg={...DEFAULT_SNIPER_CONFIG,...overrides};
  validateCandles(candles);
  if(!(cfg.feeRate>=0&&cfg.feeRate<0.1&&cfg.slippageRate>=0&&cfg.slippageRate<0.1&&cfg.initialCapital>0&&cfg.orderFraction>0&&cfg.orderFraction<=1&&cfg.riskFraction>0&&cfg.riskFraction<=0.05&&cfg.rewardRisk>0&&cfg.scoreThreshold>=1&&cfg.scoreThreshold<=6&&cfg.pivotLeft>=1&&cfg.pivotRight>=1&&cfg.volumeLookback>=1&&cfg.candleMinutes>0&&cfg.blackoutWindows.every(w=>Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.start<=w.end)&&cfg.allowedSessions.every(session=>["sydney","asia","london","new_york","overlap","off"].includes(session)))) throw new RangeError("Invalid cost, capital, sizing, or reward/risk configuration");
  const features=buildSniperFeatures(candles,cfg);
  let cash=cfg.initialCapital,qty=0,entry=0,stop=0,target=0,entryTime=0,entryIndex=0,totalFees=0;
  let entrySession:SessionName="off",entryRegime:"bullish"|"bearish"|"range"="range",entryScore=0;
  let maxEquity=cash,maxDd=0,exposureBars=0,rejectedByNews=0,rejectedBySession=0,buySignals=0;
  const trades:SniperTrade[]=[],equityReturns:number[]=[];
  const equityAt=(price:number)=>cash+qty*price;
  let previousEquity=cfg.initialCapital;
  const evaluationStartIndex=cfg.evaluationStartIndex??1;
  const evaluationEndIndex=cfg.evaluationEndIndex??candles.length;
  if(!Number.isInteger(evaluationStartIndex)||!Number.isInteger(evaluationEndIndex)||evaluationStartIndex<1||evaluationEndIndex>candles.length||evaluationEndIndex-evaluationStartIndex<2) throw new RangeError("Evaluation window must contain at least two candles and remain inside the dataset");
  for(let i=evaluationStartIndex;i<evaluationEndIndex;i++){
    const prev=candles[i-1],c=candles[i],f=features[i-1];
    let exited=false;
    if(qty>0){
      exposureBars++;
      const stopHit=c.l<=stop,targetHit=c.h>=target;
      if(stopHit||targetHit){
        const raw=stopHit?Math.min(c.o,stop):target;
        const exitPrice=raw*(1-cfg.slippageRate);
        const gross=qty*exitPrice,fee=gross*cfg.feeRate;
        cash+=gross-fee;totalFees+=fee;
        const netPnl=(exitPrice-entry)*qty-fee-(entry*qty*cfg.feeRate);
        trades.push({entryTime,exitTime:c.t,entryPrice:entry,exitPrice,quantity:qty,netPnl,returnPct:netPnl/(entry*qty)*100,barsHeld:i-entryIndex,entrySession,entryRegime,entryScore,exitReason:stopHit?"stop":"target"});
        qty=0;exited=true;
      } else if(f.signal==="SELL"){
        const exitPrice=c.o*(1-cfg.slippageRate),gross=qty*exitPrice,fee=gross*cfg.feeRate;
        cash+=gross-fee;totalFees+=fee;
        const netPnl=(exitPrice-entry)*qty-fee-entry*qty*cfg.feeRate;
        trades.push({entryTime,exitTime:c.t,entryPrice:entry,exitPrice,quantity:qty,netPnl,returnPct:netPnl/(entry*qty)*100,barsHeld:i-entryIndex,entrySession,entryRegime,entryScore,exitReason:"signal"});
        qty=0;exited=true;
      }
    }
    if(qty===0&&!exited&&f.signal==="BUY"){
      buySignals++;
      const blockedByNews=inBlackout(c.t,cfg.blackoutWindows);
      const blockedBySession=cfg.allowedSessions.length>0&&!cfg.allowedSessions.includes(f.session);
      if(blockedByNews) rejectedByNews++;
      if(blockedBySession) rejectedBySession++;
      const atr=atrAt(candles,i-1);
      if(!blockedByNews&&!blockedBySession&&atr!==null){
        const fill=c.o*(1+cfg.slippageRate);
        const candidateStop=Math.min(f.structure.confirmedPivotLow??prev.l,prev.l)-atr*cfg.stopAtrBuffer;
        const risk=fill-candidateStop;
        if(risk>0){
          const maxAllocationQty=(cash*cfg.orderFraction)/(fill*(1+cfg.feeRate));
          const riskBudgetQty=(cash*cfg.riskFraction)/risk;
          const buyQty=Math.min(maxAllocationQty,riskBudgetQty);
          if(buyQty>0){
            const spend=buyQty*fill,fee=spend*cfg.feeRate;
            cash-=spend+fee;totalFees+=fee;qty=buyQty;entry=fill;stop=candidateStop;target=fill+risk*cfg.rewardRisk;entryTime=c.t;entryIndex=i;entrySession=f.session;entryRegime=f.ema20!==null&&f.ema50!==null?(f.ema20>f.ema50*1.002?"bullish":f.ema20<f.ema50*0.998?"bearish":"range"):"range";entryScore=f.score;
            const entryBarStopHit=c.l<=stop,entryBarTargetHit=c.h>=target;
            if(entryBarStopHit||entryBarTargetHit){
              const rawExit=entryBarStopHit?Math.min(c.o,stop):target;
              const exitPrice=rawExit*(1-cfg.slippageRate),gross=qty*exitPrice,exitFee=gross*cfg.feeRate;
              cash+=gross-exitFee;totalFees+=exitFee;
              const netPnl=(exitPrice-entry)*qty-exitFee-entry*qty*cfg.feeRate;
              trades.push({entryTime,exitTime:c.t,entryPrice:entry,exitPrice,quantity:qty,netPnl,returnPct:netPnl/(entry*qty)*100,barsHeld:0,entrySession,entryRegime,entryScore,exitReason:entryBarStopHit?"stop":"target"});
              qty=0;exited=true;
            }
          }
        }
      }
    }
    if(qty>0){const adverseEquity=cash+qty*c.l;maxEquity=Math.max(maxEquity,equityAt(c.c));maxDd=Math.max(maxDd,(maxEquity-adverseEquity)/maxEquity*100);}
    const equity=equityAt(c.c);
    maxEquity=Math.max(maxEquity,equity);
    maxDd=Math.max(maxDd,(maxEquity-equity)/maxEquity*100);
    if(previousEquity>0) equityReturns.push((equity-previousEquity)/previousEquity);
    previousEquity=equity;
  }
  if(qty>0){
    const c=candles[evaluationEndIndex-1],exitPrice=c.c*(1-cfg.slippageRate),gross=qty*exitPrice,fee=gross*cfg.feeRate;
    cash+=gross-fee;totalFees+=fee;
    const netPnl=(exitPrice-entry)*qty-fee-entry*qty*cfg.feeRate;
    trades.push({entryTime,exitTime:c.t,entryPrice:entry,exitPrice,quantity:qty,netPnl,returnPct:netPnl/(entry*qty)*100,barsHeld:evaluationEndIndex-1-entryIndex,entrySession,entryRegime,entryScore,exitReason:"end"});
    qty=0;
  }
  maxDd=Math.max(maxDd,(maxEquity-cash)/maxEquity*100);
  const finalEquity=cash,net=finalEquity-cfg.initialCapital;
  const wins=trades.filter(t=>t.netPnl>0),losses=trades.filter(t=>t.netPnl<=0);
  const grossWin=wins.reduce((s,t)=>s+t.netPnl,0),grossLoss=-losses.reduce((s,t)=>s+t.netPnl,0);
  const mean=equityReturns.reduce((s,x)=>s+x,0)/Math.max(1,equityReturns.length);
  const variance=equityReturns.reduce((s,x)=>s+(x-mean)**2,0)/Math.max(1,equityReturns.length-1);
  const sharpe=variance>0?mean/Math.sqrt(variance)*Math.sqrt(365*24*60/cfg.candleMinutes):null;
  const sessionBreakdown=(["sydney","asia","london","new_york","overlap","off"] as SessionName[]).map(session=>{const group=trades.filter(t=>t.entrySession===session);return {session,trades:group.length,wins:group.filter(t=>t.netPnl>0).length,netPnl:group.reduce((sum,t)=>sum+t.netPnl,0)};});
  const regimeBreakdown=(["bullish","bearish","range"] as const).map(regime=>{const group=trades.filter(t=>t.entryRegime===regime);return {regime,trades:group.length,wins:group.filter(t=>t.netPnl>0).length,netPnl:group.reduce((sum,t)=>sum+t.netPnl,0)};});
  return {initialCapital:cfg.initialCapital,finalEquity,returnPct:net/cfg.initialCapital*100,buyHoldReturnPct:(candles[evaluationEndIndex-1].c/candles[evaluationStartIndex].c-1)*100,maxDrawdownPct:maxDd,trades,wins:wins.length,losses:losses.length,winRatePct:trades.length?wins.length/trades.length*100:0,profitFactor:grossLoss>0?grossWin/grossLoss:grossWin>0?null:0,totalFees,exposurePct:exposureBars/(evaluationEndIndex-evaluationStartIndex)*100,sharpe,featureCount:features.length,buySignals,rejectedByNews,rejectedBySession,returnPeriods:equityReturns.length,dataFrom:candles[evaluationStartIndex].t,dataTo:candles[evaluationEndIndex-1].t,sessionBreakdown,regimeBreakdown,assumptions:["Closed candles only; signal at close, fill at next candle open.","Long-only Spot accounting; bearish signals never open shorts.","Estimated OHLCV delta/CVD and divergence are candle-shape proxies, not aggressor-side order flow.", "Position sizing uses 1% equity risk per trade, capped at 20% notional allocation.","MTF uses completed 4-hour buckets only; current incomplete bucket is excluded.","Stop-first policy when stop and target are both touched in one candle.", "FVG midpoint mitigation is evaluated only after the gap-creation candle closes.","Single full-position exit at stop, target, bearish signal, or final close; no partial TP fills.","Fees and slippage are charged on entry and exit.","News blackout timestamps are supplied externally; an empty list means unfiltered news.", "An empty allowedSessions list allows all session labels; a non-empty list restricts new entries only.", "ORB is evaluated only for candle intervals <=30m; 1h candles cannot resolve the 09:30 New York opening range."]};
}
