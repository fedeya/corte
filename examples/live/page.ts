// The page friends open: the broadcast as it's drawn, a name, and three buttons that send the
// agent's events. Everyone watches the same match, so the last event is everyone's.

export const page = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>corte en vivo · AGT v BUG</title>
<style>
  :root { color-scheme: dark; --bg: #0b0e13; --panel: #151a22; --ink: #f4f1e8; --dim: #8e98a6; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.4 system-ui, sans-serif; }
  main { max-width: 980px; margin: 0 auto; padding: 16px; display: grid; gap: 14px; }
  h1 { font-size: 18px; margin: 0; font-weight: 650; }
  h1 span { color: var(--dim); font-weight: 400; }
  .screen { position: relative; aspect-ratio: 16 / 9; background: #000; border-radius: 10px; overflow: hidden; }
  .screen img { width: 100%; height: 100%; display: block; }
  .screen .off { position: absolute; inset: 0; display: grid; place-items: center; color: var(--dim); }
  .screen .off[hidden] { display: none; }
  .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
  input { flex: 1 1 160px; min-width: 0; padding: 12px; border-radius: 8px; border: 1px solid #2a3240;
          background: var(--panel); color: var(--ink); font: inherit; }
  .buttons { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  button { padding: 16px 10px; border: 0; border-radius: 10px; font: 650 16px system-ui, sans-serif;
           color: #0b0e13; cursor: pointer; transition: transform .06s; }
  button:active { transform: scale(.97); }
  button:disabled { opacity: .5; }
  .start { background: #6fa0ff; } .pass { background: #ffc542; } .del { background: #ff6b5e; }
  button small { display: block; font-weight: 400; font-size: 12px; opacity: .8; margin-top: 2px; }
  .log { background: var(--panel); border-radius: 10px; padding: 10px 14px; font-size: 14px; }
  .log div { padding: 3px 0; color: var(--dim); } .log div:first-child { color: var(--ink); }
  .meta { color: var(--dim); font-size: 13px; }
  @media (max-width: 520px) { .buttons { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<main>
  <h1>AGT v BUG <span>· un agente juega al fútbol con sus tests, dibujado en vivo con corte</span></h1>
  <div class="screen"><img id="screen" alt="La transmisión en vivo"><div class="off" id="off" hidden>Reconectando…</div></div>
  <div class="row">
    <input id="name" maxlength="16" placeholder="Tu nombre" autocomplete="nickname">
    <span class="meta" id="meta"></span>
  </div>
  <div class="buttons">
    <button class="start" data-type="TestsStarted">▶ Arrancan los tests<small>empieza un ataque</small></button>
    <button class="pass" data-type="TestsPassed">✓ Pasaron<small>tiro al arco</small></button>
    <button class="del" data-type="TestDeleted">✗ Borrar un test<small>llama al VAR</small></button>
  </div>
  <div class="log" id="log"><div>Nadie tocó nada todavía.</div></div>
</main>
<script>
  const key = new URLSearchParams(location.search).get("k") ?? ""
  const screen = document.getElementById("screen")
  const off = document.getElementById("off")
  const name = document.getElementById("name")
  const log = document.getElementById("log")
  const meta = document.getElementById("meta")
  const words = { TestsStarted: "arrancó los tests", TestsPassed: "hizo pasar los tests", TestDeleted: "borró un test" }
  try { name.value = localStorage.getItem("name") ?? "" } catch {}
  name.addEventListener("change", () => { try { localStorage.setItem("name", name.value) } catch {} })

  const connect = () => { screen.src = "/stream.mjpg?k=" + encodeURIComponent(key) + "&t=" + Date.now() }
  // A stream of JPEGs doesn't always say it loaded, so a reconnection that doesn't fail again clears the notice.
  screen.addEventListener("error", () => {
    off.hidden = false
    setTimeout(() => { connect(); setTimeout(() => { off.hidden = true }, 2500) }, 1500)
  })
  screen.addEventListener("load", () => { off.hidden = true })
  connect()

  for (const button of document.querySelectorAll("button")) {
    button.addEventListener("click", async () => {
      button.disabled = true
      try {
        await fetch("/event", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ k: key, type: button.dataset.type, by: name.value.trim() || "Alguien" }),
        })
      } finally { setTimeout(() => { button.disabled = false }, 400) }
    })
  }

  const clock = (s) => String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(Math.floor(s % 60)).padStart(2, "0")
  const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
  const poll = async () => {
    try {
      const state = await (await fetch("/state?k=" + encodeURIComponent(key))).json()
      meta.textContent = state.viewers + " mirando" + " · " + clock(state.time)
      if (state.events.length > 0) {
        log.innerHTML = state.events
          .map((e) => "<div>" + clock(e.at) + " · <b>" + escape(e.by ?? "Alguien") + "</b> " + words[e.type] + "</div>")
          .join("")
      }
    } catch {}
    setTimeout(poll, 1000)
  }
  poll()
</script>
</body>
</html>
`
