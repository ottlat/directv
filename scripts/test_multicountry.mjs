import fs from "node:fs/promises";

const countries = [
  { code: "co", name: "Colombia", host: "www.directv.com.co", zone: "America/Bogota" },
  { code: "ec", name: "Ecuador", host: "www.directv.com.ec", zone: "America/Guayaquil" }
];

function zonedParts(date, zone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  const out = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return { year: +out.year, month: +out.month, day: +out.day, hour: +out.hour };
}

const commonHeaders = {
  accept: "*/*",
  "accept-language": "es-419,es;q=0.9",
  "cache-control": "no-cache",
  connection: "keep-alive",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36"
};

async function test(country) {
  const guideUrl = `https://${country.host}/guia/guia.aspx`;
  const result = { country: country.name, code: country.code, guideUrl };
  try {
    const page = await fetch(guideUrl, {
      headers: {
        ...commonHeaders,
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
        "accept-encoding": "gzip, deflate, br",
        host: country.host,
        pragma: "no-cache",
        referer: "https://www.google.com/",
        "sec-fetch-dest": "document",
        "sec-fetch-mode": "navigate",
        "sec-fetch-site": "same-origin",
        "sec-fetch-user": "?1",
        "sec-gpc": "1",
        "sec-ch-ua": '"Not;A=Brand";v="99", "Chromium";v="139", "Google Chrome";v="139"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
        "upgrade-insecure-requests": "1"
      },
      signal: AbortSignal.timeout(45000)
    });
    result.getStatus = page.status;
    result.finalUrl = page.url;
    const setCookies = typeof page.headers.getSetCookie === "function"
      ? page.headers.getSetCookie()
      : [page.headers.get("set-cookie")].filter(Boolean);
    result.sessionCookies = setCookies.length;
    const cookie = setCookies.map(v => v.split(";")[0]).filter(Boolean).join("; ");
    await page.body?.cancel();
    if (!page.ok) throw new Error(`GET guía HTTP ${page.status}`);

    const local = zonedParts(new Date(), country.zone);
    result.localDate = `${local.year}-${String(local.month).padStart(2,"0")}-${String(local.day).padStart(2,"0")}`;
    result.localHour = local.hour;

    // Repetir con el mismo contrato del extractor peruano, variando solo la hora solicitada.
    const attempts = [...new Set([0, local.hour, 6, 12, 18])];
    result.attempts = [];
    for (const hour of attempts) {
      const payload = {
        filterParam: {
          day: local.day, month: local.month, year: local.year,
          time: hour, minute: 0, offSetValue: 0,
          homeScreenFilter: "", filtersScreenFilters: [""], isHd: ""
        }
      };
      const response = await fetch(guideUrl + "/GetProgramming", {
        method: "POST",
        headers: {
          ...commonHeaders,
          accept: "*/*",
          "content-type": "application/json; charset=UTF-8",
          cookie,
          origin: `https://${country.host}`,
          referer: guideUrl,
          "x-requested-with": "XMLHttpRequest",
          "sec-fetch-dest": "empty",
          "sec-fetch-mode": "cors",
          "sec-fetch-site": "same-origin",
          "sec-gpc": "1",
          "sec-ch-ua": '"Not;A=Brand";v="99", "Chromium";v="139", "Google Chrome";v="139"',
          "sec-ch-ua-mobile": "?0",
          "sec-ch-ua-platform": '"Windows"',
          uzlc: "true"
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(45000)
      });
      const raw = await response.text();
      const attempt = { time: hour, http: response.status, bytes: Buffer.byteLength(raw), contentType: response.headers.get("content-type") };
      try {
        const data = JSON.parse(raw);
        attempt.responseKeys = Object.keys(data || {});
        if (Array.isArray(data?.d)) {
          attempt.channels = data.d.length;
          attempt.programmes = data.d.reduce((n, ch) => n + (Array.isArray(ch.ProgramList) ? ch.ProgramList.length : 0), 0);
          const first = data.d.find(ch => ch.ProgramList?.length)?.ProgramList?.[0];
          attempt.sample = first ? {
            channel: data.d.find(ch => ch.ProgramList?.length)?.ChannelName || null,
            title: first.title || null,
            start: first.startTimeString || null,
            end: first.endTimeString || null
          } : null;
        } else {
          attempt.dValue = data?.d ?? null;
          attempt.bodyPreview = raw.slice(0, 240);
        }
      } catch {
        attempt.bodyPreview = raw.slice(0, 240);
      }
      result.attempts.push(attempt);
      console.log(JSON.stringify({ country: country.name, ...attempt }));
    }
    result.ok = result.attempts.some(a => a.channels > 0 && a.programmes > 0);
    if (!result.ok) result.error = "Ninguna variante devolvió canales y programas.";
  } catch (e) {
    result.ok = false;
    result.error = String(e?.message || e);
  }
  return result;
}

const results = [];
for (const country of countries) {
  console.log("Probando " + country.name + " con headers completos y variantes de hora...");
  results.push(await test(country));
}
const report = {
  testedAt: new Date().toISOString(),
  method: "GET session + POST /GetProgramming; production-like headers; times 0, local hour, 6, 12, 18",
  countries: results
};
await fs.mkdir("test-results", { recursive: true });
await fs.writeFile("test-results/colombia-ecuador-retest.json", JSON.stringify(report, null, 2) + "\n");
for (const r of results) {
  console.log("RESUMEN " + JSON.stringify({ country: r.country, ok: r.ok, getStatus: r.getStatus, attempts: r.attempts?.map(a => ({time:a.time,http:a.http,bytes:a.bytes,channels:a.channels,programmes:a.programmes,dValue:a.dValue})), error: r.error || null }));
}
if (results.every(r => !r.ok)) process.exitCode = 1;
