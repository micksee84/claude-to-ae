# Keyframe survival test

Verifies that re-syncing a changed design keeps animation.

1. Sync `examples/poster/scene.json` into a comp named "Sample Poster".
2. Run `kf_setup.jsx` through the bridge (as `libPath` of a `syncDesign` command). It keys the Title layer's Position at 0s and 1s.
3. Edit the scene: move the Title (`x` + 200) and change its colour. Sync again.
4. Run `kf_check.jsx`.

Expected: Position still has 2 keys with the original values, the report shows `skippedAnimatedProps: 1`, and the Title colour is updated.

Last result (2026-12-07): passed. 2 keys kept at [80,80] and [300,80]; fill updated; 12 of 13 layers reported unchanged.
