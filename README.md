# QR Studio

A QR code generator that runs entirely in the browser — no build step, no server, no network calls.
Open `index.html` and start typing.

## Features

- **Six content types:** link/text, Wi‑Fi, contact (vCard 3.0), email, SMS and phone.
- **Styled output:** solid or gradient foreground, background colour, and three module shapes
  (squares, rounded, dots) with the finder patterns kept square for reliable scanning.
- **Centre logo:** drop in an image; the code stays scannable with error correction H.
- **Export:** PNG, JPEG and vector SVG, plus copy-to-clipboard and one-click save.
- **Control:** error correction level (L/M/Q/H), output size (256–2048 px) and quiet-zone width.
- **Recent codes:** the last eight codes are kept locally so you can restore one in a click.
- **Light/dark theme**, responsive layout, keyboard-navigable tabs, screen-reader labels.
- Live warnings when a design choice (small modules, logo at low error correction) risks scanning.

## Running it

Double-click `index.html`. Everything loads from local files, so it works offline.

If your browser restricts `file://` pages, serve the folder instead:

```powershell
# Node
npx --yes serve .

# or Python
python -m http.server 8080
```

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | Markup for the builder, preview and history |
| `styles.css` | Theme tokens, layout and component styles |
| `app.js` | Payload building, QR rendering, exports, history, theming |
| `vendor/qrcode.js` | Vendored QR encoder (qrcode-generator 1.4.4, MIT) |
| `vendor/NOTICE.md` | Attribution and licence text for the vendored encoder |

## How the rendering works

The encoder returns a module matrix; `app.js` paints that matrix onto a canvas and also builds a
matching SVG document. Module edges are snapped to whole pixels on the canvas so the grid stays crisp,
and the SVG path builder emits merged row rectangles for square modules to keep files small.

## Scanning tips

- Keep the **quiet zone** at 4 modules unless a layout forces otherwise.
- Use **error correction H** with a centre logo, and keep the logo small and simple.
- Export at **at least 10 px per module**. The app shows a warning when module size drops below that.
- Dark foreground on a light background scans best; test inverted colours before printing.

## Privacy

Content, options, logos and history stay in this browser (canvas rendering plus `localStorage`).
Nothing is uploaded.

## Licence

The vendored encoder is MIT licensed — see [vendor/NOTICE.md](vendor/NOTICE.md).
