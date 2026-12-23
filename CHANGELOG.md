# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.1] - 2026-12-23

### Added

- One device for a MagicMirror² with the third-party module MMM-Remote-Control:
  mirror state, screen, brightness, user presence, and one switch per module.
  Modules of the same name are told apart; in doubt, the command is refused.
- Commands of a scene are grouped: every module can be commanded at once.
- Scene action "Show a message on the MagicMirror²" (title, message, duration).
- "Test the connection" button; documentation in English and French.

[Unreleased]: https://github.com/LM1LC3N7/gladys-magicmirror/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/LM1LC3N7/gladys-magicmirror/releases/tag/v0.1.1
