# claude-to-ae

Bring designs from Claude into After Effects as **native layers** (shape layers, text layers, imported images, not a flattened picture), and **update those layers in place** when the design changes. An Overlord-style workflow for Claude.

## How it works

```
Claude design (HTML)  ->  extractor  ->  scene.json + assets/  ->  designSync.jsx  ->  After Effects comp
                          (headless          (paint-ordered           (runs in AE via
                           Chrome)            nodes, stable IDs)       the MCP bridge)
```

1. **Extractor** (`extractor/`) renders the HTML, walks the DOM and writes `scene.json`: every box, text line (with baselines), image and SVG, with geometry, fills, gradients, borders, shadows, clips, rotation and opacity. Each node gets a stable ID (`data-layer` > `id` > DOM path).
2. **Builder** (`ae/designSync.jsx`) turns the scene into native AE layers. Each layer is tagged `cd:<id>` in its comment.
3. **Re-sync** finds layers by tag and updates them. Properties with keyframes or expressions are never overwritten, so animation survives.

## Quick start

Requires After Effects, the [after-effects-mcp](https://github.com/Dakkshin/after-effects-mcp) bridge panel with the `syncDesign` command, Python 3 and Playwright.

```bash
pip install playwright && playwright install chromium
python3 extractor/extract.py examples/poster/poster.html out/poster --name "Sample Poster"
```

Then send the bridge a command (file-based MCP bridge, `~/Documents/ae-mcp-bridge/ae_command.json`):

```json
{"command":"syncDesign","args":{
  "scenePath":"/abs/path/out/poster/scene.json",
  "libPath":"/abs/path/ae/designSync.jsx",
  "compName":"Sample Poster"}}
```

Edit the HTML, re-extract, send the same command: only changed layers are touched (`unchanged` count in the report), and keyframes stay. Add `"force": true` to rebuild everything.

## Push (After Effects to design)

Each sync saves `<comp>.baseline.json`. To push edits back: take a snapshot (`"mode":"snapshot"`), then

```bash
python3 tools/push.py apply baseline.json current.json design.html --out design.html
```

Edits become inline style overrides on the matching `data-layer` element. Animated properties are skipped and reported.

## Status

See [docs/ROADMAP.md](docs/ROADMAP.md). Works today: solid and 2-stop gradient rects, per-corner radii, borders, drop shadow, clips, rotated text, point and box text, images, SVG, update-in-place.

## Writing designs that convert well

See [docs/AUTHORING.md](docs/AUTHORING.md).
