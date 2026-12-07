import { describe, expect, it } from "@effect/vitest"
import { page } from "../skills/corte-director/scripts/screening-page.ts"

// The screening room's page carries its reels and notes as JSON inside a script tag; text a person
// typed must never close that tag, or the room goes blank and the text runs as HTML.
describe("the screening room's page", () => {
  const hostile = "</script><img src=x onerror=alert(1)>"
  const html = page("Film </script>", { notes: [{ text: hostile }], screenings: [{ title: hostile }] })
  const start = html.indexOf('<script type="application/json" id="data">')
  const data = html.slice(start, html.indexOf("</script>", start))

  it("keeps every < inside the data escaped, so the data tag ends only where it should", () => {
    expect(data.slice(data.indexOf(">") + 1)).not.toContain("<")
  })

  it("gives the page's script back exactly what it was given", () => {
    expect(JSON.parse(data.slice(data.indexOf(">") + 1))).toEqual({
      notes: [{ text: hostile }],
      screenings: [{ title: hostile }],
    })
  })

  it("escapes the film's title where it's written as HTML", () => {
    expect(html).toContain("<title>Film &lt;/script&gt;: screening room</title>")
  })
})
