import fs from "node:fs/promises";

const countries = [
  { code: "co", name: "Colombia", host: "www.directv.com.co", zone: "America/Bogota", offset: "-05:00" },
  { code: "ec", name: "Ecuador", host: "www.directv.com.ec", zone: "America/Guayaquil", offset: "-05:00" }
];

const commonHeaders = {
  accept: "*/*",
  "accept-language": "es-419,es;q=0.9",
  "cache-control": "no-cache",
  connection: "keep-alive",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36"
};

function zonedParts(date, zone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  const out = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return { year: +out.year, month: +out.month, day: +out.day, hour: +out.hour };
}

function parseLocal(value, offset) {
  const m = String(value ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/i);
  if (!m) return NaN;
  const [, mm, dd, yyyy, hh, mi, ss, ap] = m;
  const hour = (+hh % 12) + (ap.toUpperCase() === "PM" ? 12 : 0);
  return Date.parse(`${yyyy}-${mm.padStart(2,"0")}-${dd.padStart(2,"0")}T${String(hour).padStart(2,"0")}:${mi}:${ss}${offset}`);
}

function xmltvStamp(ms) {
  const d = new Date(ms), p = n => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth()+1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())} +0000`;
}

async function openSession(country) {
  const guideUrl = `https://${country.host}/guia/guia.aspx`;
  const page = await fetch(guideUrl, {
    headers: {
      ...commonHeaders,
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
      "accept-encoding": "gzip, deflate, br",
      host: country.host, pragma: "no-cache", referer: "https://www.google.com/",
      "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin",
      "sec-fetch-user": "?1", "sec-gpc": "1",
      "sec-ch-ua": '"Not;A=Brand";v="99", "Chromium";v="139", "Google Chrome";v="139"',
      "sec-ch-ua-mobile": "?0", "sec-ch-ua-platform": '"Windows"', "upgrade-insecure-requests": "1"
    },
    signal: AbortSignal.timeout(45000)
  });
  const status = page.status;
  const cookies = typeof page.headers.getSetCookie === "function" ? page.headers.getSetCookie() : [page.headers.get("set-cookie")].filter(Boolean);
  const cookie = cookies.map(v => v.split(";")[0]).filter(Boolean).join("; ");
  await page.body?.cancel();
  if (!page.ok) throw new Error(`GET guía HTTP ${status}`);
  return { guideUrl, cookie, status, cookieCount: cookies.length };
}

async function requestDay(country, session, date, time) {
  const payload = { filterParam: {
    day: date.day, month: date.month, year: date.year, time, minute: 0,
    offSetValue: 0, homeScreenFilter: "", filtersScreenFilters: [""], isHd: ""
  }};
  const response = await fetch(session.guideUrl + "/GetProgramming", {
    method: "POST",
    headers: {
      ...commonHeaders, accept: "*/*", "content-type": "application/json; charset=UTF-8",
      cookie: session.cookie, origin: `https://${country.host}`, referer: session.guideUrl,
      "x-requested-with": "XMLHttpRequest", "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors", "sec-fetch-site": "same-origin", "sec-gpc": "1",
      "sec-ch-ua": '"Not;A=Brand";v="99", "Chromium";v="139", "Google Chrome";v="139"',
      "sec-ch-ua-mobile": "?0", "sec-ch-ua-platform": '"Windows"', uzlc: "true"
    },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(60000)
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`POST ${date.year}-${date.month}-${date.day} time=${time}: HTTP ${response.status}: ${raw.slice(0,180)}`);
  const data = JSON.parse(raw);
  if (!Array.isArray(data?.d) || !data.d.length) throw new Error(`Respuesta vacía para ${JSON.stringify(payload.filterParam)}: ${raw.slice(0,180)}`);
  return { channels: data.d, bytes: Buffer.byteLength(raw), http: response.status, time, date: `${date.year}-${String(date.month).padStart(2,"0")}-${String(date.day).padStart(2,"0")}` };
}

function nextDate(date, offset) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + offset));
  return { year:d.getUTCFullYear(), month:d.getUTCMonth()+1, day:d.getUTCDate() };
}

