# Wassel brand in the app

Owner decision, 22 December 2026. This page tells anyone who works on the app how Wassel's own brand is used in it. It
comes from the full brand guidelines (67 pages, Arabic and English), which the owner keeps outside this repository.

This page changes no screen by itself, and it is not a reason to restyle one.

## Which rule wins

1. **Inside the app, the [design standard](design-standard.md) and the [owner's UI rules](owner-ui-rules.md) always
   win.** They decide colours on a screen, type, sizes, spacing, buttons, lists, forms and behaviour. Where this page
   and they differ, follow them.
2. **This page decides** the logo, the app icon, the triangle pattern, Wassel's slogans, and how Wassel describes itself.
3. **A client company's brand is never touched.** Everything a company's customers see (messages, designs, reservation
   forms, documents, its website) carries that company's identity from its company profile (product rule 4 in
   [AGENTS.md](../AGENTS.md)). Never put Wassel's logo, slogans, triangles or colours there because of this page.

## Who Wassel is

- Wassel is a Saudi technology company specialised in real estate. It is not a brokerage; never describe it as one.
- AI is never the headline. Say what gets done, then how.
- Never present something we plan as if it works today.

| | Arabic | English |
|---|---|---|
| Definition | وصل شركة تقنية سعودية متخصصة في العقار. | Wassel is a Saudi technology company specialised in real estate. |
| Main slogan | هنا تُدار أعمال العقار | Where real estate runs |
| Campaign line | صِل أعمالك، تعمل لك | Connect your work. It works for you. |

Use these word for word, with no full stop after the Arabic slogans or the main slogan. Always write the kasra in «صِل».
The slogans belong on public pages and marketing, not on working screens.

## Logo

- Use the files in `public/brand/` (`wassel-logo-*`, `wassel-symbol-*`). Never redraw, recolour, stretch, tilt or
  mirror them, and never put them in a frame.
- Earth on light backgrounds, cream on dark ones.
- The full logo is at least 120 px wide. The symbol alone is at least 24 px high; the browser icon is the exception.
- Keep a clear space around the logo of a quarter of the symbol's height.
- Use the symbol alone only where the name would be too small to read, such as the folded side menu and the app icon.
- The app icon is the symbol on one flat colour, with no glow and no triangles. The guidelines show cream on earth; the
  app's icon today (`public/assets/icon-*.png`) is earth on cream. Do not change it without the owner's decision.

## Triangles

- The triangle is Wassel's only pattern. Do not bring back the flower (rosette) or the diamonds.
- In one design all triangles point up, or all point down. Never both.
- Never behind text or the logo, and never on a working screen.

## Colour and type

The five brand colours are already the design standard's colours (B1): cream `#F8F5E9`, sand `#E8D9C0`, copper
`#B8734F`, earth `#6B4226`, shade `#302820`. Use the existing tokens; add no new ones.

The brand guidelines also use a copper glow and large Amiri headlines. Those are for marketing, slides and print. Inside
the app B1.8 (no gradients) and B2.1 (Tajawal, with Amiri only in expressive titles on public pages) still apply.

## Words

- Close, calm and exact: speak to the reader directly, never hype, and give names and numbers as they are.
- Say what changes in people's work, not what the software does.
- Write Arabic as Arabic, never translated from English. Say «جميع أعمالك», not «أعمالك كلها».
- Interface wording follows section 2 (W) of the design standard.
