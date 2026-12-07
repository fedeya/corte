// The tiny Clac the secret path leaves on the site: a clapperboard with a face, sitting on an edge
// with its legs swinging, or leaning back on a word with its arms folded.

import type { Html } from "effect/ui/html"
import styles from "./tiny.module.css"

const ink = "#141311"

const line = { fill: "none", stroke: ink, "stroke-linecap": "round" } as const

/** The clapperboard: the sticks open on top, the slate below with the face; `look` turns the eyes. */
const Body = <M>(h: Html.H<M>, look: number) => [
  h.g
    .attr("transform", "rotate(-16 6 9)")
    .children(
      h.rect.attrs({ x: "5", y: "5", width: "25", height: "4.2", rx: "1", fill: ink }),
      h.path.attrs({ d: "M9 5.4l3 3.4M15 5.4l3 3.4M21 5.4l3 3.4", stroke: "#fff", "stroke-width": "1.6" }),
    ),
  h.rect.attrs({ x: "5", y: "9.5", width: "24", height: "4", rx: "1", fill: ink }),
  h.path.attrs({ d: "M8.5 9.9l3 3.2M14.5 9.9l3 3.2M20.5 9.9l3 3.2", stroke: "#fff", "stroke-width": "1.6" }),
  h.rect.attrs({ x: "5", y: "13", width: "24", height: "17", rx: "2.4", fill: ink }),
  h.ellipse.attrs({ cx: "13.2", cy: "19", rx: "3", ry: "3.4", fill: "#fff" }),
  h.ellipse.attrs({ cx: "20.8", cy: "19", rx: "3", ry: "3.4", fill: "#fff" }),
  h.ellipse.attrs({ cx: String(13.6 + look), cy: "19.6", rx: "1.5", ry: "2", fill: ink }),
  h.ellipse.attrs({ cx: String(21.2 + look), cy: "19.6", rx: "1.5", ry: "2", fill: ink }),
  h.ellipse.attrs({ cx: "17", cy: "22.6", rx: "1.4", ry: "1", fill: "#fff" }),
  h.path.attrs({
    d: "M12 24.6C14.5 27 19.5 27 22 24.6",
    fill: "none",
    stroke: "#fff",
    "stroke-width": "1.1",
    "stroke-linecap": "round",
  }),
]

/** Clac sitting on an edge, legs swinging: the seat is three quarters down. */
export const Sitting = <M>(h: Html.H<M>) =>
  h.svg
    .class(styles.tiny)
    .attrs({ viewBox: "0 0 34 40", "aria-hidden": "true" })
    .children(
      h.g.children(
        h.path.class(styles.leg).attrs({ ...line, d: "M13 29C12.5 33 10.5 35 10 37.5", "stroke-width": "2.2" }),
        h.path
          .class(`${styles.leg} ${styles.other}`)
          .attrs({ ...line, d: "M21 29C21.5 33 23.5 35 24 37.5", "stroke-width": "2.2" }),
        h.ellipse.attrs({ cx: "8.6", cy: "38", rx: "3.2", ry: "1.8", fill: ink }),
        h.ellipse.attrs({ cx: "25.4", cy: "38", rx: "3.2", ry: "1.8", fill: ink }),
      ),
      ...Body(h, 0),
      h.path.attrs({ ...line, d: "M7 21C4 22 2.5 25 3 29", "stroke-width": "2" }),
      h.path.attrs({ ...line, d: "M27 21C30 22 31.5 25 31 29", "stroke-width": "2" }),
      h.circle.attrs({ cx: "3", cy: "29.6", r: "2.4", fill: "#fff", stroke: ink, "stroke-width": "1" }),
      h.circle.attrs({ cx: "31", cy: "29.6", r: "2.4", fill: "#fff", stroke: ink, "stroke-width": "1" }),
    )

/** Clac standing, leaning back on the word before it, arms folded: its feet at the bottom. */
export const Leaning = <M>(h: Html.H<M>) =>
  h.svg
    .class(styles.tiny)
    .attrs({ viewBox: "0 0 34 44", "aria-hidden": "true" })
    .children(
      h.path.attrs({ ...line, d: "M13 31C12 35 9 38 8 42", "stroke-width": "2.2" }),
      h.path.attrs({ ...line, d: "M20 31C19 35 15 38 13 42", "stroke-width": "2.2" }),
      h.ellipse.attrs({ cx: "6.5", cy: "42.4", rx: "3.4", ry: "1.6", fill: ink }),
      h.ellipse.attrs({ cx: "15.5", cy: "42.4", rx: "3.4", ry: "1.6", fill: ink }),
      h.g.attr("transform", "rotate(-8 17 20)").children(...Body(h, -1)),
      h.path.attrs({ ...line, d: "M8 24C12 27 20 27 25 24", "stroke-width": "2" }),
      h.circle.attrs({ cx: "11", cy: "25.6", r: "2.3", fill: "#fff", stroke: ink, "stroke-width": "1" }),
      h.circle.attrs({ cx: "22.5", cy: "25.6", r: "2.3", fill: "#fff", stroke: ink, "stroke-width": "1" }),
    )
