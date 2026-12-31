# Held

Landing page and owner dashboard for "Held", a Hack-mas 2026 entry: a personal agent on a Fly Sprite that keeps letters, memories, and promises, and releases them at the right moment.

Live: https://held-cajky.sprites.app and https://held-cajky.sprites.app/dashboard

Demo video: https://github.com/maxxexee/held/releases/tag/demo-v1

## Run locally

```bash
python3 -m http.server 8765
```

Then open http://localhost:8765.

The dashboard server and agent tests live in `agent/`:

```bash
cd agent
node --test
node bin/held.js demo
```

## Files

- `index.html`: page markup and copy.
- `styles.css`: theme tokens and layout. The palette and type follow the Fly.io Hack-mas look (periwinkle sky, navy ink, crimson band, cream paper, orange pill buttons).
- `main.js`: copy button for the Sprite command, scroll reveal animations, and the interactive capsule widget in the demo section.
- `dashboard.html`, `dashboard.css`: owner dashboard markup and styles.
- `dashboard.js`, `dashboard-view.js`, `dashboard-memory.js`: dashboard client logic for sign-in, capsules, memories, and polling.
- `assets/hero-scene.svg`: hero illustration (hand-drawn ink style).
- `assets/mode-*.svg`: art for the three modes.
- `assets/favicon.svg`: site icon.
- `agent/`: the Node.js agent, web server, and tests. See `agent/README.md`.

## Notes

- Fonts load from Google Fonts (Fraunces, Fricolage Grotesque, Fragment Mono).
- All illustrations are hand-coded SVG, so no raster assets or image licences are needed. Each SVG animates from inside the file (lights, snow, clock hands, steam, and so on), so the art moves without JavaScript.
- The demo section has an interactive capsule. Try the lock to see the early-open answer, skip to 2032 to open it, or click the envelope to try the lock and seal it again.
- Motion turns off under `prefers-reduced-motion: reduce`, and the capsule still changes state without animation.
