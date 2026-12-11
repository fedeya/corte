---
name: investigate-issue
description: Find or prioritize corte GitHub issues by topic, trace how a reported problem works today, research comparable tools or libraries, and recommend a design and first step. Use for issue discovery, triage, or design before implementation, including requests that also ask to start work.
---

# Investigate an issue

Give the user enough context to decide what is worth building and how to build it. Work in their language. For a lookup alone, give the best match and why it fits. For triage or design, deliver a recommendation before any implementation. When the request also authorizes implementation, share the findings and intended approach before editing, then carry on without a routine approval pause.

## Find the work

- Search GitHub by topic, relevant labels, and code or user-facing terms. For a named issue, start there and verify it matches. Read the issue and relevant discussion. Check linked and related open PRs and recent changes on the default branch for work that already covers the same outcome.
- When asked to choose, prioritize what filmmakers can do or revise more easily and defects in the foundation that get harder to change after the alpha, then weigh feasibility, dependencies, and the size of a useful first change. Recommend one issue and explain why. If asked to compare several, give a short ranked list with the benefit, effort, and first move for each. Call out work in progress that affects the choice.

## Explain the behavior

- Start with a concrete film, render, or command that runs into the problem. Show what happens today and what authors do to work around it; a workaround is evidence of a defect, not an answer. Follow the relevant path in the current code and cite the files that explain the behavior. Then ask whether the problem is a symptom: what in the design allows it, and what else the same cause produces. If the existing design may reflect a retired backend or constraint, check its history and identify what could now be reused or removed.
- Use a small reproduction or focused probe when it can settle a consequential doubt. Mark what the code or probe confirms and what still needs verification.

## Research and recommend

- Before settling on a design, read primary sources for the relevant field and follow the repo's external comparison guidance in [AGENTS.md](../../../AGENTS.md). For each useful precedent, explain how it handles this specific case and what transfers to corte. If it offers no equivalent, say so only when verified and relevant.
- Check what corte and its existing dependencies already provide. When a new library is a serious option, verify the relevant API, license, maintenance, and fit with corte's runtime or target platforms. Compare meaningful paths, such as reusing an existing primitive, adopting a dependency, or implementing a small piece in corte. Explain where the behavior should live when that choice matters.
- Check the proposal against [DESIGN.md](../../../DESIGN.md): say which of its principles decide between the options, and when the choice turns on something in its "Not decided yet" list, say that it does instead of assuming an answer.
- Lead the proposal with the recommended behavior and why it fits. For an API, show a few lines a film would write for each serious option and show what happens after a realistic revision, such as a title wrapping or an object moving. Explain which tradeoff decides between the options and which uncertainty could change the recommendation.
- Recommend the fix at the cause, even when it's larger than the issue or no film in the repository runs into the problem yet: corte is a library in alpha (see "Fix the library, not the case in front of you" in [AGENTS.md](../../../AGENTS.md)). A smaller change that leaves the cause in place is a compromise; offer it only beside the root fix. Name the first step of the fix and how to verify it on a real use case. Link the issue, relevant source, and external references near the claims they support. Match the depth to the request so a topic shortlist stays brief.
