# Cuándo puede corte atribuir un resultado a una fuente

**Seis WAV idénticos, un solo aviso correcto.** Una voz está 5,77 dB por debajo de la música.
Al cambiar los FPS, agrupar las voces o anidarlas, cinco de las seis versiones pierden el aviso.
En imagen, cambiar el orden de dibujo de dos cuadrados quietos inventa dos saltos de 100 px.
En ambos casos, una operación conserva el resultado y pierde información que el diagnóstico necesita.

Auditoría de [7dc22c6c](https://github.com/fedeya/corte/tree/7dc22c6cc1d9bf560d11b609b7503cd0e78c86f2)
después de [#549](https://github.com/fedeya/corte/pull/549) y [#556](https://github.com/fedeya/corte/pull/556).
Amplía el [hallazgo sobre grupos](https://github.com/fedeya/corte/pull/556/files)
a reproducciones directas y anidadas. Complementa la [auditoría anterior](https://github.com/fedeya/corte/pull/546).
El alcance es la evidencia que usan los diagnósticos de sonido, movimiento, transcripción y render incremental.

## 1. El mezclador conserva las muestras pero pierde quién alimentó cada efecto

[La película](Audio.ts) coloca dos grabaciones consecutivas de 150 ms a 48 kHz. La música acompaña
solo a la primera. Un ajuste de sonoridad procesa el diálogo desde la muestra 0 hasta la 7200,
fin exclusivo. La segunda grabación empieza exactamente en la 7200. Las dos usan el mismo tono
para que la frecuencia no explique ninguna diferencia.

`Shared` significa que el efecto recibió varias entradas y corte no puede asignar su resultado
a una sola. Acá la pregunta es si la segunda grabación llegó a alimentar ese efecto.
El aviso que se cuenta es el de la primera voz tapada por la música.

| Cómo llegan las voces | 10 fps | 20 fps |
| --- | --- | --- |
| Directas | `Shared`, sin aviso | −5,77 dB, aviso |
| Grupo sin efectos | `Shared`, sin aviso | `Shared`, sin aviso |
| Película anidada sin cambios | `Shared`, sin aviso | `Shared`, sin aviso |

En las seis variantes, la música mide +5,77 dB sobre el resto. El margen del diálogo conjunto
es −5,77 dB. Solo una voz participa en ese intervalo, por lo que su margen debe coincidir.
El WAV idéntico es un control adicional. Dos mezclas con los mismos bytes pueden provenir de
fuentes distintas y tener contribuciones individuales distintas.

- **Directas.** [El lector](../../packages/core/src/audio/placements.ts#L365) empieza el bloque en el
  fotograma que contiene la primera muestra. A 10 fps la segunda grabación lleva 2400 muestras
  iniciales de relleno. A 20 fps empieza en el borde del fotograma. [La prueba de participación](../../packages/core/src/audio/soundtrack.ts#L1360)
  usa el inicio y la longitud del bloque. Los 50 ms de relleno cuentan como otra entrada.
- **Grupo.** [La separación](../../packages/core/src/audio/soundtrack.ts#L1397) produce dos bloques del
  intervalo completo, incluso cuando a uno no llega ninguna fuente. Corregir solo el relleno deja
  este caso roto a 20 fps.
- **Anidación.** [La lectura de la pista anidada](../../packages/core/src/audio/placements.ts#L546)
  conserva cómo volver a separar las muestras. Al [propagar ambos lados](../../packages/core/src/audio/soundtrack.ts#L1400)
  vuelve a usar la extensión de la pista como prueba de participación.
- **Consecuencia.** [La advertencia](../../packages/core/src/render/movie.ts#L1090) solo puede juzgar un margen
  medido. La pérdida ocurre antes de que el informe llegue al comando.

### Controles que delimitan el defecto

| Cambio | Resultado en las seis variantes |
| --- | --- |
| Sin efecto | 0 dB en la primera voz |
| Compresor de música controlado por el diálogo | +10,70 dB en la primera voz |
| El mismo ajuste de sonoridad abarca las dos grabaciones | `Shared` en ambas |

Seleccionar los primeros 150 ms a 20 fps mantiene el fallo de grupo y anidación. Si el efecto
procesó los 300 ms juntos, seleccionar solo la primera voz conserva la dependencia de la segunda.
Dos entradas que nunca se solapan pueden determinar juntas la ganancia de un efecto.
Recortar la lista de entradas a la ventana de escucha daría una respuesta incorrecta.

Las pruebas existentes cubren [grabaciones consecutivas dentro de un fotograma](../../packages/core/test/listen.test.ts#L428),
[dos entradas procesadas juntas](../../packages/core/test/listen.test.ts#L690) y
[una entrada seguida de otra fuera del efecto](../../packages/core/test/listen.test.ts#L745).
Faltaba repetir este último caso desplazando el corte dentro del fotograma y cambiando la ruta.

### Qué cambiaría primero

Conservar **qué reproducciones alimentan cada tramo de señal** al construir la mezcla. En cada
ruta hacen falta el identificador de reproducción, los intervalos de muestras por los que pasa
y la transformación aplicada. El origen de la memoria, el de la señal y la ventana de análisis
pueden ser distintos. Una muestra cuyo valor es cero también puede ser la suma de dos señales en
oposición. Buscar ceros para descartar entradas perdería esa distinción.

1. En [la lectura](../../packages/core/src/audio/placements.ts#L734), registrar el tramo antes de
   rellenar el fotograma. Transportarlo con los mismos cortes, cambios de velocidad y remuestreo
   que producen las muestras. Reutilizar los [intervalos y su intersección](../../packages/core/src/audio/soundtrack.ts#L853).
2. Al sumar, conservar los tramos por entrada, con sus huecos, paradas y colas. Para cada efecto,
   registrar sus entradas durante toda su ventana, incluidos los retornos anteriores. La [planificación de lecturas](../../packages/core/src/audio/soundtrack.ts#L917)
   ya calcula qué hace falta leer. Puede incluir contexto y por sí sola no demuestra participación.
   Separar las señales que controlan una ganancia de las que aportan audio.
3. Hacer que [la atribución de picos](../../packages/core/src/audio/soundtrack.ts#L1294) y
   [el balance individual](../../packages/core/src/audio/soundtrack.ts#L1374) consulten esa misma información.
   Hoy recorren la mezcla por separado. Un pico necesita polaridad y muestras de interpolación.
   El balance necesita potencia por ventana. Compartir el origen preserva ambas preguntas.
   Mantener la medición por bloques y comprobar el costo en [mezclas anidadas](../nest-mix.ts).
   No hace falta guardar un WAV entero por reproducción.

En la primera corrección pondría la matriz anterior en las pruebas de Core, antes de extender
[#38](https://github.com/fedeya/corte/issues/38) a frecuencias. Verificaría además un eco que
atraviesa un corte, dos señales que se cancelan, 44,1 kHz y una selección a 24000/1001 fps.
Esos últimos casos son criterios propuestos para el cambio, fuera de la matriz ejecutada aquí.

## 2. El orden de dibujo suplanta la identidad en motion

[Dos cuadrados](Picture.ts) llevan claves distintas, `red` y `blue`. En el fotograma 5 se puede
cambiar el orden de dibujo, la posición o ambos. No se tapan entre sí.

| Cambio | Desplazamiento real por cuadrado | Informado | Saltos informados |
| --- | ---: | ---: | ---: |
| Ninguno | 0 px | 0 px | 0 |
| Orden | 0 px | 100 px | 2 |
| Posición | 100 px | 100 px | 2 |
| Ambos | 100 px | 0 px | 0 |

Los diez fotogramas RGB decodificados coinciden byte por byte en cada pareja con la misma
imagen. El centro del cuadrado izquierdo cambia de rojo a azul solo al cambiar la posición.

[La inspección](../../packages/core/src/layout/inspect.ts#L488) garantiza identidad dentro de un fotograma.
[El seguimiento](../../packages/cli/src/reading/motion.ts#L272) reutiliza ese identificador entre fotogramas
cuando ve el mismo conjunto de posiciones del árbol. [El compilador](../../packages/core/src/effect-ui/compiler/scene.ts#L91)
puede registrar solo el nombre de la vista para una raíz simple. Entonces la posición del nodo
[decide su identidad](../../packages/core/src/layout/inspect.ts#L280).
La [prueba de desplazamiento del árbol](../../packages/cli/test/motion.test.ts#L90) cambia el conjunto
de posiciones. Al permutar dos hermanos, el conjunto se conserva y las identidades se intercambian.

Conservaría la identidad de la instancia con clave desde el adaptador de Effect UI hasta el
seguimiento, distinguiendo cada reproducción de una película anidada. [El adaptador](../../packages/core/src/effect-ui/host.ts#L65)
ya consulta la instancia para explicar errores. Habría que verificar el costo de hacerlo por vista
y la paridad entre montaje y prerender. El emparejamiento por cercanía puede seguir siendo una
estimación cuando falten claves. Elegir siempre el vecino más cercano ocultaría el intercambio real.
Esto precede a las verificaciones de movimiento de [#436](https://github.com/fedeya/corte/issues/436).

## 3. El estéreo tiene señal y el transcriptor recibe silencio

[La sonda](Recognition.ts) captura la entrada de un transcriptor de prueba. Con dos canales iguales,
el pico que recibe es 0,1. Al invertir el derecho, recibe **48.000 ceros**. Ambos programas miden
−19,99 LUFS. El transcriptor devuelve texto vacío por diseño. Esta prueba mide su entrada y
no evalúa el reconocimiento de palabras.

[Movie.listen](../../packages/core/src/render/movie.ts#L987) comprueba el silencio en estéreo y
[después promedia los canales](../../packages/core/src/render/movie.ts#L1012). Al leer un archivo
[ya se buscan tramos en mono](../../packages/cli/src/reading/rendered.ts#L310). Comprobar la entrada
exacta antes de solicitar palabras, distinguir cancelación en mono de silencio en la mezcla y
evitar atribuir un fallo de reducción a la dicción. Elegir automáticamente un canal cambiaría
lo que se está evaluando.

## Qué conservar

- [La caché de render](../../packages/core/src/render/trace.ts#L18) registra llamadas reales y permite
  declarar que una dependencia no se puede verificar. [Al reutilizar](../../packages/core/src/render/cache/frames.ts#L106)
  contrasta la evidencia. Es un precedente local para observar la mezcla durante su ejecución.
- [check](../../packages/core/src/render/check.ts#L626) ya distingue reproducciones y habla de sonido
  programado y referencias de dibujo. No necesita rasterizar para contestar esa pregunta.
- [rhythm](../../packages/cli/src/reading/played.ts#L97) mide cambios de luminancia. El riesgo de
  [generalizarlo a cualquier cambio visible](../../packages/cli/src/reading/rhythm.ts#L590) sigue en el código.
  El [caso de color](https://github.com/fedeya/corte/pull/546) pertenece a la auditoría anterior.
  Estas tres rutas se revisaron por lectura de código.

Los [principios 1, 3, 4 y 8](../../DESIGN.md) favorecen diagnósticos comprobables, tiempos exactos,
una implementación por concepto y reutilizar lo que ya está resuelto. Hay una regla común
para las pruebas. Cada subsistema conoce su propia identidad y su escala de tiempo.
No se propone un registro global, una API nueva ni decidir automáticamente qué debería decir una película.

## Qué tomar de otras herramientas

- [fframes](https://github.com/dmtrKovalenko/fframes/blob/main/AGENTS.md) distingue consultar
  qué archivos suenan en un instante (`audio at`) de medir el programa (`audio analyze`).
  En corte también hace falta saber qué entradas determinaron la ganancia de cada efecto.
- [HyperFrames](https://hyperframes.heygen.com/lessons/sound) propone ajustar cada pista y escuchar
  el resultado. [Remotion](https://www.remotion.dev/docs/visualize-audio) permite visualizar el
  espectro del audio suministrado. Ninguna de esas dos operaciones determina por sí sola cuánto
  aporta una reproducción después de procesarla junto con otras.
- [GStreamer](https://gstreamer.freedesktop.org/documentation/gstreamer/gstbuffer.html) transporta
  tiempos y posiciones de muestras junto con los datos. [OpenTimelineIO](https://opentimelineio.readthedocs.io/en/latest/tutorials/time-ranges.html)
  distingue el material disponible, el recorte de origen y el tramo visible. Son precedentes para
  separar los intervalos en el mezclador actual sin incorporar otra dependencia.

## Repetir

Desde la raíz, con Bun, Rust, FFmpeg, Bash y jq. Probado en macOS arm64 con Bun 1.4.3,
FFmpeg 9.0.2 y jq 1.7.1. Se usa la fuente local del ejemplo y una caché independiente.

```sh
bun install --frozen-lockfile
bun run build:native
bash benchmarks/attribution/replay.sh
```

[El script](replay.sh) imprime la carpeta temporal en `out/`, guarda informes y renders y falla
si cambian los controles de audio o video. Agregar `--verify` para exigir también las propiedades
de diagnóstico. En la revisión auditada devuelve 1 y señala diez informes para revisar,
cinco mezclas completas, dos selecciones, dos seguimientos y la entrada del transcriptor.
Es una prueba de aceptación para las correcciones, fuera de la suite habitual.
