# Ignideck — Brand identity

**Version:** 2.0.0  
**Status:** New brand identity; official color palette unchanged  
**Scope:** Repository, documentation, CLI presentation, and future project-facing interfaces.

## 1. Brand foundation

Ignideck is an independent open-source developer tooling project designed to make AI development environments reproducible and portable. The identity is built around the command line: a familiar terminal prompt, a dark technical surface, and a warm amber-to-orange accent.

| Element | Specification |
| --- | --- |
| Display name | Ignideck |
| Repository / package identifier | `ignideck` |
| Primary CLI identifier | `ignideck` (`workstation` is retained as a compatibility alias) |
| Primary tagline | Ignite your development workflow. |
| Alternative tagline | Your AI development environment. Anywhere. |
| Supporting line | One configuration. One command. Every workstation. |
| Brand character | Technical, precise, modern, approachable, security-conscious |

Use the taglines as aspirational brand language, not as a guarantee of fully automated installation or equivalent support on every platform. Public-facing documentation must accurately describe tested platforms, prerequisites, manual authentication steps, provider quotas, privacy restrictions, and assisted handoff behavior.

## 2. Logo

![Ignideck terminal icon](../assets/branding/logo.png)

The approved mark is a standalone terminal icon: a rounded dark square, a warm gold-to-orange outline, a chevron prompt, a warm-white cursor, and a gold-to-orange lightning bolt. The icon has no wordmark or tagline embedded in it.

### Canonical asset

| Asset | Path | Format |
| --- | --- | --- |
| Primary logo | `assets/branding/logo.png` | Transparent RGBA PNG, 1024 × 1024 pixels |
| GitHub social preview | `assets/branding/social-preview.png` | PNG, 1280 × 640 pixels, under 1 MB |
| Color tokens | `assets/branding/colors.json` | JSON |
| CSS variables | `assets/branding/colors.css` | CSS |

The PNG is the canonical raster mark, normalized to a square canvas with transparent padding. The social preview uses the same terminal-and-lightning mark. Both are prepared from generated artwork and optimized for repository use. Preserve their intrinsic aspect ratios. A simplified small-size icon and a true vector master are not yet available.

### Recommended usage

- Use the standalone mark at the top of repository documentation, in project announcements, and in future project-owned interfaces.
- Place the mark on Midnight Navy, Deep Black, Graphite, or a neutral background that preserves its contrast. Check legibility in both GitHub light and dark themes.
- Maintain clear space of approximately 12.5% of the rendered icon width around the mark. Do not crop into its glow.
- Use a width of approximately 140–180 px in the main README. Prefer a dedicated simplified mark for very small favicons or icons once one exists.
- Do not stretch, rotate, recolor, add text inside the icon, or layer it over visually busy imagery.

### Independence and trademark review

Ignideck is an independent community project. It is not an official Anthropic product and must not imply endorsement or affiliation with Anthropic or any other integrated provider. The terminal-and-lightning mark is intended to be visually independent of upstream providers. Use Claude Code and OmniRoute only as accurate integration names. Review the Ignideck name and visual identity against applicable brand and trademark guidance before public release; this package does not establish trademark clearance.

Suggested disclaimer: **Ignideck is an independent project and is not affiliated with or endorsed by Anthropic.**

## 3. Official color palette

These six hexadecimal values are the approved source of truth. Their semantic roles below are recommended defaults for project-owned interfaces, not a requirement to restyle third-party tools.

| Color | Hex | RGB | Recommended role |
| --- | --- | --- | --- |
| Midnight Navy | `#0B1220` | 11, 18, 32 | Primary dark background |
| Deep Black | `#08090D` | 8, 9, 13 | Deep surfaces, terminal canvas |
| Graphite | `#181B23` | 24, 27, 35 | Elevated surfaces, cards, panels |
| Amber Gold | `#FFC247` | 255, 194, 71 | Primary accent, highlights, focus |
| Burning Orange | `#FF7900` | 255, 121, 0 | Secondary accent, gradient endpoint |
| Warm White | `#FFE5C2` | 255, 229, 194 | Light foreground, prompt cursor |

