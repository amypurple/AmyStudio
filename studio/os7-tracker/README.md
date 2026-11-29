# Amy OS7 Music Tracker

Use **MUSIC** beside the Amy source editor, or **File > Open OS7 Music Tracker**.
The tracker opens in its own tab. **Send to Studio** updates the project
that launched it, and **From Studio** loads that project's saved tracker file.
Reopen the tracker from Studio after switching projects.

Compose and preview Tiny Sound and OS7 music and sound effects, import
scores or sound tables, and export Amy data, tracker projects, or WAV.
For a reproducible ROM, add the exported Amy data to the project and
configure its sound table before playing a sound or sequence.

**OS7 Library** opens local AmysCVSoundStudio banks (`.txt` or
`.txt.gz`). Preview a cue and choose its category before adding it.
Repeat commands identify looped music; short and long non-looping
categories are suggestions, not verified game usage. Cues with mixed
or conflicting channels, missing streams, or unsupported commands
are skipped. The original OS7 bytes and bank credits are preserved.

The default Tiny Sound preview models Studio's driver, which updates pitch
and volume during held steps and supports note code $3C. Disable the
corrected preview only to approximate playback with an older ROM.

Imported from Claude's `amy-os7-tracker-v3.zip` (November 27, 2026).
