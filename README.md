# DIRECTV EPG

Guía electrónica de programación (EPG) consolidada para DIRECTV Latinoamérica.

## Fuentes incluidas

- DIRECTV Perú
- DIRECTV Colombia
- DIRECTV Ecuador
- DIRECTV Chile
- DIRECTV Argentina
- DIRECTV Uruguay

Este repositorio es independiente.

## Salida

- `epg.xml`: guía en formato XMLTV.
- `epg.xml.gz`: versión comprimida para reproductores IPTV.

## Guía EPG

El link de la guía EPG, es de uso exclusivo del autor.

## Funcionamiento

Consulta los catálogos y horarios de las seis fuentes DIRECTV, conserva identificadores diferenciados por país y normaliza las marcas de tiempo a UTC (`+0000`). La validación registra el resumen de canales, programas, duplicados y solapamientos.

La actualización automática se ejecuta cada tres horas. La disponibilidad y cobertura dependen de las fuentes de origen.