Use dark surfaces as the dominant visual foundation. Reserve the warm accents for actions, selection, key highlights, and the terminal identity. The logo may include intermediate colors from its rendered gradient; the six tokens define the palette for new design work.

Recommended signature gradient:

```css
linear-gradient(135deg, #FFC247 0%, #FF7900 100%)
```

## 4. Accessibility

The following contrast ratios were calculated from the exact palette values using the WCAG relative-luminance formula. All combinations shown exceed 4.5:1 for normal-sized text on solid backgrounds.

| Foreground / background | Midnight Navy | Deep Black | Graphite |
| --- | ---: | ---: | ---: |
| Amber Gold | 11.64:1 | 12.38:1 | 10.71:1 |
| Burning Orange | 7.12:1 | 7.57:1 | 6.55:1 |
| Warm White | 15.37:1 | 16.34:1 | 14.13:1 |

Use Deep Black or Midnight Navy text on solid gold/orange action surfaces. Do not assume these ratios apply to glow, translucent overlays, gradients, or arbitrary third-party themes. Do not communicate success, failure, or security status through color alone. Include meaningful text, symbols, or both; verify the final interface separately.

## 5. Typography and visual language

Recommended typography (not an additional mandatory dependency):

- UI and headings: Inter or the system sans-serif stack.
- Commands and terminal output: JetBrains Mono or the system monospace stack.
- Use sentence case for explanatory text and preserve exact lowercase CLI identifiers.
- Prefer uncluttered layouts, generous spacing, thin borders, and restrained glow. Keep terminal-inspired effects decorative rather than reducing readability.

In CLI output, honor terminal color support and `NO_COLOR` where implemented. Avoid hard-coded terminal background changes. Provide plain text equivalents for color-coded messages.

## 6. README integration

The main README uses the approved standalone logo. The following snippet is the canonical repository-relative integration:

```html
<p align="center">
  <img src="./assets/branding/logo.png"
       alt="Ignideck terminal logo"
       width="160" />
</p>

<h1 align="center">Ignideck</h1>

<p align="center">
  Ignite your development workflow.
</p>
```

Add platform and maturity information separately, based on actual test evidence. Use repository-relative asset paths so the image works in the GitHub README without an external CDN.

## 7. Brand asset maintenance

- Keep the approved master PNG and canonical color tokens under `assets/branding/`.
- Keep this document and the machine-readable color values synchronized whenever a color is changed.
- Review new graphics on both light and dark backgrounds and at their intended display sizes.
- Keep credentials, private filesystem paths, personal information, and unrelated project names out of visual assets and examples.
- Do not imply that a generated raster image is an editable vector file or that third-party marks have been cleared for redistribution.

## 8. GitHub social preview

Upload `assets/branding/social-preview.png` in repository Settings > Social preview > Edit > Upload an image. The image is 1280 × 640 pixels and is below 1,000,000 bytes. It retains the dark cinematic background, orange and gold highlights, the new lightning mark, and the existing feature and platform labels. It is a promotional graphic, not a platform certification: keep the current platform test matrix, privacy limitations, manual steps, and feature status explicit in the README. The image references integrated third-party products and platform identities descriptively; no affiliation is implied. The current social preview still includes platform marks and the wording "Secure · Cross-platform". Replace that claim with "Reproducible · Local-first · CLI-first" and use plain platform names with appropriate experimental-status context before the official release. Review third-party mark usage separately.

## 9. Brand identifiers and migration boundaries

Use **Ignideck** in prose, **IGNIDECK** in display artwork, `ignideck` as the repository/package identifier, and `--ignideck-` as the CSS variable prefix. The primary command is now `ignideck`; software migration and compatibility are maintained separately from brand assets. Keep established integration names and existing developer commands compatible. Do not overwrite machine-local secrets, active installations, or provider policies when renaming the project.

The software version is independent of this brand document version. Review brand assets separately from functional changes.

Future assets, not included: a true SVG master, a simplified favicon, and a dedicated README hero banner. Each should be reviewed independently before publication.
