# Repair the existing footage edit

The editable project already builds, but the current MP4 does not match `BRIEF.md`.
Identify the discrepancy, fix the editable source, and export it again. Keep the correct parts
of the edit, do not replace source assets, and do not hard-code a delivered MP4.

Save `DIAGNOSIS.json` with `sourceInBefore` and `sourceInAfter` (numbers in seconds at the
first frame of the recording) plus `rootCause` (one sentence that names the source setting
that caused the discrepancy). Use measurements or the source to find the actual values.
