# DESIGN.md - Oxygen Commerce IMS Design Direction

## 1. Brand Identity & Atmosphere

- **Product:** Oxygen Commerce IMS (Inbound Management System) for Warehouse Bekasi operations.
- **Role & Character:** Real-time inbound logistics control center covering vehicle queue registration, gate-in/gate-out timestamps, unloading QC photo verification, Berita Acara discrepancy documentation, and SLA monitoring.
- **Liveliness Dials:**
  - **ENERGY 1:** Focused operational density, crisp tabular telemetry, and calm light-surface contrast built for long warehouse shifts.
  - **RHYTHM 2:** Clear separation between hero overview banners, compact KPI tiles, filterable data tables, and step-driven forms/modals.
  - **MOTION 1:** Functional hover/press micro-feedback and state transitions only; zero decorative infinite loops and full support for `prefers-reduced-motion: reduce`.

## 2. Color Palette & Functional Roles (R-01, R-29, R-31)

| Token / Role | Hex | Functional Purpose |
| :--- | :--- | :--- |
| Primary Navy | `#1d236e` | Brand anchor, primary headings, header/sidebar structural borders, active navigation labels |
| Deep Navy | `#141952` | Dark gradient endpoint for branded headers and primary action hover depth |
| Oxygen Accent Blue | `#0077d8` | Single primary accent for active route markers, primary CTAs, focus rings (`:focus-visible`), and in-progress states |
| Light Canvas | `#f4f8fd` | Application workspace canvas separating white data cards from chrome |
| Surface Tint | `#f0f7ff` / `#e0f2fe` | Soft sky tint for active tab pills, summary containers, and hover row highlights |
| Structural Border | `#d0e2f5` / `#bae6fd` | Crisp hairline borders dividing panels, tables, and modal headers |
| Primary Ink | `#0b1c30` | High-contrast body and table cell copy (>= 4.5:1 against white/light canvas) |
| Muted Ink | `#434654` | Secondary labels, timestamps, and metadata hints |
| Semantic Success | `#047857` | Completed inbound / gate-out / SLA-met status indicators |
| Semantic Danger | `#ba1a1a` | Unread notification indicator, validation errors, and SLA breach alerts |

**Purpose Note (R-01):** Navy-to-Oxygen-Blue gradients (`#141952` -> `#1d236e` -> `#0077d8`) are strictly scoped to primary branded headers, login header banners, and primary submit CTAs to anchor brand hierarchy rather than decorating generic containers.

## 3. Typography Rules (R-06)

- **Headings & KPI Numerals:** `Plus Jakarta Sans` (`700`–`800` weight) paired with `tabular-nums` on clocks, queue numbers, and KPI counters so live operational figures never jitter on update.
- **Body, Forms & Dense Tables:** `Inter` (`400`–`700` weight) for legibility across high-density tables, SKU codes, and mobile modals.
- **Single-Source Loading:** Both Google Fonts families are loaded once via `<link>` in `index.html`; duplicate `@import` statements in `public/styles.css` are forbidden.
- **Heading Hierarchy:** Exactly one active `<h1>` per document (the main Beranda workspace heading); secondary view/portal titles use `<h2>` and section titles use `<h3>`.

## 4. Iconography Policy (R-04)

- **Primary Icon System:** Google Material Symbols Outlined (loaded via `<link>` in `index.html`), used for navigation chrome, headers, modal actions, and status indicators.
- **Legacy Icons:** Font Awesome (`6.5.1`) remains loaded only for legacy dynamic JS modules (`public/*.js`) until incremental consolidation; new components should prefer Material Symbols Outlined.
- **Accessibility:** Decorative icons inside labeled buttons must include `aria-hidden="true"`, and icon-only buttons must provide `aria-label`.

## 5. Surfaces, Glassmorphism, Shadows & Motion (R-10, R-12, R-19, R-32, R-39)

- **Glassmorphism Dose Cap (R-10):** `backdrop-filter: blur(...)` is limited to at most 2 sticky header surfaces (`header.oxygen-ribbon` and `#loginMobileHeader`). Modals, photo overlays, search bars, and badges use solid or high-opacity backgrounds for crisp legibility and lower GPU cost.
- **Elevation (R-12):** Default cards sit flat with `1px solid #d0e2f5` borders and subtle `shadow-2xs`/`shadow-xs`. Stronger shadows are reserved for elevated floating popovers, dropdowns, and modal dialogs.
- **Motion & Reduced Motion (R-19, R-39):** Interactive icons and cards respond only to `:hover`, `:focus-visible`, and `:active` triggers. Ambient `infinite` CSS animations are prohibited on sidebar triggers and navigation icons. A global `@media (prefers-reduced-motion: reduce)` rule disables non-essential motion.
- **Keyboard & Focus Accessibility (R-32, R-39):**
  - All actionable controls use native `<button type="button">` or `<a href>`, never clickable `<div>`/`<span>` wrappers.
  - Global `:focus-visible` ring (`2px solid #0077d8`, `2px` offset) ensures full keyboard navigation visibility across every button, link, and form control.
  - Base CSS applies `cursor: pointer` to enabled interactive controls and `cursor: not-allowed` to disabled controls.
  - Every modal container declares `role="dialog"` and `aria-modal="true"` and closes on `Escape`.

## 6. Performance & Viewport Baseline (R-39, R-40)

- **Viewport:** `<meta name="viewport" content="width=device-width, initial-scale=1.0">` without `user-scalable=no` or `maximum-scale=1.0` so mobile users can pinch-to-zoom freely.
- **Script Loading:** `cdn.tailwindcss.com` and `/boot-session.js` stay synchronous in `<head>` to prevent FOUC and auth flash before first paint. Heavy libraries (`Chart.js`, `jsPDF`, `jsPDF-AutoTable`, `SheetJS/XLSX`) load with `defer` since they are invoked only inside user-triggered handlers.
- **Media Sizing:** Every `<img>` declares explicit `width` and `height` attributes (or fixed aspect container) and descriptive `alt` text. Above-the-fold warehouse hero photos use `fetchpriority="high"`.

## 7. Stitch MCP Reference

- **Stitch Project:** `projects/4102966748514332920` (`IMS - Oxygen Commerce`)
- **Design System Asset:** `assets/b71ba975baad4824b42445950e63aee5` (`Oxygen Commerce IMS`, created from `DESIGN.md`)
- **Synced Design Screens (`.stitch/designs/`):**
  - `ee80ef42fc864dd9b3627be417956cc6` — Oxygen IMS - Desktop Portal (Warehouse Bekasi) (`DESKTOP`)
  - `10df8522a32e4af88331aa2bdb4ffdb3` — Oxygen IMS - Mobile Login (Warehouse Bekasi) (`MOBILE`)
  - `83c971f636a04c408c6292a6f2ae8829` — Oxygen IMS - Beranda Dynamic Sidebar (Warehouse Bekasi) (`DESKTOP`)
  - `3f746ba753c24240a62735d6617d8b1b` — Oxygen IMS - Mobile Beranda (Warehouse Bekasi) (`MOBILE`)
  - `f13a91d4b3664c19a06232106bd30439` — Oxygen IMS - Dashboard Inbound (Warehouse Bekasi) (`DESKTOP`)
  - `49c9043a0c9444a590bbf823a15d15c4` — Oxygen IMS - Mobile Dashboard Inbound (`MOBILE`)

