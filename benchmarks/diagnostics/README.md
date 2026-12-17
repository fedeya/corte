# Cuándo confiar en los diagnósticos de corte

Un agente puede terminar revisando el video equivocado, corrigiendo un cuadro que no contiene el problema
o ignorando una voz que apenas sobresale del fondo. Los tres casos tienen algo en común. Al pasar de una etapa a otra se pierde
un dato y la siguiente etapa saca una conclusión más fuerte de lo que puede demostrar.

Revisé el recorrido desde la película hasta `check`, `timeline`, `listen` y `rhythm` en
[main, 9cc161d9](https://github.com/fedeya/corte/tree/9cc161d9d2d0d352c9640e909d9b560439ae3b34).
Separé la regresión de [#508, 80cdb7b0](https://github.com/fedeya/corte/pull/508) de los resultados de esa base.
Los casos son pruebas dirigidas. Los tonos permiten verificar las mediciones, pero no miden comprensión humana.

## Orden de trabajo

1. **Antes de integrar #508**, conservar el nivel medido del fondo al evaluar la claridad de la voz.
2. **Restablecer la confianza en la CLI.** Reservar stdout para la respuesta y verificar de qué render
   viene el archivo antes de asociarlo a las tomas. Los dos fallos afectan a cualquier agente que revise una edición.
3. **Corregir el tiempo que se informa.** Proyectar avisos a las apariciones que los contienen y distinguir
   huecos entre frases de silencio medido. Se pueden resolver de forma independiente.
4. **Revisar los bordes del texto** con el contexto temporal de la toma y la forma real de los glifos.
   Mantener la geometría tipográfica para distribuir texto.
5. **Aclarar la atribución de picos** antes de cambiar el mezclador. El resultado actual admite una interpretación válida.

## Cómo repetir las pruebas

Desde la raíz del repo, con Bun, el módulo nativo de la plataforma y FFmpeg disponibles.
[La película](./Probe.ts) usa 240 × 120 a 10 fps, la fuente del ejemplo y una voz sintética local.
Los rangos excluyen el cuadro final. Ejecutar los bloques en la misma terminal, sin detenerse ante los
errores deliberados de `broken` y del control de duración. Usar la CLI y la película del mismo entorno.
Al mezclar la CLI compilada con la película que importa el código fuente del workspace, la fuente Inter
apareció como no declarada. Las pruebas funcionaron tanto con ambos desde el código fuente como con
ambos desde el paquete compilado. Queda por aislar por qué falla esa combinación.

```sh
bun install --frozen-lockfile
out=$(mktemp -d)
export CORTE_CACHE="$out/cache"
probe() {
  local action="$1" sample="$2"
  shift 2
  bun packages/cli/src/cli.ts "$action" benchmarks/diagnostics/Probe.ts \
    --input "{\"sample\":\"$sample\"}" "$@"
}
```

### El aviso de voz tapada desaparece cuando el fondo baja 0,2 dB

```sh
probe listen above --json
probe listen below --json
```

La voz se mantiene en −68,02 LUFS. En la base, al pasar el fondo de −69,90 a −70,10 LUFS,
el margen de la primera frase pasa de 1,88 a 2,08 dB. Ambos quedan por debajo de los 6 dB
que disparan el aviso. Al ejecutar la misma película en #508, el segundo margen pasa a
`"Infinity"` y se pierde el aviso de esa frase. Sigue el aviso de volumen general bajo.

En [over de #508](https://github.com/fedeya/corte/blob/80cdb7b021a07b12b13e673e173bed78f175e2e6/packages/core/src/audio/loudness.ts#L156-L163)
el promedio del fondo se convierte en silencio antes de calcular la diferencia. El umbral absoluto de
[BS.1770-5, anexo 1](https://www.itu.int/dms_pubrec/itu-r/rec/bs/R-REC-BS.1770-5-202311-I%21%21PDF-E.pdf#page=8)
selecciona bloques para medir el programa. Por sí solo no demuestra que el fondo sea despreciable frente a esa voz.

**Corrección.** Conservar el medidor compartido y las potencias de la voz y del fondo durante los
mismos bloques hablados. Comparar los niveles finitos antes de redondear o decidir cómo mostrar residuos
ínfimos. Probar ambos lados del umbral, fondo realmente nulo, voz muda y una voz clara sobre ruido residual.
El texto de presentación puede simplificarse sin cambiar la decisión.

### Un error de la vista rompe la respuesta JSON

```sh
probe check broken --json > "$out/check.json"
probe frame broken --at 0 --output "$out/bad.png" --json > "$out/frame.json"
probe render broken --processes 1 --output "$out/bad.mp4" --json > "$out/render.json"
for f in "$out"/*.json; do bun -e 'JSON.parse(await Bun.stdin.text())' < "$f"; done
```

La vista lanza una excepción sin imprimir nada. Los tres comandos salen con código 1 y el último renglón
contiene el error correcto, pero el registro de Effect UI lo precede en stdout. Fallan las tres lecturas
completas. [El adaptador](../../packages/core/src/effect-ui/renderer.ts#L1112) ya recoge el fallo y
[la CLI](../../packages/cli/src/terminal/report.ts#L172) ya lo convierte en una respuesta.
[El helper de las pruebas](../../packages/cli/test/cli-json.test.ts#L175) parsea sólo la última línea.
Eso deja pasar el problema en casos que no comprueban además la cantidad de líneas.

**Corrección comprobada en una copia temporal.** Al proveer `Logger.LogToStderr` en
[la entrada de la CLI](../../packages/cli/src/cli.ts#L51), las tres salidas pasaron a ser un objeto JSON
cada una. Se conservaron los detalles en stderr y la salida 1. Agregar pruebas que parseen stdout entero,
tanto en éxito como en error. Esta prueba cubre los registros de Effect, no escrituras arbitrarias del usuario.

### Dos renders distintos pueden pasar por la misma edición

```sh
probe render edge --shot Dark --output "$out/dark.mp4"
probe rhythm edge "$out/dark.mp4" --shot Card --json
probe rhythm edge "$out/dark.mp4" --json

probe render edge --output "$out/last.mp4"
cp "$out/last.mp4" "$out/before.mp4"
probe render broken --processes 1 --output "$out/last.mp4" --json
cmp "$out/before.mp4" "$out/last.mp4"
probe rhythm broken "$out/last.mp4" --json
```

`Dark` y `Card` duran diez cuadros cada una. El primer informe acepta el negro de `Dark` y lo atribuye
a `Card` desde el cuadro 0. El control con la película completa rechaza correctamente diez cuadros en
vez de veinte. En la segunda prueba falla el render, `cmp` confirma que el archivo sigue intacto y
`rhythm` devuelve `ok: true` para la versión que acaba de fallar.

[Rhythm](../../packages/cli/src/commands/rhythm.ts#L172-L188) toma los nombres del plan actual y
[verifica duración y frecuencia](../../packages/cli/src/commands/rhythm.ts#L226-L237) contra el archivo.
Eso permite alinear tiempos. Falta la evidencia que vincula esos bytes a esa selección.
[Publicar sólo al terminar](../../packages/core/src/render/output.ts#L11-L26) preserva el último archivo bueno
y conviene mantenerlo. El riesgo de confundirlo con el nuevo ya aparece en [#355](https://github.com/fedeya/corte/issues/355).

**Corrección.** Vincular el resultado de cada render exitoso con el resumen criptográfico del archivo, la
entrada resuelta, el montaje, el rango y la versión del plan y sus dependencias verificables. Registrar por
separado si el último intento falló, incluso al repetir el mismo plan. Una discrepancia conocida debe explicar
qué volver a renderizar. Si faltan datos de origen, permitir medir el archivo e indicar que la asociación con
el plan está sin verificar. Probar también un archivo reemplazado y uno externo. El [control de reutilización](../../packages/core/src/render/reuse.ts#L676-L692)
ya distingue dependencias que puede comprobar. [Remotion](https://www.remotion.dev/docs/renderer/render-media)
permite especificar rango y metadatos al renderizar. Incluir esos datos ayuda a reconstruir la selección,
aunque por sí solos tampoco prueban la identidad del archivo.

### Un aviso cae antes de que empiece el montaje

```sh
probe timeline nest --nest test --json
probe timeline nest --json
```

La película captura un error de ganancia en el cuadro local 10 de `test`. La primera aparición ocupa
[10, 15) y reproduce sólo los cuadros locales [15, 20). La segunda ocupa [15, 35) y reproduce todo.
La advertencia local dice 10. La global dice **5**. El primer cuadro que contiene el evento es **25**.

[firstPlayed](../../packages/core/src/film/nest-placements.ts#L76-L94) conserva una función por nombre.
Al aplicarla a todo el montaje, [los avisos](../../packages/core/src/film/warnings.ts#L111-L129) extrapolan
incluso instantes descartados por el recorte. Limitar el resultado al largo de la película no corrige eso.

**Corrección.** Conservar el instante local y buscar la primera aparición que efectivamente lo incluye,
componiendo recortes y velocidades en cada nivel. Si ninguna lo incluye, mantener el aviso local sin
inventar un cuadro global. [playedThrough y heardIn](../../packages/core/src/film/nest-placements.ts#L101-L152)
ya intersectan intervalos para el audio. Compartir esa operación respetando que un sonido puede seguir
después del corte visual. Probar el caso anterior, dos niveles, cambio de velocidad y recorte total.

### Una pausa entre frases contiene un eco

```sh
probe timeline echo
probe timeline echo --json
probe listen echo --range 12:16 --json
probe render echo --output "$out/echo.wav"
ffmpeg -hide_banner -i "$out/echo.wav" -af 'atrim=start=1:end=2,volumedetect' -f null -
```

La campana original dura 0,1 s. La primera frase termina en 1 s y la siguiente empieza en 2 s.
`timeline` dice `nothing plays` y devuelve `under: []` en ese hueco. `listen` mide −21,99 dBTP
entre los cuadros 12 y 16. En el WAV hay una muestra de amplitud absoluta 2607 sobre 32768 a los
1,30025 s, justo donde vuelve la campana. Pico de muestras y pico verdadero son medidas distintas.

[inputs](../../packages/core/src/audio/placements.ts#L203-L218) enumera intervalos de fuentes.
[silencesOf](../../packages/cli/src/commands/timeline.ts#L94-L139) interpreta una lista vacía como
ausencia de sonido. La duración de la fuente no incluye lo que genera el filtro.

**Corrección.** Informar la pausa de diálogo y las fuentes programadas con lo que sabe el plan.
Reservar las afirmaciones de silencio para una medición de la mezcla. Si se necesita atribuir el sonido,
medir las pistas procesadas. Así `timeline` sigue siendo barato. Probar eco, reverberación, una fuente
con ganancia cero y un hueco realmente vacío. [fframes](https://github.com/dmtrKovalenko/fframes/blob/main/skills/fframes-video/references/audio.md)
separa la cronología de la consulta de audio en un instante y [Remotion](https://www.remotion.dev/docs/renderer/get-silent-parts)
busca silencios en el medio con un umbral explícito.

### Al revisar un solo cuadro se pierde un aviso válido

```sh
probe check edge --range 0:10 --json
probe check edge --range 4:5 --json
probe check edge --range 4:6 --json
```

La etiqueta está fija en x = −10 durante toda la toma. Aparece `text_off_frame` al revisar la toma
y al revisar dos cuadros, pero desaparece al pedir sólo el 4. Para [evitar alertas durante entradas y salidas](https://github.com/fedeya/corte/issues/305),
[check compara posiciones consecutivas](../../packages/core/src/render/check.ts#L382-L394).
[La comparación empieza vacía](../../packages/core/src/render/check.ts#L909-L914) en cada rango.

**Corrección.** Separar el rango que se informa del contexto que se lee. Usar un vecino dentro de la
misma toma cuando exista y emitir sólo los avisos del intervalo pedido. Probar cuadro inicial, último
cuadro y una entrada animada. Para una toma de un solo cuadro, decidir explícitamente cómo informar
la falta de evidencia de movimiento.

### La caja de línea sobresale aunque los dígitos entran completos

```sh
for s in digits inset; do
  probe check "$s" --json
  probe frame "$s" --at 2 --output "$out/$s.png"
done
ffmpeg -loglevel error -i "$out/digits.png" -vf crop=240:80:0:0 -pix_fmt rgba -f rawvideo "$out/top.raw"
ffmpeg -loglevel error -i "$out/inset.png" -vf crop=240:80:0:40 -pix_fmt rgba -f rawvideo "$out/control.raw"
cmp "$out/top.raw" "$out/control.raw"
```

Con `8888` en Inter SemiBold a 24 px y línea base en y = 20, `check` informa un borde superior
en −3,25. Los 709 píxeles de texto ocupan las filas 2 a 20. Al bajar el texto 40 px, los mismos
709 píxeles ocupan las filas 42 a 60 y desaparece el aviso. Los recortes coinciden byte por byte.

El aviso describe correctamente la caja tipográfica. Usarlo para inferir que se cortaron letras genera
un falso positivo. [inspectLines](../../packages/core/src/layout/text-lines.ts#L299-L314) obtiene los
límites de los glifos, pero [la inspección](../../packages/core/src/layout/inspect.ts#L386-L405)
pasa la caja de línea a [la regla de bordes](../../packages/core/src/render/check.ts#L419-L443).
[paintedText](../../packages/core/src/layout/geometry.ts#L223-L234) incluye la caja en la unión y
por eso tampoco resuelve este caso.

**Corrección.** Usar la caja tipográfica para reservar espacio y los límites de los glifos ya formados
para diagnosticar cortes, con las mismas transformaciones, trazos y recortes que al dibujar.
[Skia](https://api.skia.org/classSkFont.html) también distingue avance y límites del dibujo.
Contrastar con píxeles de un acento realmente recortado, texto girado y una máscara. Una caja geométrica
por sí sola tampoco determina la visibilidad final.

### Atribuir un pico a una fuente o a una reproducción

```sh
for s in shared separate; do
  probe listen "$s" --json
  probe render "$s" --output "$out/$s.wav"
done
cmp "$out/shared.wav" "$out/separate.wav"
```

Dos golpes iguales coinciden con una campana. Si se reproduce dos veces `tap`, el informe atribuye
el pico a `tap` (−1,4 dBFS). Si uno se llama `second`, gana `bell` (−3,5 dBFS). Los WAV son idénticos.
[triggerOf](../../packages/core/src/audio/soundtrack.ts#L1106-L1136) reconstruye una ventana del pico
y agrupa por nombre. La contribución conjunta de una fuente es útil para editarla. Es otra pregunta
cuál de sus reproducciones conviene bajar.

**Riesgo, sin error de mezcla demostrado.** Precisar la unidad de atribución en el consejo de
[#314](https://github.com/fedeya/corte/issues/314). Conservar la identidad de cada reproducción hasta
agrupar y comprobar que la ventana de diagnóstico suma igual que la mezcla antes del limitador,
incluidos procesamiento compartido, atenuación por voz y cancelación de fase. Sólo entonces evaluar
cuánto cálculo conviene compartir.

## Qué conservar

La publicación atómica, el medidor común y las coordenadas locales resuelven problemas reales.
La simplificación que falta es que cada etapa conserve lo que sabe hasta que se use. El render puede
identificar su archivo, el montaje conoce cada aparición, el motor de texto conoce los glifos y el
mezclador tiene las muestras. La CLI puede explicar qué se comprobó y qué quedó sin medir.

Esto aplica los [principios 1, 4, 6 y 7](../../DESIGN.md) al trabajo de [#419](https://github.com/fedeya/corte/issues/419).
Se puede corregir cada frontera con los datos existentes sin imponer una representación única de tiempo
a muestras de audio y cuadros de video, ni agregar opciones a las películas.
