const countries = [
  { code: "co", name: "Colombia", host: "www.directv.com.co", zone: "America/Bogota" },
  { code: "ec", name: "Ecuador", host: "www.directv.com.ec", zone: "America/Guayaquil" },
  { code: "cl", name: "Chile", host: "www.directv.cl", zone: "America/Santiago" },
  { code: "ar", name: "Argentina", host: "www.directv.com.ar", zone: "America/Argentina/Buenos_Aires" },
  { code: "uy", name: "Uruguay", host: "www.directv.com.uy", zone: "America/Montevideo" }
];

function zonedParts(date, zone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  const out = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return { year: Number(out.year), month: Number(out.month), day: Number(out.day), hour: Number(out.hour) };
}

async function test(country) {
  const base = "https://" + country.host + "/guia/guia.aspx";
  const result = { country: country.name, code: country.code, guideUrl: base };
  try {
    const page = await fetch(base, {
      headers: {
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/139.0.0.0 Safari/537.36",
        "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "es-419,es;q=0.9"
      },
      signal: AbortSignal.timeout(40000),
      redirect: "follow"
    });
    result.getStatus = page.status;
    result.finalUrl = page.url;
    result.getContentType = page.headers.get("content-type");
    const cookies = typeof page.headers.getSetCookie === "function"
      ? page.headers.getSetCookie()
      : [page.headers.get("set-cookie")].filter(Boolean);
    result.sessionCookies = cookies.length;
    await page.body?.cancel();
    if (!page.ok) throw new Error("GET guía HTTP " + page.status);

    const now = new Date();
    const local = zonedParts(now, country.zone);
    result.localDateUsed = local.year + "-" + String(local.month).padStart(2,"0") + "-" + String(local.day).padStart(2,"0");
    result.localHourUsed = local.hour;
    const payload = {
      filterParam: {
        day: local.day, month: local.month, year: local.year,
        time: local.hour, minute: 0, offSetValue: 0,
        homeScreenFilter: "", filtersScreenFilters: [""], isHd: ""
      }
    };
    const cookie = cookies.map(v => v.split(";")[0]).filter(Boolean).join("; ");
    const response = await fetch(base + "/GetProgramming", {
      method: "POST",
      headers: {
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/139.0.0.0 Safari/537.36",
        "accept": "*/*",
        "accept-language": "es-419,es;q=0.9",
        "content-type": "application/json; charset=UTF-8",
        "cookie": cookie,
        "origin": "https://" + country.host,
        "referer": base,
        "x-requested-with": "XMLHttpRequest"
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45000),
      redirect: "follow"
    });
    result.postStatus = response.status;
    result.postContentType = response.headers.get("content-type");
    const raw = await response.text();
    result.responseBytes = Buffer.byteLength(raw);
    if (!response.ok) throw new Error("POST GetProgramming HTTP " + response.status);
    let data;
    try { data = JSON.parse(raw); }
    catch { throw new Error("POST no devolvió JSON válido: " + raw.slice(0,180).replace(/\s+/g," ")); }
    result.topLevelKeys = Object.keys(data || {});
    if (!Array.isArray(data?.d)) throw new Error("JSON sin arreglo data.d: " + JSON.stringify(data).slice(0,220));
    result.channels = data.d.length;
    result.programmes = data.d.reduce((n, ch) => n + (Array.isArray(ch.ProgramList) ? ch.ProgramList.length : 0), 0);
    result.channelSample = data.d.slice(0,3).map(ch => ({
      name: ch.ChannelName || ch.ChannelFullName || null,
      number: ch.ChannelNumber ?? null,
      contentIdPresent: Boolean(ch.ContentChannelID),
      programmes: Array.isArray(ch.ProgramList) ? ch.ProgramList.length : 0
    }));
    const firstProgram = data.d.find(ch => ch.ProgramList?.length)?.ProgramList?.[0];
    result.programSample = firstProgram ? {
      title: firstProgram.title || null,
      startTimeString: firstProgram.startTimeString || null,
      endTimeString: firstProgram.endTimeString || null,
      descriptionPresent: Boolean(firstProgram.description)
    } : null;
    result.ok = result.channels > 0 && result.programmes > 0;
    if (!result.ok) result.error = "La respuesta contiene cero canales o programas.";
  } catch (e) {
    result.ok = false;
    result.error = String(e?.message || e);
  }
  return result;
}

const results = [];
for (const country of countries) {
  console.log("Probando " + country.name + "...");
  results.push(await test(country));
}
const report = {
  testedAt: new Date().toISOString(),
  method: "GET guide session + POST /GetProgramming",
  countries: results
};
await import("node:fs/promises").then(fs => fs.mkdir("test-results", { recursive: true }));
await import("node:fs/promises").then(fs => fs.writeFile("test-results/multicountry.json", JSON.stringify(report, null, 2) + "\n"));
for (const r of results) {
  console.log(JSON.stringify({ country: r.country, ok: r.ok, getStatus: r.getStatus, postStatus: r.postStatus, channels: r.channels, programmes: r.programmes, error: r.error || null }));
}
if (results.every(r => !r.ok)) process.exitCode = 1;
