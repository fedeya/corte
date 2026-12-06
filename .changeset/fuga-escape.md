---
"corte": patch
---

Leaving one of the CLI's questions with Escape or Ctrl-C, as in `corte install speech` or `corte install skill`, stops the command as Ctrl-C does, with exit code 130, instead of drawing an empty error card at the top of the terminal and leaving its replies in the shell.
