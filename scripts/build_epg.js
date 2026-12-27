import fs from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { collectDirectv, escXml } from "./directv.js";
import { collectOtherDirectv } from "./directv_multicountry.js";

const generatedAt = new Date().toISOString();

// Perú conserva exactamente su extractor actual. Las otras cinco fuentes
// se ejecutan de forma independiente: un fallo nacional no interrumpe las demás.
const peru = await collectDirectv();
const otherResults = await collectOtherDirectv();
const countryReports = [
  { country:"Perú", code:"pe", ok:true, channels:peru.channels.length, programmes:peru.programmes.length },
  ...otherResults.map(x=>({ ...x.report, ok:x.ok }))
];
const channels = [...peru.channels, ...otherResults.flatMap(x=>x.channels)];
const programmes = [...peru.programmes, ...otherResults.flatMap(x=>x.programmes)];
if (!peru.channels.length || !peru.programmes.length) throw new Error("La guía de DIRECTV Perú quedó vacía; no se genera el XML.");
if (channels.length !== new Set(channels.map(c=>c.id)).size) throw new Error("Se detectaron IDs de canal duplicados entre países.");

const seen = new Set();
const uniqueProgrammes = [];
for (const p of programmes) {
  const key = [p.channel,p.start,p.stop,p.title].join("|");
  if (!seen.has(key)) { seen.add(key); uniqueProgrammes.push(p); }
}
uniqueProgrammes.sort((a,b)=>a.start.localeCompare(b.start)||a.channel.localeCompare(b.channel));

const channelXml = channels.map(c =>
  '  <channel id="' + escXml(c.id) + '">\\n' +
  '    <display-name>' + escXml(c.name) + '</display-name>\\n' +
  (c.number ? '    <display-name>' + escXml(c.number) + '</display-name>\\n' : "") +
  (c.icon ? '    <icon src="' + escXml(c.icon) + '" />\\n' : "") + '  </channel>'
).join("\\n");
const programmeXml = uniqueProgrammes.map(p =>
  '  <programme start="' + p.start + '" stop="' + p.stop + '" channel="' + escXml(p.channel) + '">\\n' +
  '    <title lang="es">' + escXml(p.title) + '</title>\\n' +
  (p.desc ? '    <desc lang="es">' + escXml(p.desc) + '</desc>\\n' : "") + '  </programme>'
).join("\\n");

const byChannel = new Map();
for (const p of uniqueProgrammes) { if(!byChannel.has(p.channel)) byChannel.set(p.channel,[]); byChannel.get(p.channel).push(p); }
let overlaps=0;
for(const entries of byChannel.values()) {
  entries.sort((a,b)=>a.start.localeCompare(b.start));
  let furthest=null;
  for(const p of entries) { if(furthest&&p.start<furthest.stop) overlaps++; if(!furthest||p.stop>furthest.stop) furthest=p; }
}
const xml='<?xml version="1.0" encoding="UTF-8"?>\\n<!DOCTYPE tv SYSTEM "xmltv.dtd">\\n'+
  '<tv generator-info-name="ottlat/directv" generator-info-url="https://github.com/ottlat/directv">\\n'+
  channelXml+"\\n"+programmeXml+"\\n</tv>\\n";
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
console.log("Validación por país: "+JSON.stringify(countryReports));
console.log("Solapamientos: "+overlaps+"; duplicados eliminados: "+report.duplicatesRemoved);
if(!report.publicationReady) console.warn("La compilación de preparación contiene países fallidos; revisar validation.json antes de publicar.");
