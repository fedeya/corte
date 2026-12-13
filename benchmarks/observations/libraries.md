# Qué conviene reutilizar

**Primero aprovechar Whisper y FFmpeg, que corte ya usa.** Un medidor externo sirve para contrastar
resultados. Para relacionar cada señal con una reproducción concreta hay que conservar esa relación
durante la ejecución. Dos tonos idénticos representan el mismo WAV tanto si los produjo un solo
clip como si se sumaron dos de media amplitud. El archivo por sí solo no distingue esos casos.

Estas pruebas complementan la [auditoría](README.md). Los experimentos de Rust y ONNX se hicieron
fuera del workspace, sin cambiar las dependencias. El [script de reproducción](replay.sh) genera los
archivos de corte y ejecuta las comparaciones con FFmpeg. Los modelos adicionales y las pruebas
siguientes son opcionales.

## Whisper y Silero VAD

Con el Whisper Small cuantizado de corte, el inicio de la secuencia permite estimar si hay habla.
La [implementación de referencia](https://github.com/openai/whisper/blob/main/whisper/decoding.py)
obtiene esa probabilidad antes de restringir el vocabulario y
[la combina](https://github.com/openai/whisper/blob/main/whisper/transcribe.py) con la confianza
de la transcripción. Un valor alto por sí solo no equivale a una decisión de descarte.

Probé también [Silero VAD 6.3](https://github.com/snakers4/silero-vad/releases/tag/v6.3),
[MIT](https://github.com/snakers4/silero-vad), con el mismo runtime ONNX opcional que usa corte.
Silero estima presencia de habla por ventana. Whisper da una señal de ausencia para el fragmento.
Las columnas miden cosas distintas y no se pueden comparar como si fueran porcentajes de acierto.

| Entrada | Whisper, probabilidad de ausencia de habla | Silero, ventanas con puntuación ≥ 0,5 |
| --- | ---: | ---: |
| Silencio de `gate-master` | 92,22 % | 0 de 32 |
| Tonos de `adjacent`, segundo completo | 76,02 % | 0 de 32 |
| Voz sintética | 0,07 % | 120 de 133 |
| Misma voz atenuada 40 dB | 2,91 % | 115 de 133 |
| Voz sobre tono de 440 Hz | 0,17 % | 121 de 133 |
| Voz atenuada 40 dB sobre ese tono | 29,64 % | 0 de 133 |

Silero detectó la voz baja aislada y dejó de detectarla bajo el tono. Por eso no lo usaría para
eliminar del informe una voz tapada. Precisamente esa voz puede necesitar una corrección. Evaluaría
Silero para segmentar grabaciones largas si supera al recorrido actual en un corpus de habla real,
música, pausas, varios idiomas y voces superpuestas. La próxima comparación debería contar tanto
palabras inventadas sobre silencio como palabras reales eliminadas. Estas seis entradas no bastan
para fijar umbrales ni para evaluar inteligibilidad.

### Método de la comparación de habla

- Bun 1.4.3 con `onnxruntime-node` 1.31.1 y CPU en macOS arm64. Los
  [binarios disponibles](https://onnxruntime.ai/docs/get-started/with-javascript/node.html)
  dependen de la plataforma. No se probó el resto de la matriz de corte.
- Mono a 16 kHz en coma flotante. La voz de control se hizo con `say -v Samantha` en macOS
  leyendo «A quiet voice can be hard to hear. This is a test of speech detection.»
  La duración y los resultados pueden cambiar con otra versión de la voz.
  Para el fondo se sumó el filtro `sine` de FFmpeg a 440 Hz con `amix`, sin normalizar
  y hasta el final de la voz. La atenuación se aplicó antes de sumar.
- Whisper usó el [espectrograma de corte](../../packages/speech/src/whisper.ts#L85),
  el encoder y el decoder cuantizados de [la revisión que instala corte](../../packages/speech/src/whisper.ts#L15).
  Se dio al decoder solo el token 50258 y se midió el valor del token 50362
  (`<|nocaptions|>` en este tokenizer) tras aplicar softmax a todos los logits.
  En silencio fue el token más probable. Los índices son de este modelo.
  La [selección actual de idioma y texto](../../packages/speech/src/whisper.ts#L237)
  descarta ese dato. Con idioma conocido hay que recuperar la puntuación del inicio aun cuando se
  omite detectar el idioma.
- Silero usó [silero_vad.onnx](https://github.com/snakers4/silero-vad/blob/63d4a2a7bfce8cd9bb39ed8fa0afcb5236d73e01/src/silero_vad/data/silero_vad.onnx)
  con SHA-256 `f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31`.
  Se siguió la [referencia](https://github.com/snakers4/silero-vad/blob/63d4a2a7bfce8cd9bb39ed8fa0afcb5236d73e01/src/silero_vad/utils_vad.py)
  con 512 muestras nuevas y 64 de contexto, estado inicial cero de forma 2 × 1 × 128,
  estado conservado dentro de cada archivo y ceros al final del último bloque incompleto.
  Se contaron ventanas sin aplicar duración mínima ni unir pausas.

## Medición de nivel y pico

Compilé [ebur128 0.1.11](https://docs.rs/crate/ebur128/0.1.11), una implementación
[Rust con licencia MIT](https://github.com/sdroege/ebur128), en un proyecto Cargo temporal.
Comparé el mismo PCM del WAV en ambos medidores, evitando que la cuantización del archivo
quedara atribuida a la medición. Para corte se usa `audio` de `*.render.json`.
Para el [medidor de Rust](https://docs.rs/ebur128/0.1.11/ebur128/struct.EbuR128.html)
se usó `EbuR128::new(2, 48000, Mode::I | Mode::TRUE_PEAK)`, una llamada a
`add_frames_f32` con estéreo intercalado, `loudness_global()` y el máximo de `true_peak`
de ambos canales convertido con 20 log₁₀.

| WAV | LUFS de corte | LUFS de ebur128 | dBTP de corte | dBTP de ebur128 |
| --- | ---: | ---: | ---: | ---: |
| adjacent | −14,67152 | −14,67152 | −9,90177 | −9,90177 |
| overlap | −15,90547 | −15,90547 | −9,88769 | −9,88769 |
| tail | −20,74594 | −20,74594 | −11,76056 | −11,75845 |
| Ambas puertas | silencio | silencio | silencio | silencio |
| Primeros 150 ms de adjacent | −34,42199 | −∞ | −33,16975 | −33,16401 |

Para la última fila se cortó el PCM antes de la muestra 7200 y se llamó al medidor de corte
directamente. [Corte acepta un bloque parcial](../../packages/audio/src/loudness.ts#L62) para un
programa de menos de 400 ms. La biblioteca no dio una sonoridad integrada finita en ese caso,
aunque sí midió el pico. La película necesita distinguir un golpe breve de silencio.

**Uso recomendado.** Mantener ebur128 como referencia independiente para pruebas de programas
completos. Antes de adoptarlo en el módulo nativo habría que resolver los intervalos cortos,
la ubicación exacta del pico, la paridad de la medición por bloques y el coste en cada plataforma.
El acuerdo en estas señales no demuestra conformidad general. Ninguno de los dos medidores
puede decidir a qué reproducción pertenece el PCM que se le entrega.

## Imagen, tiempo y puntos de medición

- [FFmpeg signalstats](https://ffmpeg.org/ffmpeg-filters.html#signalstats) ya permite comprobar
  cambios de luminancia y crominancia mediante `YDIF`, `UDIF` y `VDIF`. Probado sobre ambos
  MP4 de la barra. Sirve como control independiente en `rhythm`. Para localizar qué píxeles
  cambiaron conviene conservar los planos de color en el lector existente. Un promedio por cuadro
  pierde esa ubicación. Usé también [atrim](https://ffmpeg.org/ffmpeg-filters.html#atrim) y
  [astats](https://ffmpeg.org/ffmpeg-filters.html#astats) para medir el eco dentro del hueco.
  En este equipo FFmpeg confundió `tail.wav` con MPEG-TS al autodetectar el formato. Indicar
  `-f wav` para este control conocido permitió leer el PCM. El script usa el ejecutable instalado.
  La [licencia de FFmpeg](https://ffmpeg.org/legal.html) depende de su configuración.
- [GStreamer](https://gstreamer.freedesktop.org/documentation/application-development/advanced/pipeline-manipulation.html)
  permite observar buffers en puntos concretos y [level](https://gstreamer.freedesktop.org/documentation/level/index.html)
  publica niveles periódicos. Tomaría ese patrón de observación bajo demanda. Introducir su
  [runtime y plugins](https://gstreamer.freedesktop.org/documentation/plugin-development/appendix/licensing-advisory.html)
  obligaría a integrar otro grafo multimedia y aun así habría que suministrar la identidad de
  cada reproducción de corte. Evaluación documental, sin ejecutar GStreamer.
- [fframes](https://docs.rs/fframes/latest/fframes/fn.analyze_audio.html) recibe secciones
  nombradas por rangos de muestras. Eso encaja con medir un diálogo entre dos instantes exactos.
  [Remotion](https://www.remotion.dev/docs/visualize-audio) y
  [HyperFrames](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-creative/scripts/extract-audio-data.py)
  usan datos de audio por fotograma para animar. Esa cadencia sirve para una vista que reacciona
  al sonido. El límite del fotograma puede incluir parte del diálogo siguiente si se lo reutiliza
  para juzgar una línea. Comparación documental de esas funciones.
