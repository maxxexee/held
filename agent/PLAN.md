# Held agent: design and build plan

## Goal

One personal agent on one Fly Sprite. It keeps letters, memories, and promises,
and releases them by a plain-code rule. The demo tells one story: a capsule
sealed on December 26, 2026 and opened on January 1, 2032.

## Constraints from the event

- Runs on a Sprite.
- Uses at least one Sprites connector.
- Submit repo link, demo link, and a short description before midnight PST, Jan 1.
- Post the demo on X, Bluesky, LinkedIn, or Reddit and tag @flydotio.

## Runtime shape

- Sprite name: `held`.
- Runtime: Node.js with no npm dependencies. Built-in `fetch` for HTTP, JSON
  file store on the Sprite disk for capsule state, files in Box.
- Three modes, one CLI entry:
  - `send-later`: date rule. File in Box, email via Resend on the date.
  - `remember`: file in Box, text in Pinecone, answers from stored text.
    Voice notes go through Deepgram when its connector is available.
  - `settle`: date plus a proof file in Box. Release only when both hold.
- Scheduled release: one Sprite automation runs `held tick` every 5 minutes.
  `tick` evaluates rules with plain code and sends due releases via Resend.
- Landing page: served from the Sprite over HTTP on port 8080 (optional, decide
  on build day). Submission needs the repo and demo links, not a live site.

## Connector notes (from the Fly.io docs and connector catalog)

- Gateway URL: `<base>/<provider>/<connection_id>/<path>`. The gateway knows the
  caller from Sprite identity. No `Authorization` header from the agent.
- `fly sprites connectors find <provider> --json` from inside the Sprite prints
  the gateway URL for that connector.
- Box: OAuth, needs read and write (root_readwrite). Upload max 50 MiB, download
  max 64 MiB per response. No delete or sharing.
- Resend: sends email only, plus status for one email. No inbound mail, no
  contacts, no domains. Needs a verified sending domain (or Resend's test
  sender for own-address testing).
- Pinecone: API key. Send `X-Pinecone-Api-Version: 2026-10` for document index
  operations and inference. Index is created once; the connector does not
  delete indexes.
- Deepgram: API key, prerecorded listen and HTTP speak only. No WebSocket.
  Optional in this build because availability varies by organization.

## Data shapes

Capsule record in `data/capsules.json`:

```json
{
  "id": "cap_...",
  "mode": "send_later",
  "to": "owner@example.com",
  "subject": "Open in 2032",
  "body": "text of the letter",
  "boxFileIds": ["file_id"],
  "rule": { "type": "all", "rules": [{ "type": "on_date", "date": "2032-01-01T00:00:00Z" }] },
  "status": "held",
  "createdAt": "2026-12-26T12:00:00Z",
  "releasedAt": null
}
```

Rule primitives (pure, take facts, return true or false):

- `on_date`: `nowMs >= Date.parse(date)`
- `file_present`: the proof file id is in the Box folder listing
- `all`: every child rule holds

`send-later` uses `on_date`. `settle` uses `all` of `on_date` and
`file_present`. `tick` collects the Box listing first, then calls the pure rule
check. The model is never in this path.

## File map

```
held/agent/
  PLAN.md
  package.json
  bin/held.js            CLI entry (Dec 26)
  src/config.js          env parsed once at startup
  src/clock.js           real clock and fixed demo clock
  src/gateway.js         connector gateway client
  src/rules.js           pure release rules (Dec 26)
  src/store.js           capsule records on disk (Dec 26)
  src/capsules.js        create, open, cancel, edit (Dec 26)
  src/release.js         tick and release via Resend (Dec 26)
  src/providers/         box.js, resend.js, pinecone.js, deepgram.js (Dec 26)
  src/cli.js             command parsing and output (Dec 26)
  src/demo.js            three-beat demo with fixed clock (Dec 26)
  test/                  node:test specs (Dec 26)
```

## Build order (December 26)

1. `config`, `clock`, `gateway` (scaffolded now), `store`, `rules` with tests.
2. `send-later`: upload to Box, record capsule, `held open` denial before the
   date, `held tick` release via Resend.
3. `settle`: proof file condition with the same pure rule code.
4. `remember`: Box file, Pinecone upsert and query, `held ask`, optional
   Deepgram transcript and voice reply.
5. Sprite setup: push code, write runtime config, register automation.
6. Demo script and video. Update the landing page copy and placeholder links
   to match the real build.

## Environment status (December 30, 2026)

