export type MarketSession = "london" | "new_york" | "overlap";
export type NewsImpact = "high" | "medium" | "low";
export interface ScheduledNewsEvent { timestamp:number; impact:NewsImpact; event:string; beforeMinutes?:number; afterMinutes?:number; }
const londonClock=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",hour:"2-digit",minute:"2-digit",weekday:"short",hourCycle:"h23"});
const newYorkClock=new Intl.DateTimeFormat("en-GB",{timeZone:"America/New_York",hour:"2-digit",minute:"2-digit",weekday:"short",hourCycle:"h23"});
function localClock(f:Intl.DateTimeFormat,t:number){const p=Object.fromEntries(f.formatToParts(new Date(t)).map(x=>[x.type,x.value]));const h=Number(p.hour),m=Number(p.minute);return{minuteOfDay:h*60+m,weekday:p.weekday,hour:h,minute:m};}
/** IANA time zones automatically account for UK/US daylight-saving transitions. */
export function getMarketSession(t:number){if(!Number.isFinite(t))throw new RangeError("session timestamp must be finite");const l=localClock(londonClock,t),n=localClock(newYorkClock,t),wd=(x:string)=>x!=="Sat"&&x!=="Sun";const london=wd(l.weekday)&&l.minuteOfDay>=480&&l.minuteOfDay<1020,newYork=wd(n.weekday)&&n.minuteOfDay>=570&&n.minuteOfDay<960;return{london,newYork,overlap:london&&newYork,londonHour:l.hour+l.minute/60,newYorkHour:n.hour+n.minute/60};}
export function isSessionAllowed(t:number,a?:readonly MarketSession[]){if(a===undefined)return true;const s=getMarketSession(t);return a.some(x=>x==="london"?s.london:x==="new_york"?s.newYork:x==="overlap"?s.overlap:false);}
export function inferCandleIntervalMs(ts:number[]){let d=Infinity;for(let i=1;i<ts.length;i++){const x=ts[i]-ts[i-1];if(Number.isFinite(x)&&x>0)d=Math.min(d,x);}if(!Number.isFinite(d))throw new RangeError("cannot infer candle interval");return d;}
/** Block entries when a candle intersects a high-impact scheduled event window. */
export function isNewsBlackout(s:number,e:number,events:readonly ScheduledNewsEvent[]=[],before=30,after=30){
 if(![s,e,before,after].every(Number.isFinite)||e<=s||before<0||after<0||before>10080||after>10080)throw new RangeError("invalid news blackout interval");
 return events.some(x=>{const pre=x.beforeMinutes??before,post=x.afterMinutes??after;
  if(!Number.isFinite(pre)||!Number.isFinite(post)||pre<0||post<0||pre>10080||post>10080)throw new RangeError("invalid event-specific blackout window");
  return x.impact==="high"&&Number.isFinite(x.timestamp)&&s<x.timestamp+post*60000&&e>x.timestamp-pre*60000;
 });
}
function splitCsvLine(line:string){const out:string[]=[];let v="",q=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'&&q&&line[i+1]==='"'){v+='"';i++;}else if(c==='"')q=!q;else if(c===","&&!q){out.push(v.trim());v="";}else v+=c;}if(q)throw Error("Unclosed quote in news calendar CSV");out.push(v.trim());return out;}
/** CSV contract: timestamp_utc,impact,event; timestamps require Z or an explicit offset. */
export function parseNewsEventsCsv(csv:string):ScheduledNewsEvent[]{const lines=csv.replace(/^\uFEFF/,"").split(/\r?\n/).filter(x=>x.trim());if(!lines.length)return[];const h=splitCsvLine(lines[0]).map(x=>x.toLowerCase()),ti=h.indexOf("timestamp_utc"),ii=h.indexOf("impact"),ei=h.indexOf("event"),bi=h.indexOf("before_minutes"),ai=h.indexOf("after_minutes");if(ti<0||ii<0||ei<0)throw Error("News calendar CSV requires timestamp_utc,impact,event columns");return lines.slice(1).map((line,i)=>{const c=splitCsvLine(line),raw=c[ti]??"";if(!/(Z|[+-]\d{2}:?\d{2})$/i.test(raw))throw Error(`News event row ${i+2} must use an explicit UTC offset`);const timestamp=Date.parse(raw),impact=(c[ii]??"").toLowerCase() as NewsImpact,event=c[ei]??"";
  const beforeRaw=bi>=0?(c[bi]??""):"",afterRaw=ai>=0?(c[ai]??""):"";
  const beforeMinutes=beforeRaw.trim()?Number(beforeRaw):undefined,afterMinutes=afterRaw.trim()?Number(afterRaw):undefined;
  if(!Number.isFinite(timestamp)||!["high","medium","low"].includes(impact)||!event||
    (beforeMinutes!==undefined&&(!Number.isInteger(beforeMinutes)||beforeMinutes<0||beforeMinutes>10080))||
    (afterMinutes!==undefined&&(!Number.isInteger(afterMinutes)||afterMinutes<0||afterMinutes>10080)))throw Error(`Invalid news event on CSV row ${i+2}`);
  return{timestamp,impact,event,beforeMinutes,afterMinutes};}).sort((a,b)=>a.timestamp-b.timestamp);}
