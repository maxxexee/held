# Held agent

Held is a personal agent on one Fly Sprite. It keeps letters, memories, and
promises, and releases them by plain-code rules.

## Quickstart

```bash
cd held/agent
node bin/held.js demo   # three-beat demo, fixed clock, no network
node --test             # unit tests, no network
node bin/held.js help
```

The demo and tests need Node 22 or later and no npm packages.

## Commands

```text
held send-later --date <iso> --subject <text> --body <text|-> [--to <email>] [--file <path>]...
held settle --date <iso> --subject <text> --body <text|-> --file <proof> [--to <email>]
held remember [--title <text>] [--body <text|->] [--file <path>]... [--audio <path>]
held ask <question> [--top-k <1-10>] [--voice <out.mp3>]
held forget <memory-id>
held open <id>
held edit <id> --date <iso>
held cancel <id>
held export [--out <path>]
held tick
held list
held demo
held help
```

Use `-` as the `--body` value to read the text from stdin.

## Environment

| Variable | Required | Meaning |
| - | - | - |
| `HELD_BOX_CONN` | yes | Box connector id |
| `HELD_RESEND_CONN` | yes | Resend connector id |
| `HELD_PINECONE_CONN` | yes | Pinecone connector id |
| `HELD_FROM_EMAIL` | yes | verified Resend sender address |
| `HELD_TO_EMAIL` | yes | default recipient |
| `HELD_DEEPGRAM_CONN` | no | Deepgram connector id; needed for audio and voice |
| `HELD_PINECONE_INDEX` | no | index name, default `held` |
| `HELD_DATA_DIR` | no | capsule store directory, default `data` |
| `HELD_GATEWAY_BASE` | no | gateway URL, default `http://sprite.internal/v1/gateway` |
| `HELD_DEEPGRAM_LISTEN_MODEL` | no | default `nova-3` |
| `HELD_DEEPGRAM_VOICE_MODEL` | no | default `aura-2-thalia-en` |
| `HELD_DASHBOARD_PASSWORD` | web only | owner password, at least 12 characters |
| `HELD_SESSION_SECRET` | web only | cookie signing secret, at least 32 characters |
| `HELD_SITE_DIR` | web only | landing page and dashboard files, default `site` |
| `HELD_PORT` | no | web server port, default `8080` |

API keys never enter the Sprite. The gateway adds them per connector.

## Dashboard

`node bin/held-web.js` (or `npm run web`) serves the landing page and the owner
dashboard on one port. The dashboard lives at `/dashboard` and needs the owner
password from `HELD_DASHBOARD_PASSWORD`.

- Sign-in: one owner password, HMAC-signed session cookie (HttpOnly,
  SameSite=Strict, Secure behind HTTPS), five failed tries per client then a
  five minute pause. Sign out revokes the current token in the running server;
  rotating `HELD_SESSION_SECRET` ends every session.
- Capsules: the same store and rules as the CLI. Try to open, cancel, and create
  send-later or settle capsules with one optional or required file up to 3 MB.
  The time field takes local time down to the second, and the page refreshes
  every 5 seconds while it is open.
- Fast checks: while the web server is awake it runs `tick` every 10 seconds, so
  a capsule that opens within minutes lands close to its time. The 5-minute cron
  is the fallback when the Sprite sleeps. Every check writes `tick-status.json`;
  `tick.log` gets lines only for a release or a failure and is trimmed past
  64 KB. The web timer and cron share a release lock, so they take turns.
- Failures: if a release fails, the capsule stays held and a red line appears
  on the dashboard until a later check succeeds.
- Memories: ask a question in Pinecone, forget a source result (search only;
  the Box file stays), and save a new memory with text, a file, an audio note,
  or a mix. Each file can be up to 3 MB. Audio is transcribed with Deepgram.
- Static files come from `HELD_SITE_DIR`. Only the landing page, dashboard
  files, and direct files in `/assets` are served.

The server tests start a real HTTP listener with fake providers.

## How it fits together

- `src/rules.js`: pure rule evaluation (`on_date`, `file_present`, `all`).
  No model runs here.
- `src/capsules.js`: create, edit, and cancel capsule records.
- `src/release.js`: `open` and `tick`. Checks dates first and lists the Box
  folder only when a capsule is due, then downloads attachments, sends email,
  and marks the capsule released. One release check runs at a time.
