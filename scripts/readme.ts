// A README on npm is read away from the repository, so its links and images can't count on the
// repository's folders: the published one has every target absolute.

/** Whether a link's target stands on its own: a URL, a mail address or an anchor on the page. */
const standsAlone = (target: string) => /^([a-z][a-z\d+.-]*:|\/\/|#)/i.test(target)

// One pass from left to right, where the first to start wins: a code block or code inline is kept
// as it is, so a link written inside code isn't one, while a link whose text is code
// ([`examples/pelota`](…)) starts at its `[`, before the code in it.
const token = /^```[\s\S]*?^```|(!?)\[((?:`[^`\n]*`|[^\]`])*)\]\(([^)\s]+)\)|`[^`\n]*`|\b(src|href)="([^"]+)"/gm

/**
 * The README with each link's and image's target as `to` gives it, in Markdown (`[text](target)`,
 * `![alt](target)`) and in HTML (`href="target"`, `src="target"`), outside code.
 */
export const mapTargets = (markdown: string, to: (target: string, image: boolean) => string): string =>
  markdown.replaceAll(
    token,
    (
      whole: string,
      bang: string | undefined,
      label: string | undefined,
      target: string | undefined,
      attribute: string | undefined,
      value: string | undefined,
    ) =>
      target !== undefined
        ? `${bang}[${label}](${to(target, bang === "!")})`
        : attribute !== undefined && value !== undefined
          ? `${attribute}="${to(value, attribute === "src")}"`
          : whole,
  )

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
