<div align="center">
  <img src="icon.svg" alt="wiki-brain" width="76" height="76" />
  <h1>wiki-brain</h1>
  <p><b>Compile your documents into a linked, auditable Markdown knowledge base — browse it as a star map, query it with citations.</b></p>
</div>

<div align="center">
  <a href="https://github.com/Real-WangLe/dsh-WikiBrain"><img alt="version" src="https://img.shields.io/badge/version-0.1.2-2ea44f?style=for-the-badge" /></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-3DA639?style=for-the-badge" /></a>
  <img alt="DSH plugin" src="https://img.shields.io/badge/DSH-plugin-4B8BBE?style=for-the-badge" />
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A522.13-339933?style=for-the-badge&logo=node.js&logoColor=white" />
  <a href="https://github.com/Real-WangLe/dsh-WikiBrain/actions/workflows/tests.yml"><img alt="tests" src="https://github.com/Real-WangLe/dsh-WikiBrain/actions/workflows/tests.yml/badge.svg?branch=main" /></a>
</div>

<div align="center">
  <sub><a href="README.md">中文</a> | English</sub>
</div>

<p align="center">
  <img src="docs/screenshots/01-overview.png" alt="Knowledge star map: left rail, 3D graph, cited AI panel" />
</p>
<p align="center"><sub>One screen: left rail · 3D knowledge star map laid out by page links · cited AI Q&amp;A on the right (screenshot: the 351-page example base shipped with the plugin)</sub></p>

---

## What it is

A **plugin for DSH (DeepSeek Harness)**. Point it at a folder of manuals, work orders and maintenance SOPs:
the model **compiles them at write time** into linked Markdown knowledge pages, then keeps them up to date.
Answers read the already-synthesised pages instead of re-slicing raw text on every query.

The idea follows the **LLM Wiki pattern** (Karpathy, Apr 2026) and the **Open Knowledge Format / OKF v0.3**
(Google Cloud, Jun 2026). Three boundaries up front:

- **Knowledge is files, not a black-box index.** Every page is YAML frontmatter + Markdown: git-friendly,
  readable without the tool, openable in Obsidian and similar editors.
- **Traceable and reviewable.** Every claim carries a footnote back to the source; pages show a trust lamp
  (verified / unreviewed / conflicting); when the sources are insufficient the assistant **refuses** instead of inventing.
- **Reuse the host model.** It runs as a plugin on your DSH profile — no API key handling, no local model, no extra service.

## Features

| Capability | What it does |
|---|---|
| Knowledge bases | First run is a "Get started" screen: just a name is enough to create a knowledge base. Settings lists every base under the root — click to switch, create another one, or delete one (double confirmation: type the name; the directory is removed permanently). **A fresh install ships a usable example knowledge base** ("LLM 通用知识库", ~350 compiled pages, seeded into `$DSH_HOME/wiki-brain/` once on install; never overwrites a same-named base; disable with `seedExample: false`); Settings lists every base — switch, create another, or delete one (double confirmation). The "Open offline demo" entry (`?demo=1`) additionally ships 33 front-end demo pages so the UI can be previewed when not signed in or when loading fails |
| Layout | Resize the **Docs / Review / Settings** side panel by dragging its right border (default 372px, shrinking to fit the graph); the right-hand AI panel can also be resized (320–720px). Widths persist locally; double-click a handle to reset. The left navigation rail is fixed |
| Model selection | Settings lists the providers and models configured in DSH; you can pin one **for the current knowledge base** (stored in `.wiki-brain/model.json`) or fall back to the DSH default. Your session default model is never touched |
| Ingest from disk | "Import from this computer…" picks files or a whole folder and copies them into that base's `raw/` (same-name files are skipped, never overwritten) |
| Compilation | Two phases (plan → write page by page): **Preview changes** shows what would be created/updated (a plan, nothing written), then **Write**; content-hash idempotency, zero writes on failure, resumable |
| Batch actions | In **Documents**: select several sources and run **batch preview / batch write** (one file at a time, keeps going on failure, summarised at the end). In **Review**: select-all, batch approval, batch ignore |
| Human review | Only humans write review records; if the body is edited later the content hash no longer matches, so the review expires and the lamp turns yellow |
| Conflict marking | Contradictions between pages are recorded in frontmatter, shown as a red ring plus a side-by-side quote card |
| Cited answers | Retrieve → answer step by step, each step with clickable citations; evidence first, answer second (two-phase SSE); refuses when sources are missing or retrieval is empty. Follow-ups carry the last few Q&A rounds (8–64, default 16, configurable in settings) as background only |
| Star map | 3D / 2D; **layout follows the links between pages** (related pages sit close together — no per-type regions), evenly spread over the sphere with no holes; coloured by page type (case / concept / entity / procedure / overview / source); **density reduction by default** — mutual links collapse into one bright line, one-way weak links are hidden when a ≤2-hop visible path exists; all mutual links are kept and pages with ≥2 original relations keep ≥2 visible edges; use **All relations** in the toolbar for the full set, or select / hover a page to expand all of its relations; clicking a legend chip dims the other types and frames that type in view; label levels, keyboard accessible; pages used as evidence light up while the rest dim |
| Colours & appearance | Three built-in palettes **A / B / C**, switched from the **"Colour" menu** in the toolbar (opens upwards), plus **your own schemes** (up to 6 custom ones). The **colour lab** tunes 8 colours (6 page types + conflict + selection) with live preview and **Save scheme** (replaces the current scheme); built-in schemes can be **reset to default**, custom ones deleted. A separate **type-cohesion slider** (0 = layout purely by links, higher = same-type pages cluster more) is stored per knowledge base |
| Page detail | Sanitised Markdown (DOMPurify allow-list), out/in links, footnote provenance, history + line diff, rollback, retire, delete/restore |
| Review queue | Click an item to read its body in the **document panel** on the right and mark it reviewed right there (the reviewer name is asked once, then one click is enough); the row-level **Review** button also verifies directly. Batch review / batch ignore **skip pages with page conflicts by default** and say so. **Deep check** samples by page type, only suggests fixes, and can copy a ready-to-paste fix instruction for an Agent |
| Health checks | Conflicts, stale pages, orphans, dead links, unreviewed pages — surfaced in a review queue |
| File watching | External edits trigger a debounced rebuild; falls back to polling when watching is unavailable |
| Agent tools | `wiki_status`, `wiki_search`, `wiki_read`, `wiki_ask`, `wiki_ingest`, `wiki_lint` — usable directly from a chat |

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/02-ask.png" alt="Cited AI answer" /></td>
    <td width="50%"><img src="docs/screenshots/03-detail.png" alt="Page detail" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Cited answers: evidence first (click to jump back), then steps — copyable as Markdown</sub></td>
    <td align="center"><sub>Page detail: body, type &amp; trust state, tags, out/in links, review and history</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/04-import.png" alt="Documents panel: import files or a folder into raw/" /></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub>Documents panel: "Import files / Import folder" copies documents into that base's <code>raw/</code> (same names skipped); preview only plans, writing persists</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/05-settings.png" alt="Settings: bases, model, cohesion" /></td>
    <td width="50%"><img src="docs/screenshots/06-palette.png" alt="Palette menu: A / B / C and a new scheme" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Settings: switch/create/delete bases, pick a model for this base, type-cohesion slider</sub></td>
    <td align="center"><sub>Colours: switch A / B / C in the drop-up menu, create your own scheme, live-tune in the colour lab</sub></td>
  </tr>
