# TODO — MagicMirror² v1

Handoff document: what is done, what was decided, what comes next. Keep it
up to date at the end of every milestone.

## Status

- [x] **Milestone 1 — the mirror and its messages** (2026-12-23): one device
      (state, screen, brightness, presence, one switch per module), test
      button, scene action `show_message`, docs en/fr. Tested with fake
      servers and with a real MagicMirror² 2.38.0 + MMM-Remote-Control 6.3.0
      under Node on a PC (page in a headless browser), never on a mirror.
- [ ] **Milestone 2 — a real mirror** (testers). To check first:
  - the screen command on a Raspberry Pi (Wayland, X11, `customCommand`), its
    duration, and what `/api/monitor` answers there;
  - that the page of a slow Raspberry Pi answers well under 2.9 s (beyond, its
    answer is taken for the stale one MMM-Remote-Control gives without a page);
  - older versions of MMM-Remote-Control (only 6.3.0 was read);
  - which address the mirror sees from the container of Gladys (`ipWhitelist`).
- [ ] **Milestone 3 — first release**: Release workflow, topic, store validator.

## Decisions

- Neighbour module: LM1LC3N7/gladys-trmnl; the HTTP client, the refusal marks
  and the test kit follow the recent modules of the same author.
- MMM-Remote-Control (MIT) was read for its API; no code copied. See
  `THIRD_PARTY_NOTICES.md`.
- Excluded: restart, shutdown, refresh, updates, installation, commands,
  notifications, configuration. `ROUTES` is the whole list; `checkRoute`
  refuses anything else before the network; `test/mirror.test.js` lists them.
- One mirror per integration (the address is one field). A second mirror would
  need another configuration schema.
- External ids of the modules come from their name and rank, not from their
  identifier (`module_3_clock` moves when a module is added before).
- MMM-Remote-Control waits 3 s for the page then answers 200 with old data:
  an answer after 2.9 s counts as "page not open". The presence and the screen
  come from the server side and are not concerned.
- A 401 on the module list is the only refused key. It is kept as two 8-bit
  marks of address + key; 403 is a missing key or the whitelist, never a
  refused key.
- The commands check the page first: the mirror accepts a command with no page
  open and does nothing with it. The screen does not need the page.
- Messages: plain text (`titleType`/`messageType` "text"), 100 and 500
  characters. Refused before sending when `alert` is not in the modules.
- The brightness is `switch/dimmer` (no unit in the core): "%" in its name.
- No `poll_frequency`: the integration reads by itself, one reading at a time.
- Version 0.1.0 in `package.json`, `package-lock.json`, the manifest and the
  `docker_image` tag, set by hand at milestone 1: the one exception to
  "versions belong to the Release workflow".
- Logo: `favicon.svg` of the MagicMirror² repository (MIT), unchanged.
- No `countries`: worldwide. Suggested store keywords: magicmirror, smart
  mirror, miroir connecté, MMM-Remote-Control, raspberry pi.
- `MAGICMIRROR_STATE_FILE` moves the state file for a run outside Docker.
