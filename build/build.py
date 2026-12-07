#!/usr/bin/env python3
"""Merge designSync.jsx + pushPatch.jsx + Metafora.jsx into one file: dist/Metafora.jsx."""
import os, sys
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
parts = ["ae/designSync.jsx", "ae/pushPatch.jsx", "ae/Metafora.jsx"]
out = []
for p in parts:
    out.append("// ===== " + p + " =====\n" + open(os.path.join(root, p), encoding="utf-8").read().rstrip() + "\n")
src = "\n".join(out)
# the panel check must be evaluated at top level of the merged file, and it is (Metafora.jsx part).
os.makedirs(os.path.join(root, "dist"), exist_ok=True)
open(os.path.join(root, "dist/Metafora.jsx"), "w", encoding="utf-8").write(src)
print("dist/Metafora.jsx", len(src.splitlines()), "lines")
