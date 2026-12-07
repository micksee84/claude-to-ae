# Push round-trip test

1. Sync `examples/poster/scene.json` (writes `Sample Poster.baseline.json` next to the scene).
2. Edit layers in After Effects (the test used: Button moved +16,-8; Dot fill changed; Card Body text edited; Info Card widened to 560; Tag opacity 60).
3. Snapshot: `syncDesign` with `{"mode":"snapshot","compName":"Sample Poster","outPath":".../Sample Poster.current.json","libPath":".../designSync.jsx"}`.
4. `python3 tools/push.py apply baseline.json current.json examples/poster/poster.html --out poster.pushed.html`
5. Re-extract `poster.pushed.html`: every edited value matches the After Effects edit.

Result (2026-12-07): passed for move, resize, fill, text and opacity. `examples/poster/poster.pushed.html` is the output.

Known gap: layers are not parented, so moving or resizing a container in After Effects does not move its children there, while in the patched design they follow the container. Hierarchy is on the roadmap.
