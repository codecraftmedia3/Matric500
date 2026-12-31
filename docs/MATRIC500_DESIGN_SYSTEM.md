---
name: "Matric500 Academic"
description: "An energetic, warm-paper and deep-forest academic design system built for Ethiopian Grade 9–12 matric students across study roadmaps and peer communities."
---

## Overview

Matric500 Academic balances focused exam preparation with lively peer community energy. Built for Ethiopian Grade 9–12 students studying on both mobile phones and desktop browsers, the system pairs high-contrast forest ink and warm paper surfaces with electric volt highlights for active progress and coral accents for timely alerts. The aesthetic is modern, structured, and approachable—prioritizing clear hierarchy, generous breathing room, and tactile card states over visual clutter.

## Colors

The palette preserves Matric500's signature warm paper ground (`#F3F4EE`), deep forest ink (`#0F2A23`), academic emerald (`#1F6B4F`), and electric volt (`#C8F25A`), expanded into contrast-verified semantic surface and text roles.

- **Primary:** Deep academic emerald used for primary actions, active links, and key progress indicators.
- **Secondary / Volt:** Electric lime-volt used for active navigation pills, completed milestones, and high-visibility highlights.
- **Tertiary / Coral:** Warm coral reserved for unread badges, challenging-topic flags, and urgent exam notices.
- **Neutral Surfaces:** Warm off-white paper (`#F3F4EE`) as the main canvas, stepped up to crisp white (`#FFFFFF`) for elevated cards and workspaces.

```yaml
colors:
  volt: "#C8F25A"
  coral: "#FF6F4D"
  forest-ink: "#0F2A23"
  success: "#1F6B4F"
  warning: "#B45309"
  light:
    primary: "#005239"
    on-primary: "#FFFFFF"
    primary-container: "#1F6B4F"
    on-primary-container: "#9FE9C5"
    secondary: "#4E6700"
    on-secondary: "#FFFFFF"
    secondary-container: "#C8F25A"
    on-secondary-container: "#273500"
    tertiary: "#8B1C01"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#AD3417"
    on-tertiary-container: "#FFCFC3"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#F3F4EE"
    on-background: "#0F2A23"
    surface: "#F3F4EE"
    surface-dim: "#D9DBD5"
    surface-bright: "#F9FAF4"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F3F4EE"
    surface-container: "#E9EFE1"
    surface-container-high: "#E2E8DA"
    surface-container-highest: "#DDE2D8"
    on-surface: "#0F2A23"
    surface-variant: "#DBE5DD"
    on-surface-variant: "#3F544B"
    outline: "#6F7973"
    outline-variant: "#DDE2D8"
    inverse-surface: "#0F2A23"
    inverse-on-surface: "#F0F1EB"
    inverse-primary: "#8CD5B3"
  dark:
    primary: "#8CD5B3"
    on-primary: "#003826"
    primary-container: "#1F6B4F"
    on-primary-container: "#9FE9C5"
    secondary: "#ACD540"
    on-secondary: "#273500"
    secondary-container: "#7EA200"
    on-secondary-container: "#253300"
    tertiary: "#FFB4A3"
    on-tertiary: "#621000"
    tertiary-container: "#AD3417"
    on-tertiary-container: "#FFCFC3"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#111411"
    on-background: "#E2E3DD"
    surface: "#111411"
    surface-dim: "#111411"
    surface-bright: "#373A36"
    surface-container-lowest: "#0C0F0C"
    surface-container-low: "#1A1C19"
    surface-container: "#1E201D"
    surface-container-high: "#282B27"
    surface-container-highest: "#333532"
    on-surface: "#E2E3DD"
    surface-variant: "#3F4943"
    on-surface-variant: "#BFC9C1"
    outline: "#89938C"
    outline-variant: "#3F4943"
    inverse-surface: "#E2E3DD"
    inverse-on-surface: "#2F312D"
    inverse-primary: "#1E6B4F"
```

## Typography

A dual-font pairing balances expressive academic personality with crisp legibility on small mobile screens: **Bricolage Grotesque** anchors display and section headings with tight, confident tracking, **Figtree** handles all body copy, navigation, and dense curriculum lists, and **JetBrains Mono** formats invite codes, timers, and tabular progress metrics.

```yaml
typography:
  display-lg:
    fontFamily: "Bricolage Grotesque"
    fontSize: 40px
    fontWeight: 800
    lineHeight: 46px
    letterSpacing: -0.03em
  display-lg-mobile:
    fontFamily: "Bricolage Grotesque"
    fontSize: 28px
    fontWeight: 800
    lineHeight: 34px
    letterSpacing: -0.025em
  headline-lg:
    fontFamily: "Bricolage Grotesque"
    fontSize: 32px
    fontWeight: 800
    lineHeight: 38px
    letterSpacing: -0.025em
  headline-lg-mobile:
    fontFamily: "Bricolage Grotesque"
    fontSize: 24px
    fontWeight: 800
    lineHeight: 30px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: "Bricolage Grotesque"
    fontSize: 22px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: -0.02em
  title-lg:
    fontFamily: "Bricolage Grotesque"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 24px
    letterSpacing: -0.015em
  title-md:
    fontFamily: "Figtree"
    fontSize: 16px
    fontWeight: 700
    lineHeight: 22px
    letterSpacing: -0.01em
  body-lg:
    fontFamily: "Figtree"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "Figtree"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Figtree"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Figtree"
    fontSize: 14px
    fontWeight: 700
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Figtree"
    fontSize: 12px
    fontWeight: 700
    lineHeight: 16px
    letterSpacing: 0.02em
  label-sm:
    fontFamily: "Figtree"
    fontSize: 12px
    fontWeight: 700
    lineHeight: 14px
    letterSpacing: 0.08em
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0px
```

## Layout & Spacing

Desktop uses a centered 12-column max-width container (`1280px`) with a unified sticky top navigation bar and 2- or 3-column content grids. Mobile (`390px`) collapses to a single-column fluid stack with `16px` page margins and a fixed bottom navigation bar with safe-area padding. A strict `4px` / `8px` spacing rhythm aligns cards, lists, and interactive controls.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 40px
  page-margin: 24px
  page-margin-mobile: 16px
```

## Elevation & Depth

Hierarchy relies on tonal surface stepping and crisp `1px` `outline-variant` borders rather than heavy drop shadows. The warm paper ground (`surface`) frames crisp white cards (`surface-container-lowest`), while soft sage containers (`surface-container`) highlight summary banners and active study stats. Modals and sticky navigation bars use subtle, low-opacity forest-tinted shadows.

## Shapes

Generous, friendly corner radii pair pill-shaped buttons and navigation tabs (`full`) with softly rounded cards (`lg` / `xl`) and compact inner badges (`sm` / `md`). When nesting an element inside a padded card, step the inner radius down proportionally.

```yaml
rounded:
  sm: 6px
  DEFAULT: 12px
  md: 14px
  lg: 18px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Transitions are crisp and immediate so daily study logging feels snappy on mobile devices. State changes (checkboxes, tab pills, button hovers) complete within `120ms`, while drawers and modals decelerate smoothly. Always respect `prefers-reduced-motion` and animate only `transform`, `opacity`, and color.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Encouraging, clear, and direct—built for high school students preparing for national exams.
- **Capitalisation:** Sentence case for headings, buttons, and labels; uppercase only for compact `label-sm` metadata tags.
- **Action Labels:** Use clear outcome-oriented verbs (`Continue Biology`, `Mark challenging`, `Join study group`, `View league`).
- **Metrics:** Always format topic counts, percentages, and exam countdowns with `tabular-nums`.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