async function test(country) {
  const result = { country: country.name, code: country.code, guide: `https://${country.host}/guia/guia.aspx`, zone: country.zone, assumedOffset: country.offset };
  try {
    const session = await openSession(country);
    const now = zonedParts(new Date(), country.zone);
    result.localDate = `${now.year}-${String(now.month).padStart(2,"0")}-${String(now.day).padStart(2,"0")}`;
    result.localHour = now.hour;
    result.getStatus = session.status;
    result.sessionCookies = session.cookieCount;
    const channelMap = new Map();
    const allPrograms = [];
    result.days = [];
    for (let offset = 0; offset < 3; offset++) {
      const date = nextDate(now, offset);
      const time = offset === 0 ? now.hour : 0;
      const response = await requestDay(country, session, date, time);
      let dayPrograms = 0;
      for (const ch of response.channels) {
        const key = String(ch?.ContentChannelID ?? "").trim();
        if (!key) continue;
        if (!channelMap.has(key)) channelMap.set(key, { name: ch.ChannelName || ch.ChannelFullName || "", ids: new Set() });
        const record = channelMap.get(key);
        record.ids.add(String(ch.ChannelName || ch.ChannelFullName || ""));
        for (const p of ch.ProgramList ?? []) {
          dayPrograms++;
          allPrograms.push({ channel:key, channelName:record.name, ...p });
        }
      }
      result.days.push({ date:response.date, requestedTime:time, http:response.http, bytes:response.bytes, sourceChannels:response.channels.length, programmes:dayPrograms });
      console.log(JSON.stringify({ country:country.name, day:response.date, time, channels:response.channels.length, programmes:dayPrograms, bytes:response.bytes }));
    }

    const seen = new Set();
    let valid = 0, invalidTime = 0, invalidDuration = 0, duplicates = 0, over12h = 0;
    const normalized = [];
    for (const p of allPrograms) {
      const start = parseLocal(p.startTimeString, country.offset);
      const stop = parseLocal(p.endTimeString, country.offset);
      const title = String(p.title ?? "").replace(/\s+/g," ").trim();
      if (!Number.isFinite(start) || !Number.isFinite(stop)) { invalidTime++; continue; }
      if (stop <= start) { invalidDuration++; continue; }
      if (stop - start > 12*3600000) { over12h++; continue; }
      if (!title) continue;
      const signature = [p.channel,start,stop,title].join("|");
      if (seen.has(signature)) { duplicates++; continue; }
      seen.add(signature);
      valid++;
      normalized.push({ channel:p.channel, start, stop, title, xmlStart:xmltvStamp(start), xmlStop:xmltvStamp(stop) });
    }
    result.validation = {
      uniqueChannels:channelMap.size, sourceProgrammeRows:allPrograms.length, validUniqueProgrammes:valid,
      invalidTime, invalidDuration, over12h, duplicateProgrammes:duplicates,
      sample:normalized[0] ? { channelName:allPrograms.find(p=>String(p.ContentChannelID)===normalized[0].channel)?.channelName, title:normalized[0].title, sourceStart:allPrograms.find(p=>String(p.ContentChannelID)===normalized[0].channel)?.startTimeString, sourceEnd:allPrograms.find(p=>String(p.ContentChannelID)===normalized[0].channel)?.endTimeString, xmlStart:normalized[0].xmlStart, xmlStop:normalized[0].xmlStop } : null,
      xmltvFormatValid:normalized.every(p=>/^\d{14} \+0000$/.test(p.xmlStart) && /^\d{14} \+0000$/.test(p.xmlStop))
    };
    result.ok = result.validation.uniqueChannels >= 50 && valid >= 500 && invalidTime === 0 && invalidDuration === 0 && result.validation.xmltvFormatValid;
    if (!result.ok) result.error = "No se superaron todos los controles de canales, programación y conversión horaria.";
  } catch (e) {
    result.ok = false;
    result.error = String(e?.message || e);
  }
  return result;
}

const results = [];
for (const country of countries) {
  console.log("Prueba integral de 3 días: " + country.name);
  results.push(await test(country));
}
const report = {
  testedAt: new Date().toISOString(),
  method: "GET session + POST /GetProgramming for today and next 2 local dates; production-like payload; local wall-time parse to UTC XMLTV; deduplication and data validation",
  countries: results
};
await fs.mkdir("test-results", { recursive: true });
await fs.writeFile("test-results/colombia-ecuador-3day.json", JSON.stringify(report, null, 2) + "\n");
console.log("INFORME_COMPLETO " + JSON.stringify(report));
if (results.some(r => !r.ok)) process.exitCode = 1;
