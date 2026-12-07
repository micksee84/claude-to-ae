# Writing AE-friendly designs

- Name things: `data-layer="Title"` becomes the AE layer name and the stable ID. Unnamed elements fall back to `id`, then DOM position (which breaks if you reorder).
- Use installed fonts. Missing fonts are substituted and reported.
- Avoid `::before` / `::after` content, CSS filters, 3D transforms and blend modes. They are not converted.
- Prefer flat, absolutely positioned layouts for the parts you will animate.
- Gradients: first and last stop are used. Dashed borders become solid. Only the first box-shadow is applied.
- Mark decoration you don't want in AE with `data-ae-ignore` (planned).
