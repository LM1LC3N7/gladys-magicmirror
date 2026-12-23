# MagicMirror² for Gladys Assistant

A [Gladys Assistant](https://gladysassistant.com) external integration for
[MagicMirror²](https://magicmirror.builders), the open source smart mirror: screen, brightness, presence,
visibility of each module, and messages shown from your scenes.

It needs the **third-party module [MMM-Remote-Control](https://github.com/Jopyth/MMM-Remote-Control)** on the
mirror: MagicMirror² alone has no API to control it.

Unofficial. It has **never been tested on a real mirror** (Raspberry Pi and screen): only against fake servers and
a MagicMirror² 2.38.0 with MMM-Remote-Control 6.3.0 running on a PC, its page in a browser without a screen.

- User guide: [English](docs/en.md), [français](docs/fr.md).
- Changes: [CHANGELOG.md](CHANGELOG.md). Decisions and next steps: [TODO.md](TODO.md). Rules for
  contributors: [CLAUDE.md](CLAUDE.md).

## How it works

- One device: a text "Mirror state", three commands (screen, brightness, user presence) and one switch per module
  that has a position on the mirror.
- Local HTTP(S) requests to the API of MMM-Remote-Control, every minute by default. The key, when there is one,
  leaves only in the `Authorization` header, to the address typed; no redirect is followed.
- A command checks first that the page of the mirror is alive, is sent once, and what is shown afterwards is what
  the mirror gives when read again. Nothing uncertain is sent again. The commands of a scene share the check and the
  reading, each with its own result.
- Modules of the same name are told apart by their title, position and configuration; in doubt, the command is
  refused.
- Nine routes are used, listed in `src/mirror.js`. Restart, shutdown, updates, installation, commands and
  configuration are not among them, and any other path is refused before the network.

## Development

```bash
npm install
npm test               # node --test (fake Gladys, fake mirror, local servers)
npm run lint && npm run format:check
npm run mutants        # mutation run of the guards (scripts/mutants.json), under memcap
npm run cover          # regenerates the drawing of cover.png (without the logo)
```

## License

Apache-2.0 (see [LICENSE](LICENSE)); third-party notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

MagicMirror² and its logo belong to the MagicMirror² project (Michael Teeuw and contributors). This integration is
unofficial and is not affiliated with, endorsed or sponsored by the MagicMirror² project nor by the authors of
MMM-Remote-Control.