</table>

## Install

Requirements: **Node ≥ 22.13**, **DSH ≥ 0.2.1-rc.5**, and a profile that can run `dsh web` (usually `web`).
The plugin reuses the model already configured in that profile, so **no key is needed here**.

> Repository: **https://github.com/Real-WangLe/dsh-WikiBrain** (repo name `dsh-WikiBrain`; the plugin
> package name is `@dsh-external/wiki-brain` — the two differ on purpose).
> The plugin is **not published to npm**; install it from the GitHub repository (or a local folder).

### Option 1 — install from GitHub (recommended)

```bash
dsh plugin --profile web add github:Real-WangLe/dsh-WikiBrain
```

Then **restart `dsh web`** and open "知识星图" (Knowledge Star Map) from the sidebar.
The prebuilt `web/app.js` ships with the repository, so nothing needs to be built locally.

### Option 2 — clone the source and install from a local folder

```bash
git clone https://github.com/Real-WangLe/dsh-WikiBrain.git
cd dsh-WikiBrain
npm install                      # includes devDependencies (tests / rebuilds); runtime only: npm install --omit=dev

dsh plugin --profile web add link:"$PWD"
# restart dsh web
```

> After editing the front end (`web/src/`), run `npm run build:web` to regenerate `web/app.js`.

### First run

Click **Knowledge Star Map** in the sidebar — the plugin ships a ready-made example knowledge base,
**LLM 通用知识库** (roughly 350 pages covering all six page types), already compiled. Browse the star map,
open any page, and ask cited questions right away; no import step is needed.

It is a **real knowledge base**, not a demo shell: you can edit pages, review them, flag conflicts, retire or
delete them, and keep importing your own documents on top. Seeding rules: copied once on first install
(an existing base with the same name is **never overwritten**); if you delete it, it will not come back;
disable it with `seedExample: false`; create a fresh empty base from Settings any time.

To build your own from scratch:

1. **Create a knowledge base** — just a name;
2. open **Documents** and use **Import from this computer…** (same names are skipped);
3. click **Preview**, then **Write**.

Knowledge bases live in `$DSH_HOME/wiki-brain/<name>/` by default; several can coexist under one root.

> The sidebar entry opens the star map **in a new browser tab** (it falls back to a full-page overlay inside DSH when the popup is blocked); both views are the same app.

## Configuration (optional)

Works out of the box. To change it, override by `id` in the profile's `cordis.patch.yml`:

