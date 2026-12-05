# The run contract

Every session gets the same task text, with only the tool's name and the project's path filled in.
Sessions start fresh: a revision is made by a new session that finds the first one's project.

## Initial delivery

> You're making a short film with {tool}, in the project at {run}. Work only inside that directory.
> Read its README.md and BRIEF.md first. Use the documentation in docs/, the installed packages in
> node_modules and, if you want, the tool's official website named in README.md; don't read anything
> else outside the directory. Render with ./render, as README.md says, and leave the film at
> out/film.mp4. Check it as you see fit before you finish. When you're done, reply in under 150
> words: what you made, how you checked it, and anything that got in the way.

## Revision

> The project at {run} holds a film made with {tool}: its sources, and out/initial.mp4 rendered from
> them. Work only inside that directory. Read its README.md, BRIEF.md and then REVISION.md, which
> asks for changes to the film. Make them, using the documentation in docs/, the installed packages
> in node_modules and, if you want, the tool's official website named in README.md; don't read
> anything else outside the directory. Render with ./render, as README.md says, and leave the new film
> at out/film.mp4. Check it as you see fit before you finish. When you're done, reply in under 150
> words: what you changed, how you checked it, and anything that got in the way.
