# CLAUDE.md

Project rules for coding assistants (Claude Code reads this file) and for human
contributors.

## What this is

A Gladys Assistant **external integration** for MagicMirror²: it reads and
commands a smart mirror through the HTTP API of the third-party module
MMM-Remote-Control. A Node.js service (Node 22+, ESM, no build step) that runs
in its own sandboxed Docker container and talks to Gladys through
[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js)
(v0.16), its only runtime dependency. Decisions are recorded in `TODO.md`.

## Commands

```bash
npm install
npm test                                  # node --test --test-timeout=60000
node --test test/app.test.js              # one file
npm run lint                              # ESLint
npm run format:check                      # Prettier, as the CI runs it
npm run mutants                           # mutation run (scripts/mutants.json), under memcap
npm run cover                             # regenerates cover.png
npx github:GladysAssistant/integration-store .   # store admission checks
```

The CI (`.github/workflows/ci.yml`) runs `format:check`, `lint` and `test` on
Node 22 and 24, and builds the Docker image.

## Architecture

```
index.js                          SDK wiring only (src/handlers.js registers before connect())
src/handlers.js                   every SDK handler -> MagicMirrorApp (shared with the tests)
src/app.js                        reading loop, commands (grouped), refused key, status, publications
src/mirror.js                     the routes of MMM-Remote-Control (the whole list) and their answers
src/http.js                       one HTTP(S) request, bounded, no redirect followed
src/model.js                      mirror -> Gladys device (pure)
src/identity.js                   which module a switch stands for (marks, numbers)
src/refusal.js                    the 8-bit marks of a refused key
src/store.js                      /data/magicmirror.json (refused-key marks, module numbers and marks)
src/budget.js                     states per minute
src/text.js                       cleaning and cutting of texts
src/i18n.js                       every text the user reads (en, fr)
src/constants.js                  frozen keys, limits, timings
src/config.js                     DEFAULT_CONFIG (mirrors the manifest defaults) + normalization
gladys-assistant-integration.json manifest: config_schema, test button, scene action
docs/en.md, docs/fr.md            user documentation, re-hosted by Gladys (mandatory)
test/                             node --test, fake Gladys, fake mirror, local servers (test/kit/)
scripts/mutants.mjs               mutation run of the guards
.github/scripts/release.mjs       release helpers (manifest bump, changelog), tested in test/
```

## Rules

- **Keys are forever.** The manifest keys (`config_schema`, the button, the
  scene action `show_message` and its fields) and the external ids
  (`src/constants.js`) are never renamed.
- **Routes.** Only those of `ROUTES`. Never one that restarts, stops, updates,
  installs, runs a command or changes the configuration of the mirror.
- **Secrets.** The API key, and the configuration of the other modules (it
  comes with the module list), never go to a log, a status, an error message
  nor `/data`. Tests check it. The only trace of a configuration is a salted
  16-bit mark (`src/identity.js`).
- **A switch never changes module.** When `src/identity.js` cannot tell, the
  command is refused; a number is never given to another module.
- **A refused key** is only a 401 on the module list; it is never sent again by
  itself. An unreadable answer, a 403 or a secondary route is never a refusal.
- **Commands** are sent once. What is shown is what was read back.
- **Certificate.** Never `rejectUnauthorized: false`. No redirect followed.
- **Tests fail, never hang**: every wait is bounded (`within`, `drive`), and
  nothing is armed after `stop()`.
- **The container rootfs is read-only.** Write only under `/data`. Never write
  "encrypted" about a stored value or a field: Gladys keeps the configuration
  in clear in its database.
- **Versions belong to the Release workflow** (Actions → Release), except the
  first one (0.1.0, set by hand). `test/manifest.test.js` checks they agree.
- **Changelog.** Every user-visible change adds a line under `## [Unreleased]`
  in `CHANGELOG.md`. Never write a version heading.
- **Manifest.** Texts are multi-language objects `{ "en": ..., "fr": ... }`.
  `test/manifest.test.js` ties the manifest to the code: change both sides
  together.
- **User-facing text** is bilingual (English and French), kept in sync.
- **Style.** Prettier formats, ESLint catches mistakes. Comments explain why,
  in English. Tests never touch the network beyond 127.0.0.1.
