# AGENTS.md

Notes for coding agents working on this repository. What the extension
does is in README.md.

## Layout

- `herdr-indicator@tekiomo.github.io/` is the extension itself (ESM, for
  GNOME Shell 50).
  - `extension.js`: the top bar button, the menu, reading `hc events`,
    and switching Herdr to an agent.
  - `lib/model.js`: turns the terminal list into what the menu shows.
    It imports nothing from GNOME, so it can be tested with plain `gjs`.
- `tests/model.test.js`: tests for `lib/model.js`.
- `tools/sheep-icon.py`: generates the two icons in `icons/`.
- `docs/screenshot.png`: the screenshot in the README.

## Checks

```sh
make test                                   # gjs tests for lib/model.js
node --check --input-type=module < herdr-indicator@tekiomo.github.io/extension.js
```

`extension.js` cannot run outside GNOME Shell. On Wayland, GNOME Shell
loads an extension's code only at login, so changes are seen only after
logging out and back in (or in a nested shell; see the README). Say so
when reporting a change instead of claiming it works.

## Herdr facts the code relies on

- The first line of `hc events` is a snapshot of every terminal:
  `{"channel", "seq", "terminals": [...]}`. Later lines are change events.
  Each terminal has `status` (`{app, state, msg}`, or `null` for shells),
  `turn`, `state` (`live` / `finished`) and `labels`.
- herdr-core keeps an agent `done` after it has been looked at. Herdr
  records the turn it was seen at in the `herdr.seen` label and shows the
  agent as `idle` when `herdr.seen >= turn`; `lib/model.js` does the same.
  `hc ls` has no labels, so it cannot tell these apart; use `hc events`.
- The menu label is the `where` label (`space / tab`), falling back to the
  last part of `cwd`, then the address.
- `herdr-app do agent.focus --terminal <address>` prints `{"ok":true}` on
  success; for an unknown terminal it exits 1 with a JSON error on stdout.
- The Herdr window's WM class is `herdr-app`.

## Things to keep

- Symbolic icons are recolored by their fill, so every shape in the icons
  is a filled outline, not a stroke. Change the icons by editing
  `tools/sheep-icon.py` and regenerating both files (the commands are at
  the top of the script); don't edit the SVGs by hand.
- The top bar and the menu use the theme's default colors. The only colors
  of its own are the dot's: red for blocked, blue for done (`stylesheet.css`).
- The menu is not rebuilt while it is open; it is rebuilt when it closes.
- `make uninstall` only unlinks a `make link` install:
  `gnome-extensions uninstall` would delete the folder's contents, which
  through the link are this repository's files.
- Screenshots must not show real Herdr space or tab names, or other apps'
  icons; replace them with made-up ones.

## Style

- Code comments, the README and commit messages are in English.
- Commit messages use Conventional Commits (`feat:`, `fix:`, `docs:` ...),
  with a body that says what changed and why.
