---
paths:
  - "src/components/**"
  - "src/assets/**"
  - "src/styles/**"
  - "design/**"
  - "src/**/*.tsx"
---

# Images, icons and colours

- **Import every asset.** `import icon from "@/assets/x.webp"`. Never use a literal `/assets/...` path: packaged builds load from `file://`.
- **UI art:**
  - lossless WebP (`cwebp -lossless -z 9 -alpha_q 100`), authored at 2x the CSS size;
  - rounded corners baked into the art;
  - explicit `width`/`height`, `decoding="async"` and `draggable={false}`;
  - decorative images take `alt=""` and `aria-hidden="true"`.
    Assets under 4 KB are inlined as base64.
- **Icons** come from `src/components/icons/`. To add one, map it in `nucleo-map.json`, then run `node scripts/sync-nucleo-icons.js`. Icons with no Nucleo source are hand-drawn in `primitives.tsx`. Never import from `lucide-react`.
- **Colours** come only from the Figma `Colors` tokens:
  - `design/tokens/colors.json` generates `src/styles/theme-tokens.css` via `node scripts/generate-theme-tokens.js`. Never edit that CSS by hand.
  - Utilities are named `<group>-<name>` (`bg-surface-primary`, `bg-red-solid`). On a property the group belongs to, drop the group: `text-primary`, `border-default`, `text-red`.
  - No raw Tailwind palette classes such as `text-amber-600`; a test fails on them.
  - Tokens switch with the theme, so `dark:` overrides are rarely needed.
- **Fonts:** Yowza is licensed and never committed (`scripts/download-brand-fonts.js`). A build without it falls back to Noto Sans.
- **Floating editor menus** (`RichTextEditorFormatMenu.tsx`, `RichTextEditorTableMenu.tsx`):
  - use a native `title` rather than `<Tooltip>`;
  - portal dropdowns into the menu element;
  - keep props stable.
    See [docs/architecture-reference.md](../../docs/architecture-reference.md), under `ui/RichTextEditor.tsx`.
