# UI atlas

Every screen of WirkSam, on a desktop and on a phone, frozen from the running app and laid out side
by side on one canvas. Use it to look at the product as a whole, to compare before and after, and to
draft a change next to the original.

Nothing is redrawn. Playwright opens the real app with made-up data, brings each screen into its
state, and freezes the page: markup with its form state, the stylesheets, the pictures. The frozen
page renders like the original and its text and boxes stay editable.

```bash
just ui-atlas                      # all screens, German, desktop and phone
just ui-atlas --lang en home shift # only some, in English
just ui-atlas --name before        # a set to compare with later
just ui-atlas-canvas               # the canvas files from sets "now" and "before"
```

The first command starts an isolated copy of the app (`stack.mjs`: ports 47310 and 47311, database
`wirksam_atlas` in the dev Postgres) and stops it again. Mail goes nowhere. Your `just dev` data is
not touched.

## Files

| Path | What it is |
| --- | --- |
| `engine/` | Knows nothing about WirkSam: freezes screens (`capture.mjs`, `snapshot.mjs`) and builds a canvas (`canvas.mjs`) |
| `atlas.config.mjs` | What the engine needs to know about this app: address, devices, signing in, what to leave out |
| `screens/index.mjs` | The screens. `flows.mjs`: the journeys on the map. `pages.mjs`: the canvas pages |
| `world.mjs` | The made-up people and event behind the screens |
| `stack.mjs` | The isolated app |
| `review.json` | Optional and not in git: the last walkthrough, with views looked at, findings, what was done |
| `.out/` | Captured sets and canvas files, not committed |

To use it for another app, keep `engine/` and write the other files anew.

## Adding a screen

Add an entry to `screens/index.mjs` (its header explains the fields), then run
`just ui-atlas <id>` and look at `.out/now/screens/<id>/shot.png`. The log names every request that
failed while the screen loaded.

## The atlas format

`.out/<name>/` is a folder any viewer can show without knowing the app or the canvas:

```
atlas.json                 the index
screens/<id>/shot.png      the browser's own screenshot
screens/<id>/page.html     the frozen page on its own, for an <iframe>
screens/<id>/body.html     only its markup; pictures are written as asset:<file>
assets/                    stylesheets and pictures, named by content
```

`atlas.json`:

```jsonc
{
  "format": "ui-atlas/1",
  "app": "WirkSam", "commit": "44cb7f9", "capturedAt": "…", "locale": "de-DE",
  "devices": { "desktop": { "width": 1440, "height": 900 }, "phone": { … } },
  "pages": [{ "id": "volunteer", "name": "Volunteers", "blurb": "…" }],
  "screens": [{
    "id": "home--phone", "screen": "home", "device": "phone", "theme": "light",
    "page": "volunteer", "group": "Every day", "title": "Home",
    "as": "volunteer", "route": "home", "path": "/app/home",
    "width": 390, "height": 2140,
    "shot": "screens/home--phone/shot.png", "html": "…/page.html", "body": "…/body.html",
    "styles": ["assets/….css"],
    "frame": { "lang": "de", "html": { "class": "…" }, "body": { "class": "…" } },
    "problems": []
  }]
}
```

Files are named by content, so two sets share what did not change. A breaking change to the format
raises the number in `format`.

## Updating the canvas on claude.ai

There is no token for claude.ai in this repository, so publishing is a step for Claude:

1. `just ui-atlas`, then save the live canvas's `project/canvas.json` as
   `.out/canvas/live-canvas.json` and run `just ui-atlas-canvas`. The build rewrites its own pages
   and carries over "Drafts" and everything else people added.
2. Publish the `files` of `.out/canvas/publish.json` in patch mode, at most 256 a call,
   `project/canvas.json` last, and remove what `remove` lists.

Before-and-after pairs and the marks on the map come from `review.json` (`canvas`).