- `src/memory.js`: remember, ask, and forget use cases.
- `src/store.js`: `data/capsules.json` with atomic writes and a cross-process
  lock around each put.
- `src/lock.js`: lock files shared by the store, releases, cancel, and edit.
- `src/tick-log.js`: tick status file and bounded event log.
- `bin/held-tick.js`: cron entry point with the same lock and log.
- `src/providers/`: thin HTTP adapters for Box, Resend, Pinecone (2026-10
  Documents API), and Deepgram.
- `src/gateway.js`: connector gateway client. No Authorization header.
- `src/cli.js`, `src/commands.js`, `src/args.js`: parsing, handlers, output.
- `src/demo.js`: fixed-clock demo with in-memory Box and Resend.
- `src/web/`: dashboard server (`server.js`, `routes.js`, `auth.js`, `http.js`,
  `static.js`, `validation.js`, `overview.js`, `ticker.js`) and `bin/held-web.js`.
- `src/web/demo.js`, `src/web/demo-sessions.js`, `src/web/demo-actions.js`,
  `src/web/demo-state.js`, `src/web/demo-seed.js`, `src/web/demo-routes.js`: public
  judge demo service, sessions, actions, read model, seed data, and routes.

## Judge demo

The web server also serves `/demo`, a public sandbox with no login. Each
visitor gets an in-memory session seeded with sample capsules, memories,
release history, and one failure example. Demo actions use the real rule
functions (`parseRule`, `dateReady`, `denyMessage`), but they never read or
write the owner store. A judge can try an early open, ask seeded memories, and
create a demo capsule that opens now or in one minute. If the judge adds an
email, the demo sends the letter through the real Resend provider and never
returns that address in state. Each visitor can make five capsules; email
sends are capped at three per hour per visitor. Sessions expire after two
hours or a server restart. Routes: `GET /api/demo/state`, `POST /api/demo/capsules`,
`POST /api/demo/capsules/:id/open`, `POST /api/demo/capsules/:id/cancel`, and
`POST /api/demo/ask`. The demo cookie only picks a sandbox session and grants
no owner access.

## Rules and safety

- Release is deterministic code. A denial before the date lists the real date.
- `settle` needs the date and the proof file in the Box listing. A file with
  the original proof id counts, and a new upload with the same proof name also
  counts; the re-uploaded file is sent with the letter. Older settle capsules
  without a stored proof name match by id only.
- A capsule is marked released only after Resend accepts the message. Failures
  stay held and report per capsule; `tick` exits 1 when any release fails.
- Retries reuse a Resend `Idempotency-Key` per capsule.
- The web timer, cron, open, cancel, and edit share a release lock, and every
  store put holds a store lock, so two processes cannot lose an update or send
  the same capsule twice.
- `held export [--out <path>]` prints or writes `capsules.json` as a backup.
  Capsule records live only on the Sprite disk; attachments live in Box.

## Sprite setup (live)

```bash
fly sprites file push -s held -r ./agent /home/sprite/held-agent
fly sprites file push -s held -r -p ./index.html ./styles.css ./main.js \
  ./dashboard.html ./dashboard.css ./dashboard.js ./dashboard-view.js \
  ./dashboard-memory.js ./demo.html ./demo.css ./demo.js ./assets /home/sprite/site/
# /home/sprite/held.env holds the HELD_* variables (mode 0600), including
# HELD_DASHBOARD_PASSWORD, HELD_SESSION_SECRET, HELD_SITE_DIR, HELD_PORT.
# /home/sprite/held-data holds capsules.json, tick.log, and tick-status.json (mode 0700).

fly sprites services register http -s held --port 8080 --protocol http --restart always \
  --cmd "sh -lc 'cd /home/sprite/held-agent && set -a && . /home/sprite/held.env && set +a && exec node bin/held-web.js'"
fly sprites config update held -s held --url-auth public

fly sprites automations create held-tick -s held --cron '*/5 * * * *' \
  --exec --timeout 2m --after sleep_if_woken -- \
  sh -c 'cd /home/sprite/held-agent && set -a && . /home/sprite/held.env && set +a && exec node bin/held-tick.js'
```

The pushed files are root-owned and readable by the Sprite user. The env file
and data directory live in `/home/sprite` because the Sprite user owns that
home directory.