```yaml
- id: wiki-brain
  config:
    root: /path/to/kb-root        # default: $DSH_HOME/wiki-brain
    kb: my-kb                     # default: first base under root
    askMaxTokens: 3200
    seedExample: true             # seed the bundled example KB on first install; false = start empty
    seedKb: LLM通用知识库          # directory name of the seeded base
    seedDir: null                 # assets dir; null = the package's assets/llm-kb
    ingestMaxTokens: null         # compile output cap; null = follow the DSH model config (default)
    askTimeoutMs: 120000
    ingestTimeoutMs: 300000
    concurrency: 3                # same page serial, up to 3 pages in parallel (set 1 to leave room for chat)
    git: false                    # true = git-commit the knowledge base after every write
```

## Knowledge base format

```
<root>/<name>/
├── index.md              # OKF root index: okf_version / title / description (the old domain vocabulary is retired)
├── raw/                  # source documents (md/txt/csv/json/log/docx/xlsx/pdf/images)
├── source/ entity/ concept/ procedure/ case/ overview/   # knowledge pages
├── log.md                # compilation log
├── AGENTS.md             # knowledge base conventions (read before writing pages)
└── .wiki-brain/          # manifest (hash idempotency), graph.json (coordinates), search.sqlite (index),
                           # settings.json / cohesion.json / model.json, history (snapshots),
                           # trash (restorable deletes), staging, ask-sessions.json
```

- Claims use footnotes `[^source-id]` pointing at `sources[].id`; `sources[].resource` points into `raw/`.
- Trust fields: `generated`, `verified` (humans only), `x-wiki-brain-content-hash`, `x-wiki-brain-conflicts`.
- Designed for roughly **100 documents / 500 pages**; beyond that retrieval degrades and the UI warns.

## Development

```bash
npm install
npm run build:web        # esbuild: web/src → web/app.js (the built bundle is committed)
npm test                 # unit tests (node:test, 582)
npm run e2e              # headless Chrome + fixture API (fake API / fake model), 41 user flows (needs Chrome)
node test/e2e/real.mjs   # real-stack e2e: real host + real API (only the LLM is faked); needs a sample base at examples/
npm run eval             # prompt evaluation (5 suites / 60 cases; set WIKI_BRAIN_EVAL_BASE_URL for the endpoint)
```

Status (2026-12-18, self-tested locally): unit **582/582**, fixture e2e **41/41**, real-stack e2e **10/10**, **mock eval 60/60**.
GitHub Actions (`.github/workflows/tests.yml`) runs the unit tests on push / PR; the badge reflects the real status.
(The real-stack e2e flows and the example-base check need a sample knowledge base as input — drop one into
`examples/sample-kb` to run them.)

> The e2e suites need Chrome on the machine (default `/usr/bin/google-chrome`; override with `CHROME_PATH`,
> e.g. `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` on macOS). Unit tests need no browser.

## Known limitations

- Single user, local, loopback only — no permissions or collaboration.
- Keyword retrieval (FTS5 trigram + one-hop graph expansion), not vector search.
- No OCR for scanned PDFs, no drop-a-folder auto-compile, no mobile layout.
- Import is a **copy**: same-name files are skipped (never overwritten); 20 MB per file.
- Palettes: 3 built-in + up to 6 custom schemes; the colour lab targets desktop and is not tuned for mobile.

## Layout

```
lib/                host side: plugin wiring (index.js), browser half (client.js), host modules (lib/host/*)
web/                star map front end (index.html + styles.css + src/*.js + prebuilt app.js)
locale/             plugin name / description i18n
scripts/            build the front end, generate parse fixtures
test/               unit tests + fixture-API e2e (headless Chrome)
evals/              prompt evaluation suites and baseline
docs/screenshots/   UI screenshots used by the README
```

The plugin **ships a real, usable example knowledge base** (`assets/llm-kb`, seeded into
`$DSH_HOME/wiki-brain/` on install): browse and ask questions immediately, no import required. It is seeded
once, never overwrites a same-named base, and can be disabled with `seedExample: false`.
Separately, `?demo=1` is a pure-front-end **offline demo** (33 pages, zero backend calls) for previewing the UI.

## License and credits

Released under the **MIT** license — see [LICENSE](LICENSE).

Built on top of these open-source packages (versions in `package.json`):
`yaml` (ISC), `d3-force-3d` (MIT), `pdfjs-dist` (Apache-2.0), `mammoth` (BSD-2-Clause),
`xlsx` (Apache-2.0), `turndown` / `turndown-plugin-gfm` (MIT), `three` (MIT),
`3d-force-graph` (MIT), `marked` (MIT), `dompurify` (MPL-2.0 or Apache-2.0),
`esbuild` (MIT), `puppeteer-core` (Apache-2.0, tests and screenshots only).

**Original work**: the knowledge compilation pipeline, the trust/conflict model, and the star-map front end.
Third-party code bundled into `web/app.js` and its licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
The knowledge base shown in the screenshots is self-made sample data from public AI topics (LLMs, agents, RAG);
that sample library is not part of this repository or the published package — a fresh install starts from the
"Get started" screen with an empty knowledge base. The built-in "offline demo" (`?demo=1`, 33 demo pages) only
previews the UI and never writes into a knowledge base.

---

<div align="center">
  <sub>Made for people who fix things.</sub>
</div>
