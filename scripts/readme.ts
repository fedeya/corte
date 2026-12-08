// A README on npm is read away from the repository, so its links and images can't count on the
// repository's folders: the published one has every target absolute.

/** Whether a link's target stands on its own: a URL, a mail address or an anchor on the page. */
const standsAlone = (target: string) => /^([a-z][a-z\d+.-]*:|\/\/|#)/i.test(target)

// A code block, or code inline: what's in them isn't a link.
const code = /^```[\s\S]*?^```|`[^`\n]*`/gm
const markdownLink = /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g
const htmlLink = /\b(src|href)="([^"]+)"/g

/**
 * The README with each link's and image's target as `to` gives it, in Markdown (`[text](target)`,
 * `![alt](target)`) and in HTML (`href="target"`, `src="target"`), outside code.
 */
export const mapTargets = (markdown: string, to: (target: string, image: boolean) => string): string => {
  const prose = (text: string) =>
    text
      .replaceAll(
        markdownLink,
        (_, bang: string, label: string, target: string) => `${bang}[${label}](${to(target, bang === "!")})`,
      )
      .replaceAll(
        htmlLink,
        (_, attribute: string, target: string) => `${attribute}="${to(target, attribute === "src")}"`,
      )
  let result = ""
  let from = 0
  for (const match of markdown.matchAll(code)) {
    result += prose(markdown.slice(from, match.index)) + match[0]
    from = match.index + match[0].length
  }
  return result + prose(markdown.slice(from))
}

/** The targets in a README that only make sense next to the repository's files. */
export const relativeTargets = (markdown: string): ReadonlyArray<string> => {
  const found: Array<string> = []
  mapTargets(markdown, (target) => {
    if (!standsAlone(target)) found.push(target)
    return target
  })
  return found
}

/**
 * The repository's README as npm shows it: each relative link opens the file on GitHub at `ref`,
 * each relative image loads from it, and the sections named in `repoOnly` (by their `## ` heading)
 * are left out.
 */
export const forNpm = (
  markdown: string,
  {
    repository,
    ref,
    repoOnly,
  }: { readonly repository: string; readonly ref: string; readonly repoOnly: ReadonlyArray<string> },
): { readonly readme: string } | { readonly missing: ReadonlyArray<string> } => {
  const sections = markdown.split(/^(?=## )/m)
  const heading = (section: string) => /^## (.+)$/m.exec(section)?.[1]
  const missing = repoOnly.filter((name) => !sections.some((section) => heading(section) === name))
  if (missing.length > 0) return { missing }
  const kept = sections.filter((section) => !repoOnly.includes(heading(section) ?? "")).join("")
  const raw = repository.replace(/^https:\/\/github\.com\//, "https://raw.githubusercontent.com/")
  return {
    readme: mapTargets(kept, (target, image) =>
      standsAlone(target)
        ? target
        : image
          ? `${raw}/${ref}/${target.replace(/^\.\//, "")}`
          : `${repository}/blob/${ref}/${target.replace(/^\.\//, "")}`,
    ),
  }
}
