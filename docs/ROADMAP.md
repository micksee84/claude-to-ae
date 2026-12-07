# Roadmap

## Done
- [x] Push v1: baseline snapshot after sync, `tools/push.py` diff + HTML patch (move, resize, rotate, opacity, fill, text, font size). Animated properties are never pushed.

## Next
- [ ] Single command: design link -> extract -> sync -> short report
- [ ] Extract inside the live page via browser tools (no Playwright, no file copy)
- [x] Changed-only sync (per-node hash in the layer comment)
- [x] Keyframe-survival test (tests/keyframe-survival)
- [ ] Automated visual diff against reference.png
- [ ] Faster bridge polling

## Then
- [ ] Hierarchy: groups become parented layers / nulls (also fixes container moves in push)
- [ ] Multi-stop gradients, multiple shadows, dashed borders, text decoration
- [ ] CSS `@keyframes` / transitions -> AE keyframes
- [ ] Multiple artboards / aspect ratios from one design
- [ ] Skill that teaches Claude Design to write AE-friendly HTML
- [ ] Bundle designSync into the MCP build, installer for the panel
- [ ] Regression suite of sample designs
