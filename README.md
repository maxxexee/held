# Held

A personal agent on one Fly Sprite. It keeps letters, memories, and promises,
and releases them at the right moment by plain-code rules. Built for Fly.io
Hack-mas 2026.

- Live landing page: https://held-cajky.sprites.app
- Owner dashboard: https://held-cajky.sprites.app/dashboard
- Demo video (40 s): https://github.com/maxxexee/held/releases/download/demo-v1/held-demo.mp4
- Code: https://github.com/maxxexee/held

Held tells one story: a capsule sealed on December 26, 2026 and opened on
January 1, 2032. The release date check is plain code, not a model, so the
agent cannot be talked past a date.

![Held landing page](assets/screenshots/landing.png)

## Hack-mas 2026 tracks

Hack-mas runs from December 26, 2026 to January 1, 2027. Every entry must be a
personal agent that runs on a Fly Sprite and uses at least one Sprites
connector. Held runs on Sprite `held` and uses four connectors.

Tracks and prizes Held is built for (prizes from https://fly.io/hackmas,
checked December 31, 2026):

| Track or prize | Requirement | How Held qualifies |
| - | - | - |
| Grand Prize ($2,500) and Second Place ($1,500) | Best agent on a Sprite using at least one connector | Full product on one Sprite: landing page, owner dashboard, CLI, release loop, and four connectors |
| Box partner prize ($1,500) | Agent uses the Box connector | Capsule attachments and settle proof files live in Box. Release downloads them from Box and attaches them to the email |
| Pinecone partner prize (Apple AirPods Pro 3) | Agent uses the Pinecone connector | `remember` indexes notes and files in a Pinecone document index. `ask` returns semantic matches from that index |
| Deepgram partner prize (Deepgram Startup Program) | Agent uses the Deepgram connector | Audio notes are transcribed with Deepgram. `ask --voice` and the dashboard can reply with a Deepgram voice |
| Ugliest Sweater Award ($1,000) | Most gloriously tacky interface, design, or concept | Hand-drawn SVG scene in periwinkle, navy, crimson, and cream, with an interactive paper capsule on the landing page |

Held does not enter the WorkOS partner prize because it does not use the
WorkOS connector.

## How Held works

Held is one Node.js 22+ program with no npm packages. It runs on one Sprite
with a persistent disk. Capsule records are a JSON file on that disk.
Attachments live in Box. API keys never enter the Sprite: the Sprites
connector gateway adds them per connector, so a bad prompt or script finds no
key to leak.

| Connector | Job in Held |
| - | - |
| Box | Stores capsule attachments and settle proof files in folder `held` |
| Resend | Sends the release email from `Held <held@blackrail.xyz>` |
| Pinecone | Stores memory passages in index `held`, namespace `memories`, and answers search |
| Deepgram | Transcribes audio notes (`nova-3`) and speaks answers (`aura-2-thalia-en`) |

### Three modes

- **Send later.** You give a date, a letter, and optional files. Files go to
  Box. On the date, the release check emails the letter and files through
  Resend.
- **Remember.** You save text, a file, or an audio note. Text goes to Pinecone
  and files go to Box. `ask` returns matching passages, optionally with a voice
  reply. `forget` removes a passage from search; the Box file stays because the
  Box connector has no delete.
- **Settle.** You give a date and a proof file. The file goes to Box. The
  capsule releases only when the date has passed and the proof file is present
  in Box. The proof file is sent with the letter.

### Release loop

- `agent/src/rules.js` holds the pure rules: `on_date`, `file_present`, and
  `all` (every child rule holds). Release never calls a model.
- Two triggers run the same check. A Sprite cron automation, `held-tick`, runs
  every 5 minutes. The web server also runs a check every 10 seconds while it
  is awake, so short waits land close to the time.
- A release lock lets only one check run at a time. The store has its own lock,
  so two processes cannot lose an update or send the same capsule twice.
- A capsule is marked released only after Resend accepts the email. Retries
  reuse a Resend `Idempotency-Key`. If a release fails, the capsule stays held
  and the dashboard shows the failure.
