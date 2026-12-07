# Metafora bug test

`bugtest.jsx` runs inside After Effects (File > Scripts > Run Script File) against the Sample Poster comp.
It loads `Metafora.jsx`, then checks: pull idempotence, push diff, chat edit engine (valid, invalid and animated edits),
design.html patching, changed/removed/restored pulls, missing folders, chat action parsing, and API error handling.
Results are written to `tests/bugtest.out.json` next to the bridge folder. Paths at the top of the file point at
`~/Documents/ae-mcp-bridge`; adjust them for your machine.

Known limitation shown by the test: rotating the text layer of a button that also has a box layer cannot be written back to the design.

Bugs this suite found: reopening the panel reset its state; a removed layer never came back; separated or text-layer edits
failed in chat; Push marked unapplied edits as sent; a chained ternary was evaluated wrongly by ExtendScript.
