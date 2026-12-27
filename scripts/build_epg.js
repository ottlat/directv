import fs from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { collectDirectv, escXml } from "./directv.js";
import { collectOtherDirectv } from "./directv_multicountry.js";

const generatedAt = new Date().toISOString();
const previousPath = process.env.PREVIOUS_EPG || "previous/epg.xml";

function decodeXml(value) {
  return String(value ?? "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}
function attr(source, name) {
  const match = source.match(new RegExp('(?:^|\\s)' + name + '="([^"]*)"'));
  return match ? decodeXml(match[1]) : "";
}
function innerText(source, tag) {
  const match = source.match(new RegExp("<" + tag + "\\b[^>]*>([\\s\\S]*?)</" + tag + ">"));
  return match ? decodeXml(match[1].replace(/<[^>]+>/g, "").trim()) : "";
}
async function previousCountry(code) {
  const xml = await fs.readFile(previousPath, "utf8");
  const prefix = "directv." + code + ".";
  const channels = [];
  for (const match of xml.matchAll(/<channel\b([^>]*)>([\s\S]*?)<\/channel>/g)) {
    const id = attr(match[1], "id");
    if (!id.startsWith(prefix)) continue;
    const names = [...match[2].matchAll(/<display-name\b[^>]*>([\s\S]*?)<\/display-name>/g)]
      .map(x => decodeXml(x[1].replace(/<[^>]+>/g, "").trim()));
    const icon = match[2].match(/<icon\b([^>]*)\/?\s*>/);
    channels.push({ id, name: names[0] || "", number: names[1] || "", icon: icon ? attr(icon[1], "src") : "" });
  }
  const ids = new Set(channels.map(c => c.id));
  const programmes = [];
  for (const match of xml.matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/g)) {
    const channel = attr(match[1], "channel");
    if (!ids.has(channel)) continue;
    const start = attr(match[1], "start");
    const stop = attr(match[1], "stop");
    const title = innerText(match[2], "title");
    if (start && stop && title) programmes.push({ channel, start, stop, title, desc: innerText(match[2], "desc") });
  }
  if (channels.length < 50 || programmes.length < 500) {
    throw new Error("La última guía publicada no contiene respaldo válido para " + code.toUpperCase() +
      " (" + channels.length + " canales, " + programmes.length + " programas).");
  }
  return { channels, programmes };
}
async function withFallback(code, country, fresh, error) {
  if (fresh?.channels?.length && fresh?.programmes?.length) {
    return {
      channels: fresh.channels, programmes: fresh.programmes,
      report: { country, code, ...(fresh.report || {}), ok: true, status: "actualizado", sourceOk: true, usedFallback: false, channels: fresh.channels.length, programmes: fresh.programmes.length }
    };
  }
  const previous = await previousCountry(code);
  return {
    channels: previous.channels, programmes: previous.programmes,
    report: {
      country, code, ok: true, status: "conservado", sourceOk: false, usedFallback: true,
      channels: previous.channels.length, programmes: previous.programmes.length,
      error: String(error?.message || error || "La fuente no devolvió datos válidos.")
    }
  };
}

let peruFresh = null, peruError = null;
try { peruFresh = await collectDirectv(); }
catch (error) { peruError = error; console.error("DIRECTV Perú: " + (error?.message || error)); }
const peru = await withFallback("pe", "Perú", peruFresh, peruError);

const otherResults = await collectOtherDirectv();
const countryNames = { co: "Colombia", ec: "Ecuador", cl: "Chile", ar: "Argentina", uy: "Uruguay" };
const otherResolved = [];
for (const result of otherResults) {
  const code = result.report.code;
  otherResolved.push(await withFallback(code, countryNames[code], result.ok ? result : null, result.report.error));
}
const countryReports = [peru.report, ...otherResolved.map(x => x.report)];
const channels = [...peru.channels, ...otherResolved.flatMap(x => x.channels)];
const programmes = [...peru.programmes, ...otherResolved.flatMap(x => x.programmes)];
if (countryReports.length !== 6 || countryReports.some(c => !c.ok)) {
  throw new Error("No se dispone de una guía nueva ni de respaldo válido para todos los países. Se cancela la publicación.");
}
if (channels.length !== new Set(channels.map(c => c.id)).size) throw new Error("Se detectaron IDs de canal duplicados entre países.");

const seen = new Set();
const uniqueProgrammes = [];
for (const p of programmes) {
  const key = [p.channel,p.start,p.stop,p.title].join("|");
  if (!seen.has(key)) { seen.add(key); uniqueProgrammes.push(p); }
}
uniqueProgrammes.sort((a,b)=>a.start.localeCompare(b.start)||a.channel.localeCompare(b.channel));

const channelXml = channels.map(c =>
  '  <channel id="' + escXml(c.id) + '">\n' +
  '    <display-name>' + escXml(c.name) + '</display-name>\n' +
  (c.number ? '    <display-name>' + escXml(c.number) + '</display-name>\n' : "") +
  (c.icon ? '    <icon src="' + escXml(c.icon) + '" />\n' : "") + '  </channel>'
).join("\n");
const programmeXml = uniqueProgrammes.map(p =>
  '  <programme start="' + p.start + '" stop="' + p.stop + '" channel="' + escXml(p.channel) + '">\n' +
  '    <title lang="es">' + escXml(p.title) + '</title>\n' +
  (p.desc ? '    <desc lang="es">' + escXml(p.desc) + '</desc>\n' : "") + '  </programme>'
).join("\n");

const byChannel = new Map();
for (const p of uniqueProgrammes) { if(!byChannel.has(p.channel)) byChannel.set(p.channel,[]); byChannel.get(p.channel).push(p); }
let overlaps=0;
for(const entries of byChannel.values()) {
  entries.sort((a,b)=>a.start.localeCompare(b.start));
  let furthest=null;
  for(const p of entries) { if(furthest&&p.start<furthest.stop) overlaps++; if(!furthest||p.stop>furthest.stop) furthest=p; }
}
const xml='<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE tv SYSTEM "xmltv.dtd">\n'+
  '<tv generator-info-name="ottlat/directv" generator-info-url="https://github.com/ottlat/directv">\n'+
  channelXml+"\n"+programmeXml+"\n</tv>\n";
const report={
  generatedAt,source:"DIRECTV Latinoamérica",countries:countryReports,
  windowDays:3,channels:channels.length,programmes:uniqueProgrammes.length,
  duplicatesRemoved:programmes.length-uniqueProgrammes.length,overlappingProgrammes:overlaps,
  publicationReady:countryReports.every(c=>c.ok)
};
await fs.mkdir("dist",{recursive:true});
await fs.writeFile("dist/epg.xml",xml);
await fs.writeFile("dist/epg.xml.gz",gzipSync(Buffer.from(xml)));
await fs.writeFile("dist/validation.json",JSON.stringify(report,null,2));
console.log("DIRECTV Latinoamérica: "+channels.length+" canales, "+uniqueProgrammes.length+" programas.");
console.log("Estado por país: "+JSON.stringify(countryReports));
console.log("Solapamientos: "+overlaps+"; duplicados eliminados: "+report.duplicatesRemoved);
