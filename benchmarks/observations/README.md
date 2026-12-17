# Qué puede afirmar corte sobre una película

En una película de 1,4 segundos, `check` dice que se oye una película anidada, `listen`
le asigna −20 LUFS y el transcriptor escribe «you». **Cada muestra del WAV vale cero.**
El caso se llama `gated-nest`. La puerta de ruido del master elimina el tono que entró a la mezcla.

El problema común es usar una medida de una etapa como prueba de lo que pasó en otra.
A veces también se pierde **qué reproducción** se midió o **durante qué intervalo**.
Conservar esos tres datos evita que el siguiente consumidor tenga que adivinarlos.

Auditoría de [15f5eb69](https://github.com/fedeya/corte/tree/15f5eb699f06f048e2263301210bae62d9b525ca).
Continúa la [auditoría de diagnósticos](https://github.com/fedeya/corte/pull/512) con casos nuevos,
después de los cambios en los [picos](https://github.com/fedeya/corte/pull/540) y los
[huecos entre diálogos](https://github.com/fedeya/corte/pull/527). Las pruebas usan tonos para
controlar los niveles. No miden comprensión humana.

## Repetir la auditoría

Desde la raíz, con Bun, Rust y FFmpeg. Si ya está instalado el modelo de `corte install hearing`,
también se prueba la transcripción. Las otras mediciones funcionan sin él.

```sh
bun install --frozen-lockfile
bun run build:native
bash benchmarks/observations/replay.sh
```

[El script](replay.sh) imprime la carpeta temporal de resultados en `out/`. Guarda las respuestas
JSON completas, los renders y las medidas de FFmpeg. Compara el audio y la imagen decodificados
de los dos MP4 equivalentes y los bytes de los WAV correspondientes. Una comparación fallida
requiere revisar el control antes de interpretar el diagnóstico. El script no exige que los defectos
sigan presentes. [Probe.ts](Probe.ts) corre a 10 fps y [Twenty.ts](Twenty.ts) repite la misma
película a 20. Se probó en macOS arm64, Bun 1.4.3 y FFmpeg 9.0.2.

## Evidencia y decisiones

### 1. Dos diálogos consecutivos se contaminan al cambiar los FPS

En `adjacent`, el primer tono de diálogo termina a los 150 ms y ahí mismo empieza el segundo.
Un tono de fondo suena durante todo el segundo. El WAV es idéntico en ambas corridas.

| Resultado de la primera grabación | 10 fps | 20 fps |
| --- | ---: | ---: |
| Intervalo que mide corte | 0–200 ms | 0–150 ms |
| Nivel de diálogo | −15,97 LUFS | −53,97 LUFS |
| Margen sobre el fondo | +18,50 dB | −19,50 dB |
| Aviso de voz tapada | No | Sí |

[Las grabaciones](../../packages/core/src/audio/placements.ts#L926) conservan sus límites temporales.
[Movie.listen](../../packages/core/src/render/movie.ts#L885) vuelve de los fotogramas a las muestras.
A 10 fps entran 50 ms del tono fuerte. Para decidir si dos líneas se pisan,
[el mismo método](../../packages/core/src/render/movie.ts#L937) ya usa tiempos precisos.

**Decisión.** Mantener el intervalo de muestras de la mezcla, con fin exclusivo. Intersectarlo con
la selección en tiempo global, descontar su origen y usar los fotogramas para mostrar el resultado.
A 48 kHz, la primera medida debe terminar antes de la muestra 7200 en ambas corridas. Verificar
también cortes parciales, 24000/1001, remuestreo y películas anidadas con cambios de velocidad.

### 2. El nivel conjunto del diálogo no determina cuál de dos voces se escucha

En `overlap` los tonos empiezan juntos y sus amplitudes difieren por un factor de 150.
A 20 fps, las dos entradas muestran el mismo margen de +24,52 dB. Es coherente con el
[contrato actual](../../packages/core/src/render/movie.ts#L684), que suma todas las voces.
El error es [usar ese margen para aconsejar sobre una línea](../../packages/core/src/render/movie.ts#L955).
Con dos voces iguales en oposición de fase también podría desaparecer la suma.

El [primer listen](https://github.com/fedeya/corte/pull/2) recibía de FFmpeg diálogo y fondo.
[El mezclador propio](https://github.com/fedeya/corte/pull/163) conservó las dos salidas.
Hoy existe [identidad por reproducción para los picos](../../packages/core/src/audio/soundtrack.ts#L1073),
pero ese cálculo cubre unas muestras alrededor del pico y agrupa los canales de una misma película anidada.
Para medir una línea interior hace falta conservar además el camino de reproducciones que llega a ella.

**Decisión.** Conservar la medida conjunta para preguntas sobre todo el diálogo. Para hablar de una
reproducción, medir su señal y el resto durante sus propios bloques activos, con las ganancias que
usó la mezcla completa. El resto incluye otras voces. Sumar señales con signo antes de medir potencia.
Evitar restar LUFS o volver a mezclar cada voz sola, lo que modificaría la reducción de la música.
Si una operación sobre la suma impide separar el resultado, informar el grupo y el límite de la medición.
Cambiar el significado público de `voice` o `margin` requiere una decisión de API aparte.

### 3. Los filtros del master pueden borrar lo que otras etapas dan por oído

En `gate-dialogue` y `gate-master` una grabación a −40 LUFS pasa por una puerta a −30 dB.
Al mover la puerta del diálogo al master, los WAV siguen siendo idénticos y silenciosos.
Solo en el primer caso se avisa que la grabación no se escucha. En el segundo aparece con
margen infinito. [Las dos salidas separadas](../../packages/core/src/audio/soundtrack.ts#L1215)
reciben ganancia y paneo, pero omiten los filtros del master y el limitador. Aplicar la misma puerta
a cada entrada por separado tampoco funcionaría. Dos entradas débiles sumadas pueden abrirla.

En cambio, [Mix.listen](../../packages/core/src/mix.ts#L767) permite animar con una señal aislada.
Es correcto que en `gate-master` detecte actividad en `dialogue` y ninguna en `master`.
Conviene conservar esa distinción incluso si ambas consultas terminan usando el mismo mezclador.

**Decisión.** La salida del master después del limitador decide si quedó señal. Para atribuirla,
observar también las entradas y el procesamiento compartido. Un cero digital en toda la salida
sí descarta que haya diálogo audible. Un nivel bajo, una cancelación o un filtro compartido por sí solos
no identifican la causa. No recomendar subir una voz si solo se sabe que la suma quedó muda.

### 4. El transcriptor recibe silencio y descarta la opción de no transcribir

En ambos casos de la puerta, el [análisis del guion](../../packages/core/src/render/movie.ts#L895)
envía al transcriptor una ventana por grabación. El [análisis del MP4](../../packages/cli/src/reading/rendered.ts#L311)
busca primero tramos de señal. Con el mismo silencio el primero escribió «you» y el segundo devolvió
cero frases. [El decodificador](../../packages/speech/src/whisper.ts#L237) restringe la primera
predicción a idiomas y la siguiente a un token de texto distinto del espacio. Desaprovecha la
señal de ausencia de habla que [ya produce el modelo](libraries.md).

**Decisión.** Omitir el reconocimiento de ventanas sin señal, manteniendo la correspondencia con
cada línea. Comprobar también la ventana exacta antes de añadir contexto de transcripción.
Si hay señal, separar la incertidumbre del reconocedor del nivel de la voz. Una discrepancia con el
guion no demuestra mala pronunciación, en especial con homófonos o diálogo vecino.

### 5. check confunde referencias con reproducciones y ganancia con audibilidad

En `same` se reproduce dos veces a la vez una película de dos segundos. Una reproducción
muestra el primer segundo negro y suena a 400 Hz. De la segunda, blanca y a 1000 Hz, solo se usa
el audio. En `distinct` esa segunda reproducción usa otra definición idéntica con otro nombre.
Los dos MP4 dieron la misma imagen negra y ambos tonos. Solo `distinct` produjo `footage_unseen`.
[El verificador](../../packages/core/src/render/check.ts#L611) reúne los nombres presentes en la
escena y da por dibujadas todas las reproducciones de cada nombre. El
[timeline](../../packages/cli/src/commands/timeline.ts#L45) ya distingue las dos apariciones.

El caso inverso es `gated-nest`. No se dibuja la película interior. El verificador dice que se
oye desde 0,2 hasta 1,2 s porque [calcula ganancias](../../packages/core/src/render/check.ts#L583).
El WAV contiene 67.200 muestras por canal, todas cero. Se puede verificar la ausencia de un dibujo
sin afirmar que suena algo.

**Decisión.** Conservar en la referencia de dibujo el identificador de la reproducción y su tiempo
local, incluso cuando se reutiliza el contenido. Distinguir entre programada, referenciada en la
escena y visible en el resultado. `check` puede seguir trabajando sin rasterizar. Ocultamiento
total, máscaras y píxeles finales exigen evidencia adicional si se quiere afirmar visibilidad.

### 6. rhythm pierde un movimiento real al convertir a gris

En `colour` una barra verde de 40 píxeles viaja sobre rojo de x = 0 a x = 116 en 30 cuadros.
La identidad del render figura como `matched`. El aviso dice que no hubo cambios visibles
durante 3 s. En `contrast` la misma barra es blanca y el aviso desaparece. El verde se eligió
para que la conversión a gris de esta ruta lo acerque al rojo. El resultado puede depender de
la conversión de color del equipo.

[El lector](../../packages/cli/src/reading/played.ts#L126) reduce la imagen, pide gris y cuenta
los píxeles que cambian más de diez niveles. [El aviso](../../packages/cli/src/reading/rhythm.ts#L584)
generaliza ese recuento a todo cambio visible. En los 29 pares de cuadros, FFmpeg midió
diferencias medias de crominancia V entre 8,175 y 8,25 sobre los planos codificados. Los píxeles
RGB decodificados confirman el desplazamiento.

**Decisión.** Conservar color en la comparación y medir cobertura espacial del cambio. Probar
también una imagen fija con ruido de compresión y otra con cambios de color sin desplazamiento.
Un cambio de color descarta que la imagen sea idéntica, pero por sí solo no demuestra movimiento.
Determinar si una pausa de lectura es intencional es otra pregunta.

### Control que funciona. Un hueco de diálogo puede contener sonido

En `tail`, [timeline](../../packages/cli/src/commands/timeline.ts#L88) informa un hueco de 0,2 a 1 s,
con `sources: []`. FFmpeg midió −19,33 dBFS de pico en ese intervalo por el eco de la primera
grabación. Ambos resultados son correctos. El primero describe las entradas programadas.
El segundo mide el audio procesado. Mantener esa separación.

## Orden de trabajo recomendado

1. **Hacer fiable la salida de audio.** Corregir los límites de muestra, detectar silencio real en
   la salida y permitir que el transcriptor se abstenga. Llevar `adjacent`, las dos puertas y
   `gated-nest` a pruebas de regresión. Conservar la medida conjunta mientras se aclara su alcance.
2. **Compartir identidad y tiempo.** Llevar el camino de cada reproducción desde el montaje al
   mezclador y al dibujo. Usar el índice dentro de cada corte y la cadena de colocaciones exteriores.
   Conservar el mismo origen al dividir en fragmentos. Comprobar `same`, `distinct` y `overlap`.
3. **Medir contribuciones en la ruta real.** Recoger por bloques y solo cuando se solicite el audio
   antes y después del procesamiento relevante. Reutilizar la reducción de música y las salidas
   compartidas. Verificar que las contribuciones separables sumen la señal del canal dentro del
   error numérico. Medir memoria y tiempo en películas largas antes de extenderlo a efectos y música.
4. **Corregir la evidencia visual de rhythm** en paralelo. No depende del mezclador.

El criterio de diseño es que cada aviso pueda señalar su fuente, intervalo y etapa.
[DESIGN.md](../../DESIGN.md) ya pide verificabilidad, tiempo exacto, una implementación por idea
y bibliotecas para estándares. No hace falta definir una clase pública común a todos los eventos
ni decidir ahora la API de aserciones de una película. Estas conclusiones acotan
[#38](https://github.com/fedeya/corte/issues/38), [#94](https://github.com/fedeya/corte/issues/94),
[#314](https://github.com/fedeya/corte/issues/314), [#320](https://github.com/fedeya/corte/issues/320)
y [#436](https://github.com/fedeya/corte/issues/436).

[Comparación de bibliotecas y pruebas externas](libraries.md)
