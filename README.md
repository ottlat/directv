# DIRECTV Perú EPG

Guía electrónica de programación (EPG) independiente para DIRECTV Perú, basada exclusivamente en la extracción de DIRECTV Perú que utiliza el repositorio `ottlat/pe`.

## Salida

- `epg.xml`: guía en formato XMLTV.
- `epg.xml.gz`: versión comprimida para reproductores IPTV.
- `validation.json`: resumen de la generación y validaciones.

## Funcionamiento

La programación se recopila desde la guía de DIRECTV Perú para una ventana aproximada de tres días. Los identificadores de canal usan el prefijo `directv.pe.` y las marcas de tiempo XMLTV se expresan en UTC.

La automatización se ejecuta cada tres horas y publica los archivos en la rama `gh-pages`.

Este repositorio es independiente de `ottlat/pe`; no modifica ni depende de sus archivos de salida.