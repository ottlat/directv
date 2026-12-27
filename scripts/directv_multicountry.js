import { gzipSync } from "node:zlib";

const COUNTRIES = [
  { code: "co", name: "Colombia", host: "www.directv.com.co", zone: "America/Bogota" },
  { code: "ec", name: "Ecuador", host: "www.directv.com.ec", zone: "America/Guayaquil" },
  { code: "cl", name: "Chile", host: "www.directv.cl", zone: "America/Santiago" },
  { code: "ar", name: "Argentina", host: "www.directv.com.ar", zone: "America/Argentina/Buenos_Aires" },
  { code: "uy", name: "Uruguay", host: "www.directv.com.uy", zone: "America/Montevideo" }
];
const HEADERS = {
  accept: "*/*", "accept-language": "es-419,es;q=0.9", "cache-control": "no-cache",
  connection: "keep-alive",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36"
};
const DAY = 86400000;

function partsAt(ms, zone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(ms));
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return { year:+p.year, month:+p.month, day:+p.day, hour:+p.hour, minute:+p.minute, second:+p.second };
}
function datePartsInZone(date, zone) { return partsAt(date.getTime(), zone); }
function zonedWallToUtc(value, zone) {
  const m = String(value ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/i);
  if (!m) return NaN;
  const [, mo, da, yr, h, mi, se, ap] = m;
  const wall = { year:+yr, month:+mo, day:+da, hour:(+h%12)+(ap.toUpperCase()==="PM"?12:0), minute:+mi, second:+se };
  const wallAsUtc = Date.UTC(wall.year,wall.month-1,wall.day,wall.hour,wall.minute,wall.second);
  let guess = wallAsUtc;
  for (let i=0;i<4;i++) {
    const local = partsAt(guess,zone);
    const represented = Date.UTC(local.year,local.month-1,local.day,local.hour,local.minute,local.second);
    const delta = represented - guess;
    const next = wallAsUtc - delta;
    if (next === guess) break;
    guess = next;
  }
  const check = partsAt(guess,zone);
  if (check.year!==wall.year || check.month!==wall.month || check.day!==wall.day ||
      check.hour!==wall.hour || check.minute!==wall.minute || check.second!==wall.second) return NaN;
  return guess;
}
function stamp(ms) {
  const d=new Date(ms), p=n=>String(n).padStart(2,"0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth()+1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())} +0000`;
}
function slug(value) {
  return String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,".").replace(/^\.|\.$/g,"");
}
function nextDay(p, n) {
  const d=new Date(Date.UTC(p.year,p.month-1,p.day+n));
  return {year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate()};
}
async function session(country) {
  const url=`https://${country.host}/guia/guia.aspx`;
  const response=await fetch(url,{headers:{
    ...HEADERS, accept:"text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "accept-encoding":"gzip, deflate, br", host:country.host, pragma:"no-cache", referer:"https://www.google.com/",
    "sec-fetch-dest":"document","sec-fetch-mode":"navigate","sec-fetch-site":"same-origin","sec-fetch-user":"?1",
    "sec-gpc":"1",'sec-ch-ua':'"Not;A=Brand";v="99", "Chromium";v="139", "Google Chrome";v="139"',
    "sec-ch-ua-mobile":"?0",'sec-ch-ua-platform':'"Windows"',"upgrade-insecure-requests":"1"
  },signal:AbortSignal.timeout(45000)});
  if(!response.ok) throw new Error(`GET guía HTTP ${response.status}`);
  const cookies=typeof response.headers.getSetCookie==="function"?response.headers.getSetCookie():[response.headers.get("set-cookie")].filter(Boolean);
  const cookie=cookies.map(x=>x.split(";")[0]).filter(Boolean).join("; ");
  await response.body?.cancel();
  return {url,cookie};
}
async function requestDay(country,sess,date,time) {
  const payload={filterParam:{day:date.day,month:date.month,year:date.year,time,minute:0,offSetValue:0,homeScreenFilter:"",filtersScreenFilters:[""],isHd:""}};
  const response=await fetch(sess.url+"/GetProgramming",{method:"POST",headers:{
    ...HEADERS, "content-type":"application/json; charset=UTF-8",cookie:sess.cookie,
    origin:`https://${country.host}`,referer:sess.url,"x-requested-with":"XMLHttpRequest",
    "sec-fetch-dest":"empty","sec-fetch-mode":"cors","sec-fetch-site":"same-origin","sec-gpc":"1",
    'sec-ch-ua':'"Not;A=Brand";v="99", "Chromium";v="139", "Google Chrome";v="139"',
    "sec-ch-ua-mobile":"?0",'sec-ch-ua-platform':'"Windows"',uzlc:"true"
  },body:JSON.stringify(payload),signal:AbortSignal.timeout(60000)});
  const raw=await response.text();
  if(!response.ok) throw new Error(`POST programación HTTP ${response.status}`);
  const data=JSON.parse(raw);
  if(!Array.isArray(data?.d)||!data.d.length) throw new Error(`Respuesta vacía para ${date.year}-${date.month}-${date.day}`);
  return data.d;
}
async function collectCountry(country) {
  const sess=await session(country);
  const today=datePartsInZone(new Date(),country.zone);
  const byId=new Map();
  for(let day=0;day<3;day++) {
    const date=nextDay(today,day);
    const channels=await requestDay(country,sess,date,day===0?today.hour:0);
    for(const source of channels) {
      const sourceId=String(source?.ContentChannelID??"").trim();
      const name=String(source?.ChannelName||source?.ChannelFullName||"").trim();
      if(!sourceId||!name) continue;
      if(!byId.has(sourceId)) byId.set(sourceId,{source,name,programs:[]});
      const target=byId.get(sourceId);
      const existing=new Set(target.programs.map(p=>[p.startTimeString,p.endTimeString,p.title].join("|")));
      for(const p of source.ProgramList??[]) {
        const sig=[p.startTimeString,p.endTimeString,p.title].join("|");
        if(!existing.has(sig)){target.programs.push(p);existing.add(sig);}
      }
    }
  }
  if(byId.size<50) throw new Error(`Solo ${byId.size} canales recibidos`);
  const channels=[],programmes=[],used=new Set();
  for(const {source,name,programs} of byId.values()) {
    const base=`directv.${country.code}.${slug(name)}`;
    let id=base;
    if(used.has(id)) id=`${base}.${slug(source.ChannelNumber||source.ContentChannelID)}`;
    let n=2, unique=id;
    while(used.has(id)) id=`${unique}.${n++}`;
    used.add(id);
    channels.push({id,name,number:source.ChannelNumber??"",icon:source.ImageUrl??""});
    const seen=new Set();
    for(const p of programs) {
      const startMs=zonedWallToUtc(p.startTimeString,country.zone);
      const stopMs=zonedWallToUtc(p.endTimeString,country.zone);
      const title=String(p.title??"").replace(/\s+/g," ").trim();
      if(!title||!Number.isFinite(startMs)||!Number.isFinite(stopMs)||stopMs<=startMs||stopMs-startMs>12*3600000) continue;
      const sig=[startMs,stopMs,title].join("|");
      if(seen.has(sig)) continue;
      seen.add(sig);
      programmes.push({channel:id,start:stamp(startMs),stop:stamp(stopMs),title,desc:String(p.description??"").replace(/\s+/g," ").trim()});
    }
  }
  if(programmes.length<500) throw new Error(`Solo ${programmes.length} programas válidos`);
  return {channels,programmes,report:{country:country.name,code:country.code,zone:country.zone,channels:channels.length,programmes:programmes.length}};
}
export async function collectOtherDirectv() {
  const results=[];
  for(const country of COUNTRIES) {
    try {
      const data=await collectCountry(country);
      results.push({...data,ok:true});
      console.log(`DIRECTV ${country.name}: ${data.channels.length} canales, ${data.programmes.length} programas`);
    } catch(error) {
      results.push({channels:[],programmes:[],ok:false,report:{country:country.name,code:country.code,error:String(error?.message||error)}});
      console.error(`DIRECTV ${country.name}: error aislado: ${error?.message||error}`);
    }
  }
  return results;
}