- Fly.io login approved for oshosamuel86@gmail.com (org `samuel-osho`).
- Sprite `held` created; URL: https://held-cajky.sprites.app. Node v26.10.0.
- Agent code deployed to `/home/sprite/held-agent`.
- Runtime env file: `/home/sprite/held.env` (mode 0600), sourced by the tick
  automation.
  - Box (`-Xsy4G8Hu-m3rjxxhHbH1Q`): read/write. Folder `held` created on first
    upload. Upload path is `/upload/files/content`; listing and download use
    `/2.0/...` paths.
  - Resend (`bJqq7hMzTslcOyc_2vc-IA`): from `Held <held@blackrail.xyz>`, to
    `oshosamuel86@gmail.com`.
  - Pinecone (`W9E1JLGYrjT3XJZPQEk-tQ`): document index `held` created with
    the 2026-10 schema, namespace `memories`, field `content`.
  - Deepgram (`ldiaJrUAwkYqGm_numUyRg`): listen `nova-3`, voice
    `aura-2-thalia-en`.
- Data dir: `/home/sprite/held-data` (mode 0700), store `capsules.json`, log
  `tick.log`.
- Automation `held-tick`: cron `*/5 * * * *` UTC, runs `held tick`, timeout 2m,
  after `sleep_if_woken`. Enabled.
- Landing page and owner dashboard served from `/home/sprite/site` by the
  `http` service (Node, `bin/held-web.js`, port 8080). Sprite URL auth is
  public. Site: https://held-cajky.sprites.app, dashboard at `/dashboard`.
- Fast releases for short demo waits: the dashboard time field includes
  seconds, the page refreshes every 5 seconds while open, and the web server
  runs `tick` every 10 seconds while awake. The 5-minute `held-tick` cron stays
  as the fallback when the Sprite sleeps.
- Dashboard auth: `HELD_DASHBOARD_PASSWORD` and `HELD_SESSION_SECRET` in
  `/home/sprite/held.env`. The password is not written in this file.
- Dashboard live checks: sign-in sets a Secure HttpOnly SameSite=Strict cookie;
  wrong password returns 401; overview lists both demo capsules; early open
  returns the real denial; create and cancel work; ask returns Pinecone
  matches; remember indexes a new memory; logout clears the cookie.
- Headless Chrome check on the public URL passed: sign-in through the form,
  dashboard render, early open banner, new capsule dialog, ask, remember,
  mobile layout, sign out, with no console or CSP errors.
- Live checks passed on the Sprite:
  - `remember` with text and a file (Box upload, Pinecone index create and
    upsert).
  - `remember` with audio (Deepgram listen, Box upload, Pinecone upsert).
  - `ask` with semantic search and Deepgram voice reply.
  - `send-later`, early `open` denial, due `open`, and `tick` release through
    Resend.
- Demo data in `held-data`: `cap_0a64ffb42243` (send-later, "Open in 2032")
  and `cap_9aa021f7705a` (settle, "The lake bet"), both held until
  2032-01-01. Memories "Grandma soup" and "Voice note" are indexed.

## Hardening pass (December 31)

- Store writes hold a lock file; unique temp files avoid writer clashes.
- Release lock shared by web timer, cron, open, cancel, and edit. A second
  tick returns null and logs no warning.
- `tick` and `open` check dates before calling Box, so future capsules cause no
  Box listing. Settle proof also matches by the original proof file name.
- Every tick writes `tick-status.json`; `tick.log` logs releases and failures
  only and trims at 64 KB. Cron now runs `bin/held-tick.js`.
- Dashboard shows release failures, saves memories with optional file and
  audio note, and has a Forget button on ask sources. CLI adds `forget` and
  `export`.
- Sign out revokes the token in the running server.
- Tests: 121 pass, 0 fail.

## Dashboard checklist (owner actions)

1. Done: Fly.io login approved and Sprite `held` created.
2. Done: Box, Pinecone, Deepgram, and Resend connectors added and granted to
   Sprite `held`.
3. Done: Resend from `Held <held@blackrail.xyz>` to `oshosamuel86@gmail.com`.
4. Done: Pinecone document index `held` created.

## Remaining before submission

- Repo created at https://github.com/maxxexee/held and linked from the page.
  The Code links and Read the code button use the repo URL.
- Demo video recorded and published at
  https://github.com/maxxexee/held/releases/download/demo-v1/held-demo.mp4.
  The Watch the demo button links to it.
- Post the demo on X and tag @flydotio.
- Done: `held-tick` automation now runs `node bin/held-tick.js`, and the web
  and site files are deployed.