- The store and log live in `/home/sprite/held-data` on the Sprite. `held tick`
  checks dates first and asks Box for a file listing only when a capsule is due.

### Surfaces

- **Landing page** (`/`): story, modes, interactive capsule widget, and
  build notes. Public, no login.
- **Owner dashboard** (`/dashboard`): one owner password and a signed session
  cookie. Create, cancel, or try to open capsules; ask, remember, and forget
  memories; see release status and failures. It refreshes every 5 seconds.
- **CLI** (`agent/bin/held.js`): send-later, settle, remember, ask, forget,
  open, edit, cancel, export, tick, list, and demo. Full command list in
  `agent/README.md`.

![Interactive capsule demo on the landing page](assets/screenshots/landing-demo.png)

![Owner dashboard](assets/screenshots/dashboard.png)

## Proof

| Claim | Evidence |
| - | - |
| Live on a Sprite | https://held-cajky.sprites.app serves the landing page from Sprite `held` |
| Capsules release through real services | The owner dashboard on December 31, 2026 showed 3 released capsules, 2 capsules held until 2032 (one settle capsule with a Box proof file), and 1 cancelled capsule. The owner inbox received the released letter |
| Release check runs on schedule | Sprite log line: `Tick 2026-12-31T10:35:02.857Z: 1 released, 2 waiting, 0 failed.` |
| Tests pass | `cd agent && node --test`: 121 tests, 121 pass, 0 fail (ran December 31, 2026) |
| Offline demo works | `cd agent && node bin/held.js demo`: seal, early refusal, and release on a fixed clock with no network |
| Demo video | 40 s, 1920x1080, shows the live dashboard and a real Gmail delivery. Link at the top of this file |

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

No npm install is needed. The agent needs Node.js 22 or later.

## Files

- `index.html`: page markup and copy.
- `styles.css`: theme tokens and layout. The palette and type follow the Fly.io
  Hack-mas look (periwinkle sky, navy ink, crimson band, cream paper, orange
  pill buttons).
- `main.js`: copy button for the Sprite command, scroll reveal animations, and
  the interactive capsule widget in the demo section.
- `dashboard.html`, `dashboard.css`: owner dashboard markup and styles.
- `dashboard.js`, `dashboard-view.js`, `dashboard-memory.js`: dashboard client
  logic for sign-in, capsules, memories, and polling.
- `assets/hero-scene.svg`: hero illustration (hand-drawn ink style).
- `assets/mode-*.svg`: art for the three modes.
- `assets/favicon.svg`: site icon.
- `assets/screenshots/`: README screenshots of the landing page, capsule demo,
  and owner dashboard, captured from the live Sprite on December 31, 2026. The
  owner email is blurred.
- `agent/`: the Node.js agent, web server, and tests. See `agent/README.md` for
  the file map, environment variables, and Sprite setup commands.

## Honest limits

- The dashboard is owner-only. There is no public sign-up and no judge login.
  The public live URL is the landing page and its offline capsule demo.
- Release is not instant. The cron runs every 5 minutes when the Sprite sleeps.
  The 10-second timer runs only while the web server is awake.
- Memory answers come only from stored records through Pinecone search. There
  is no general chat model, and release decisions never use a model.
- Capsule records live on one Sprite disk. There are no multi-user accounts or
  sync. `held export` writes a backup of `capsules.json`.

## Notes

- Fonts load from Google Fonts (Fraunces, Fricolage Grotesque, Fragment Mono).
- All illustrations are hand-coded SVG, so no raster assets or image licences
  are needed. Each SVG animates from inside the file (lights, snow, clock
  hands, steam, and so on), so the art moves without JavaScript.
- The demo section has an interactive capsule. Try the lock to see the
  early-open answer, skip to 2032 to open it, or click the envelope to try the
  lock and seal it again.
- Motion turns off under `prefers-reduced-motion: reduce`, and the capsule still
  changes state without animation.
