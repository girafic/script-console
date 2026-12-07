# Script Console for Penpot

A plugin with a code editor: write JavaScript or TypeScript against the
Penpot plugin API and run it on the open file. No AI, no tokens.

Scripts written for the Penpot MCP's `execute_code` tool run here unchanged:
the console gives them the same globals and runs them the same way. A batch
change that once took an AI session is a script you can keep, rerun and share.

![Script Console for Penpot](docs/cover.png)

## What it does

<p>
  <img src="docs/script-console-light.png" width="32%" alt="A script that hid boards, with its output">
  <img src="docs/script-console-menu.png" width="32%" alt="The menu: saved scripts and examples">
  <img src="docs/script-console-dark.png" width="32%" alt="The same in Penpot's dark theme">
</p>

- **Code templates**: type `forsel`, `forpages`, `forfind`, `param`,
  `confirm`, `onsel`, `worker`, `window` … and press ⇥ for ready-made code.
- **Editor**: Monaco, with autocompletion and hover docs for the whole
  plugin API (`@penpot/plugin-types`) and for `penpotUtils`. JavaScript or
  TypeScript; TypeScript is checked in the editor and runs as JavaScript.
- **Run and Stop**: ⌘↩ (Ctrl+↩ on Windows and Linux) or the Run button.
  While a script runs, the button turns into **Stop** (⌘. / Ctrl+.). A script
  that waits (`await`, timers) stops at once, and its timers are cleared. A
  loop that never pauses freezes Penpot and cannot even receive Stop, so every
  loop is checked: a script that runs **10 s without a pause** is stopped,
  and the error points at the loop. Change the limit per script with a line
  `// @timeout 60` (seconds) or `// @timeout off`.
- **Run a part (⌘⇧↩)**: runs only the selected code, or the line with the
  cursor, on its own (also in the editor's context menu). Its output,
  values and errors point at the right lines of the script.
- **One run, one undo step**: ⌘Z in Penpot takes back everything a run
  changed, on every page it touched, also when the script failed or was
  stopped half-way. (Penpot closes such a step after 20 s, so a longer run
  ends up as several steps.)
- **What a run changed**: after each run the output lists the layers it
  changed (with each property: `x 0 → 40`, `fills #ff0000 → #00aa66`),
  created and deleted; click one to select it in Penpot, or *Select* for
  all. Files with more than 4,000 layers are compared on the open page
  only, or not at all. Switch it off in the settings. (The plugin API
  cannot undo, so there is no dry run; one ⌘Z in Penpot takes a run back.)
- **Saved?** On Penpot 2.20 and later the status line says when Penpot has
  saved what a run changed (*saving…*, then *saved*), and the next run
  waits for that. If Penpot could not save, or its server refused the
  changes and Penpot undid them, the output says so.
- **Across files**: on Penpot 2.20 and later, installed as a global plugin
  (see [Across files](#across-files-penpot-220)), Script Console is a global
  plugin. It stays open when you go to the dashboard or open another file
  (your scripts, `storage` and the history stay too), and scripts get
  `penpotMgmt` to find, open, create and move teams' projects and files. A
  script can open one file after another and work in each (the *every file
  of a project* example). In the dashboard the console says that no file is
  open; `penpot.currentPage` and the layers need one.
  - **The open file** shows next to the script's name; click it, or press
    ⌘P, to find another file in all your teams (by its name, project or
    team) and open it with ↩.
  - **Run in several files** (⋯ menu): tick files, or whole projects, and
    the script in the editor runs in each in turn: the file opens, the
    script runs, Penpot saves, the next one opens; then the file you were
    in opens again. The output has a heading per file with its console
    lines and its result; a file where the script fails does not stop the
    others, and the error says which one it was. Stop ends the round.
- **History**: the last 20 runs of the session with their output; *Open its
  code* puts the code that ran back in the editor.
- **Earlier versions** (⋯ menu): each ⌘S that changes a saved script keeps
  the one before (up to 20). See what changed since one of them, side by
  side with the editor, and go back to it.
- **Community scripts** (☰ › Community): scripts others shared in the
  [community folder](community/) of this repository. Read one, open it, or
  keep it in My scripts; share yours with a pull request.
- **Output**: the captured `console.log`/`info`/`warn`/`error` lines (with
  `group`, `time`, `count`, `table`), shown while the script still runs, then
  the return value as a foldable tree, or as a **table** when it is rows (an
  array or object of objects): click a heading to sort, save it as CSV or
  JSON. `console.table` shows a table too. Each logged value also shows **next to
  the line that wrote it** in the editor (×N when a loop wrote it N times;
  hover for the last ones). Switch that off in the ⋯ menu.
  Penpot objects (shapes, pages, components) show as `board "Name"`; click
  a layer there to select it in Penpot. Errors
  show their message and the line in your script; click it to jump there.
  Syntax errors are marked before anything runs. *Copy result* copies the
  value as JSON.
- **Console line** (under the output): type a line of JavaScript and
  press ↩. It runs on its own, the editor stays as it is, and its last
  expression is the result (`selection().map(s => s.name)`), shown under
  what ran before, as in a browser's console. What a line declares stays
  for the next ones (`const s = selection()`, then `s.length`), and `_` is
  what the last run returned. It suggests as the editor does (`penpot.`),
  plus the names earlier lines declared; ↩ on a word typed halfway
  completes it first. ⇧↩ starts a new line; ↑ and ↓ bring back earlier
  lines (kept in this browser); Esc clears it. As in a browser's console,
  `$0` is the selected layer and `$1` … `$4` the ones selected before it,
  and `copy(value)` puts a value on the clipboard.
- **My scripts**: save scripts by name (⌘S), start a new one with **+**.
  A name like `Brand / Swap colours` files the script in a folder *Brand*;
  the comment a script starts with is its description (a tooltip in the
  menu, and ⌘K searches it). They
  live in the plugin's `penpot.localStorage`, per user, across files. The
  editor also keeps your last draft when you close the plugin. Before
  unsaved changes are thrown away, the panel asks first.
- **Scripts in the file**: a script can also live in the Penpot file itself
  (⋯ › *Save a copy in this file*). Everyone who opens the file finds it in
  the menu under *In this file*, and an AI agent working through the Penpot
  MCP can leave scripts there for you (see below).
- **TypeScript on its own**: a script in JavaScript mode that only parses as
  TypeScript (type annotations, interfaces) switches to TS when you run it.
- **Live scripts**: `on("selection", layers => …)` calls a handler on
  every new selection in Penpot (also on page changes, a layer's changes,
  saves). A script that still listens when its code is done keeps running
  (*Listening*) until you press Stop; `console.clear()` in the handler
  starts the output afresh, so it works as a small live inspector.
- **Favourites**: ☆ next to a script in the menu (or *Add to the
  favourites* in ⋯) makes it a favourite: it then comes first, in a
  section of its own, at the top of the menu and of ⌘K. Drag them there
  into the order you like (or ⌥↑ ⌥↓ on one).
- **Run a script (⌘K)**: find any script by name (yours, the file's, the
  examples) and run it with ↩; ⇧↩ only opens it.
- **Open a file (⌘P)**, on Penpot 2.20 and later: find any file of your
  teams by its name, project or team and open it with ↩. (Before 2.20, ⌘P
  is the same as ⌘K.)
- **Settings for a script**: `param("Keep boards named", /^v6/)` shows a
  field above the editor (a checkbox, number, colour, list, pattern or
  text) and returns what it holds when the script runs. Change a script's
  settings without touching its code; the panel keeps them per script.
- **Share** (the ⋯ menu): *Copy share link* gives a link that carries the
  script itself (nothing is uploaded); *Copy as Markdown* adds the code for
  a forum post. Links longer than 8,000 characters travel badly: the panel
  says so and suggests a gist, and the Markdown then holds only the code. *Import from URL…* opens a share link, a gist, a GitHub file
  or any `.js`/`.ts` address in the editor, unsaved, so you read it first.
  A share link opened in a browser shows the script too.
- **Import and export** (the ⋯ menu): export the open script as a `.js` or
  `.ts` file, or all scripts as a zip of such files; import `.js`/`.ts` files
  or such a zip. Imports never overwrite: a name that is taken gets
  "(imported)", and files that are already there are skipped.
- **Menu (☰, ⌃M)**: your scripts, the examples and the API reference.
  Hover an entry for ▶ to run it at once. With *Keep the menu open next to
  the editor* in the settings it stays as a column on the left, also after
  you pick a script; ☰ still hides it. Drag its right edge (or use ← → on
  it) to make it wider or narrower; the width is kept.
- **Examples**, 169 in eight groups:
  - *Introduction*: a tour of the console and its shortcuts.
  - *Penpot* (74): check the design (colours from no library; colours,
    radii, gaps and paddings that match a design token but don't use it;
    off-grid values; text without a library typography, with the nearest
    one; default layer names) in a window that selects what it found, links
    matching colours, applies the tokens and the nearest typography, and
    snaps layers onto the grid, all at once or one by one; check
    accessibility (text contrast against what lies behind it, targets
    smaller than 24, 44 or 48 px, text that is too small); check the
    prototype (interactions that lead to a board that is gone or hidden,
    flows that start there, boards nobody reaches); a map of the
    prototype on a page of its own (a picture of each board, a labelled
    arrow for each link); screens from an outline ("Welcome -> Sign up,
    Log in; …"): a board per screen, buttons that lead to the others in
    view mode, and a flow; export the design tokens as CSS or SCSS
    variables, Tailwind (3 or 4) or DTCG JSON, with references kept, and
    import them back (DTCG, Tokens Studio with several sets, CSS
    variables or Tailwind 4's @theme); a
    board as HTML, CSS and a React component, with a live preview and a
    zip; the design system written down as DESIGN.md (colours, typographies,
    tokens and components with how often they are used, and what the pages
    use without them), for developers and AI coding tools; a colour scale
    from 50 to 950 out of one colour, in OKLCH, with its contrast against
    white and black, as library colours or tokens; make tokens from the
    colours, radii and spacing a page uses (alike colours merged, names to
    edit, applied to the layers); make library
    typographies from the text styles in use (named Heading, Body, Small…,
    applied to the texts); a type scale from a base size and a ratio, as
    typographies, font size tokens and a board that shows them; variants
    of a component for every combination of its properties (Size × State
    …) in a grid, with a first look for Hover, Pressed, Focus and
    Disabled; try font pairs on your own words and apply one;
    replace a font in the whole file (every page, words in mixed texts, the
    library's typographies; each weight to the nearest one of the new font);
    list what the library has that nothing in the file uses (colours,
    typographies, components, tokens) and remove it; clean up layers
    (groups with one layer, empty boards, masks that cut nothing, layers
    nobody can see); replace colours everywhere (fills, strokes, shadows,
    gradients, coloured words) or link them to library colours; give layers
    the style of another (fill, stroke, corners, shadows, text style, flex
    layout, with their tokens); a style guide board from the library and
    the tokens (colours with their hex values, colour tokens, typographies
    as samples, spacing and radii, one copy of each component) in flex
    layouts; a board at several widths side by side; a
    dark mode copy of a board; a board in every token theme (Light and
    Dark, brands, every combination) as pictures side by side; notes for
    handoff on a board (sizes, colours with their token or library name,
    distances to neighbours and edges, text styles) in a group you can
    hide; a contents board with a picture of every board, each a link in
    view mode; compare two layers pixel by pixel (two versions, or a design
    and a screenshot of the built app) with the differences in red; where
    each component is used, and swap one for another; fill a template from
    a CSV table (texts, pictures, colours); turn a wireframe into library
    components by layer names; create shapes; rename the selection; list or hide boards
    from view mode on every page; find component copies whose main is
    missing (e.g. after a library was unlinked); select images; zoom; tidy
    text layers; show how layers are built; list design tokens; count layers
    by type (TypeScript); make a component; align and distribute; swap a
    colour; list fonts; flex layout; export a preview; delete hidden layers;
    show and unlock everything; remove empty boards and groups; round to
    whole pixels; save the page's colours to the library; repeat a layer in
    a grid; a file overview (versions, libraries, who is here); save a
    version (after Penpot has saved everything); find and open a file in
    all your teams; do something in every file of a project (count the
    layers, list the fonts, find a text, or your own code), back in the
    file you started in; search every file of a project for a text, a
    layer name, a component or a colour, with a click on a find opening
    its file and selecting it, and the list as Markdown with links; a new
    project from an outline (its files with their pages and a cover board,
    and a library file shared with the team, with a first set of colours
    and type styles, connected to the other files); a report on a team's
    projects and files (what is inside each, as a table, CSV or HTML);
    replace a text or a colour in every file of a project (counted
    first); connect a library to every file of a project; keep a project
    as it is (a named version in every file, a copy, or both); deleted
    files and projects brought back; the contents of a file as Markdown
    with links to every page and board; list the comments on a page; the comments as a
    report for a ticket or a review (Markdown and HTML, a picture of each
    spot with its pin and a link to its board); comment on the selected
    layers;
    watch the selection live; keep icon components in step with a folder
    of SVG files (new ones become components, changed ones get the new
    artwork and their copies follow; a fingerprint per icon tells what
    changed); bring Excalidraw into Penpot: a drawing as a board, a library
    (.excalidrawlib, e.g. the wireframing kits on libraries.excalidraw.com)
    as one component per item, with colours, dashed lines, opacity and
    fonts (Excalidraw's handwriting becomes Architects Daughter), or in
    greys as a plain wireframe; HTML and CSS into layers (pasted or from a
    file, laid out by the browser at the width you set: boxes with their
    colours, gradients, borders, corners and shadows, text in the nearest
    font Penpot has, inline SVG, flex boxes as flex layouts); Markdown into
    text layers (headings, paragraphs, lists, quotes, code, with bold,
    italic and links, in the library's typographies where it has them);
    a phone's or tablet's status bar, notch or Dynamic Island and home
    indicator over boards of a device's size, with the unsafe areas tinted.
  - *Basics* (15): timers and Stop, `storage`, the console, a loop that
    never ends, shapes in one call, `find`/`visit`, animation with easing,
    the data helpers, timeouts and cancelling, errors and `assert`,
    `Promise.all`, `Intl`, regular expressions, TypeScript types,
    generators.
  - *Input* (9): `confirm` and `prompt`, asking until the answer fits,
    sliders (one, two, one that rebuilds a pattern), picking from a list, a
    form and buttons in a window, settings with `param()`.
  - *HTTP* (12): fetch and send JSON, images from the web
    (`penpot.uploadMediaUrl`), cards from JSON data, live weather into a text
    layer, Penpot releases from GitHub, `fetch` versus `fetchJson`, icons
    from Iconify, avatars, a Wikipedia summary, photos into the selection,
    an API that needs your own token (GitHub).
  - *Images* (27), all in the browser: export the selection or every board
    as PNG, JPEG or WebP (scale and quality), SVG (optimised with SVGO,
    text as paths if you like) or PDF (all in one), several files as a zip;
    optimise an SVG in a window with every SVGO setting, text as paths, a
    preview and the sizes (like SVGOMG), then insert it into Penpot or save
    it; trace a picture into vector shapes with
    [openvector](https://github.com/Microck/openvector) (AGPL-3.0, as
    WebAssembly from jsDelivr), or redraw it as an editable SVG with
    [Unlimited-SVG](https://huggingface.co/baidu/Unlimited-SVG) (MIT, an AI
    model on WebGPU; it downloads about 2.5 GB once); remove the background with an AI
    model (ormbg, Apache-2.0; it downloads about 45 MB once and uploads
    nothing) or, for a plain background, with no download at all;
    brightness, contrast and saturation; duotone, sepia, invert and
    posterize; blur, sharpen and pixelate; trim transparent edges; compress
    to WebP or JPEG; a colour palette from a picture; a sticker outline;
    the design as people with colour blindness see it (red-, green- and
    blue-blind, no colour), side by side; pictures stored much larger than
    they are shown, made smaller (each or all at once); a font made from
    boards, one glyph per board, named by its character or as icons from
    U+E000, as an OTF with CSS and a preview (built with
    [opentype.js](https://github.com/opentypejs/opentype.js), MIT), a
    template of boards with guide lines to draw one in, and the other way
    round: a font's glyphs as boards with editable paths (read with
    [fontkit](https://github.com/foliojs/fontkit), MIT), to change and make
    into a font again; icons for code as optimised SVGs, a sprite and
    React components (one colour becomes `currentColor`); app icons and
    favicons from one board (favicon.ico, Apple, iOS, PWA with a manifest,
    Android); a board in a phone or browser window on a background, as a
    picture for slides or a post; boards in a three-quarter view, side by
    side or stacked, as a picture; icon boards on keylines (circle, square,
    rectangles, live area, a pixel grid) that the icons export leaves out;
    backgrounds drawn as pictures (mesh gradients, aurora, grain, dot and
    line grids); halftone, dithering and ASCII art (as a text layer); a
    photo's background blurred by how far away things are, its depth map,
    or haze in the distance (an AI depth model, Depth Anything V2,
    Apache-2.0, about 27 MB once; nothing is uploaded); the text in a
    picture as text layers, line by line or by paragraph, where it was
    (Tesseract, Apache-2.0, in the browser; English, German, French,
    Spanish, Italian).
  - *Workers* (9): worker basics, npm libraries in a worker, a colour chart
    with D3, a window to find layers, a QR code, a greyscale copy of an
    image (OffscreenCanvas), a Mandelbrot picture, Voronoi cells, fuzzy
    search over layer names.
  - *Misc* (22): Poisson-disc scatter, sunflower spiral, arrange the
    selection in a grid, random colours, sort layers by name, find and
    replace in text layers, check text contrast (WCAG), pseudo-translate
    texts (accents, about 35 % longer, brackets, and back) to see where a
    translation would break the layout; the texts out as CSV or JSON for a
    translation and the translations back, into copies of the boards, or
    translated in the browser by an AI model (Opus-MT, CC-BY 4.0, about
    110 MB per language pair once; nothing is sent anywhere); check
    the spelling (English or German, in the browser with nspell and
    Hunspell dictionaries, with suggestions to click); a chart from a table
    (bars, bars on their side, lines or a donut, as layers you can edit, in
    the colours of the tokens); a Lorem ipsum generator (Latin,
    German or English; each text keeps its length, or a new text layer),
    random gradients, Truchet tiles, a maze, shuffle positions, a dot grid;
    text on a circle as outlines (the font's own glyphs and kerning, read
    with fontkit); shapes Penpot has no tool for (squircles with smooth
    corners, blobs, wave dividers, stars and polygons with rounded points);
    sticky notes from a list, in titled columns, coloured by tag; a
    calendar for a month or a year (German or English, weeks from Monday or
    Sunday, ISO week numbers, your dates marked) as boards and texts.

  <p>
    <img src="docs/script-console-svgo.png" width="49%" alt="Optimise an SVG: preview, sizes before and after, every SVGO setting">
    <img src="docs/script-console-export.png" width="49%" alt="Export the selection as optimised SVGs, each file with its size">
  </p>
- **API reference** (the API button, or ⌘-click / F12 on a name): the typings
  of everything a script can use — the Penpot plugin API, `penpotUtils` and
  Script Console's own globals — read-only and searchable (⌘F, ⇧⌘O), with a
  link to the online docs.
- **Settings (⚙, ⌘,)**: line numbers, word wrap, minimap, hover cards,
  suggestions while typing (and their delay), whitespace, indentation guides,
  values next to the code, tabs, text size (⌘+ ⌘− ⌘0) and the size of the
  plugin window. They are kept in this browser. When you resize the plugin
  window by hand, it opens at that size next time.
- **Theme**: follows Penpot's light and dark theme.

## The globals

The same as the MCP's `execute_code`:

| Global        | What it is                                                                 |
| ------------- | -------------------------------------------------------------------------- |
| `penpot`      | The Penpot plugin API.                                                     |
| `penpotUtils` | The MCP's helpers: `findShapes`, `findShape`, `getPages`, `getPageById`, `shapeStructure`, `tokenOverview`, … |
| `storage`     | An object that keeps its contents between runs while the plugin is open.  |
| `console`     | Writes to the output panel.                                                |
| `penpotMgmt`  | Teams, projects and files: list, find, open, create, rename, move (Penpot 2.20 and later; otherwise `null`). |

Script Console adds helpers of its own. A script that uses them runs here
only, not through the MCP. All of them autocomplete and are in the API
reference.

| Helper                       | What it does                                                         |
| ---------------------------- | -------------------------------------------------------------------- |
| `print(...values)`           | Like `console.log`.                                                  |
| `_`                          | What the last run returned (a script's or a console line's), as in a browser's console. |
| `$0` … `$4`                  | The selected layer, then the ones selected before it (on this page), or `null`. |
| `copy(value)`                | Puts a value on the clipboard: text as it is, anything else as JSON. |
| `selection()`, `selection(i)`| The selected layers; `selection(0)` the first or `null`, `selection(-1)` the last. |
| `setSelection(shapes)`       | Selects these layers.                                                |
| `await confirm(question)`    | Asks yes/no in the panel; `true` or `false`.                         |
| `await prompt(question, initial?, { secret? })` | Asks for a line of text in the panel; the text, or `null` when cancelled. `secret: true` hides what is typed. |
| `editImage(layer, edit, settings?)` | The layer as pixels: `edit(image, options)` changes `image.data` (RGBA) in a worker, or returns `{ data, width, height }`; the result comes back as a new layer next to it (or into its fill with `replace: true`). Settings: `options`, `scale`, `format` (png, jpeg, webp), `quality`. |
| `openInEditor(code, name?)`  | When the run ends, the editor shows `code` as a new, unsaved script (e.g. one a script wrote). |
| `outlineText(svg)` | The text of an SVG that Penpot exported, as paths, so it looks the same without its fonts. Resolves to `{ svg, converted, missing }`; text whose font can't be loaded stays text. Glyphs drawn with fontkit (MIT) from jsDelivr. |
| `download(name, data, type?)` | Saves a file like any browser download: bytes or text. An object of file names and contents becomes a zip (`download("boards.zip", { "a.png": bytes })`). |
| `on(event, handler)`         | Calls `handler` on Penpot events while the run lasts: `"selection"` (the layers), `"page"`, `"shape"` (with the layer as third argument), `"save"`, `"file"`, `"theme"`. Returns `{ off() }`; the run ends with Stop or when none is left. |
| `param(label, value, options?)` | A field above the editor for this setting; returns what it holds (as the type of `value`). Options: `min`, `max`, `step`, `choices`. Label and value must be written out in the code. |
| `slider({ min, max, value, label })` | A slider in the panel: `for await (const v of slider(…)) { … }`. The loop gets the newest value and ends when you click *Done*. |
| `notify(message)`, `alert(message)` | A notice in the panel.                                          |
| `sleep(ms)`, `timer(ms)`, `withTimeout(promise, ms)` | Waiting, a timer you can `cancel()`, a time limit for a promise (`"TIMEOUT"`). |
| `animate(t => …)`, `animate.transition(s, easing, p => …)` | About 60 calls a second until `"STOP"`; easings such as `animate.easeInOut`. |
| `viewport`                   | `save()`/`restore()` (restored when the run ends), `set`, `focus`, `setAnimated`, `focusAnimated`. |
| `fromSvg(svg)`               | An SVG as layers on the open page. Use it instead of `penpot.createShapeFromSvg`, which puts the new layer at the page's 0,0 inside whatever board is there, even a component copy it could not leave again. |
| `Rectangle`, `Ellipse`, `Text`, `Board`, `Group` | Make a shape with its properties in one call: `Rectangle({ x: 0, width: 100, fills: [fill(RED)] })`. |
| `rgb`, `hsl`, `hex`, `fill`, `stroke`, `RED`, `BLUE`, … | Colours, fills and strokes. Penpot takes only `#rrggbb` (it reads `#eee` as `#000eee` and refuses `white`): `hex()`, `fill()` and `stroke()` turn short hex, CSS names, `rgb()` and `hsl()` into it. |
| `isBoard`, `isText`, `isImage`, `isComponentCopy`, … | Type checks for layers.                               |
| `find(pred, scope?)`, `findOne`, `visit(scope, f)` | Search the page (or a layer) through all levels.          |
| `range(start, end, step)`    | Numbers up to `end` (not included), with `map`, `array()`, `join`.   |
| `assert(cond, …message)`     | Throws an `AssertionError` when `cond` is false.                     |
| `jsonfmt`, `jsonparse`       | JSON out (pretty) and in (with comments and trailing commas).        |
| `Base64`, `Bytes`, `fileType`, `Path` | Bytes and text, the type of a file by its first bytes, file paths. |
| `fetchText`, `fetchJson`, `fetchData` | Like `fetch`, but sent from the plugin window (see below).   |
| `createWorker`, `createWindow` | Code in a Web Worker, an iframe, or a window over the panel (see below). |

```js
const layers = selection();
if (!(await confirm(`Rename ${layers.length} layers?`))) return "Nothing changed.";
layers.forEach((s, i) => (s.name = `Card ${i + 1}`));
```

![A script asks before it changes anything](docs/script-console-ask.png)

A script is the body of an `async` function, so it can `await` and `return`
at the top level. While it runs, `penpot.flags.naturalChildOrdering` and
`penpot.flags.throwValidationErrors` are on, as with the MCP.

```js
// Hide every top-level board on this page from view mode, except "Home".
const boards = penpot.currentPage.root.children.filter(s => s.type === "board");
for (const b of boards) b.showInViewMode = b.name === "Home";
return boards.map(b => ({ name: b.name, shown: b.showInViewMode }));
```

### Workers and windows

Penpot's sandbox has no DOM and no workers, but the plugin window has both.
`createWorker(fn)` runs `fn` there in a Web Worker: heavy work that does not
freeze Penpot, and npm libraries through `w.import()` (from jsDelivr; ES
modules, and CommonJS or UMD files as a fallback). The function cannot see
the script's variables or `penpot`; send it data instead.

```js
const worker = createWorker(async w => {
  const chroma = await w.import("chroma-js@2.4.2");
  w.onrequest = ({ data }) => chroma.scale(data).mode("lab").colors(5);
});
const colours = await worker.request(["#fafa6e", "#2a4858"]);
print(colours);
```

- `createWorker({ iframe: true }, fn)` runs `fn` in a hidden iframe with a
  DOM, for libraries such as D3 that need one.
- `createWindow({ title, width, height }, fn)` shows that page in a window
  over the panel: a small UI for a script, with `w.createElement` to build
  it. `await win` waits until it is closed. The window looks like Penpot:
  it has Penpot's typeface (Work Sans) and the classes and colours of
  [plugin-styles](https://www.npmjs.com/package/@penpot/plugin-styles), and
  turns light or dark with Penpot. `<button data-appearance="primary">`
  (or `"secondary"`), `<input class="input">`, `<select class="select">`,
  `.checkbox-container`, `.title-m`, `.body-s`, and colours such as
  `var(--background-secondary)`, `var(--foreground-primary)` or
  `var(--accent-primary)`; elements without a class look as in a browser.
- A worker can be given as a string, too: the source of a function, a
  function body, or a URL (a window then shows that web page).
- On the script's side: `send`/`postMessage`, `recv()`, `onmessage`,
  `request(data, timeout?)` (answered by the worker's `onrequest`, or by its
  next `send`), `terminate()`. On the worker's side the same, plus
  `import`, `importAll`, `importScripts` and `importCommonJS`.
- Workers and windows end with the run. The worker's `console.log` lines
  show in the output with `[worker]`.

![A window over the panel: the "A window to find layers" example](docs/script-console-window.png)

### HTTP

`fetch` works in scripts, with a catch (see below). `fetchText`,
`fetchJson` and `fetchData` send the request from the plugin window instead,
like an ordinary web page does; they throw on an HTTP error and return the
text, the parsed JSON or the bytes.

```js
const releases = await fetchJson("https://api.github.com/repos/penpot/penpot/releases?per_page=3");
return releases.map(r => r.name);
```

### Scripts in the file, for people and agents

Scripts under *In this file* are stored in the Penpot file as shared plugin
data: namespace `script-console`, one key `script:<id>` per script, with
JSON `{ "name", "lang": "js" | "ts", "code" }`. They travel with the file,
and ⌘S saves such a script back into it.

Any plugin can read and write that data, the Penpot MCP's `execute_code`
too. So an agent that solved something for you can save the script in the
file, and you run it again later without the agent and without tokens:

```js
// What an agent runs through execute_code to leave a script in the file.
penpot.currentFile.setSharedPluginData("script-console", "script:hide-icons", JSON.stringify({
  name: "Hide icon boards from view mode",
  lang: "js",
  code: `/* the same code it ran with execute_code */`,
}));
```

*Copy for an agent* (next to *In this file* in the menu) copies
instructions like these to the clipboard; paste them into your agent's chat
once, then ask it to "save this as a script". The plugin API cannot remove
keys, so a deleted script keeps its key with an empty value.

### Good to know

- **Penpot only lets a plugin change the open page.** Reading other pages
  works, but a change to a shape on another page fails with *Cannot modify a
  page that is not currently active*. Open the page first with
  `await penpot.openPage(page)`; the *Hide boards* example shows how.
- A copy whose library was unlinked throws on `shape.component()` before
  Penpot 2.20 (since then it gives `null`); wrap the call in `try`. The
  *missing main component* example does.
- After `penpotMgmt.openFile()` the open file is another one: get pages and
  layers again (`penpot.currentFile`, `penpotUtils.getPages()`); objects from
  the file before no longer work.
- A script runs in Penpot's tab, so while it computes without pausing,
  Penpot does not respond. For long work, pause now and then with
  `await new Promise(r => setTimeout(r))`; then Stop works at once and the
  time limit does not apply.
- To make the loop checks, the console adds a call to every loop before it
  runs the script (on the same line, so line numbers stay right). Nothing
  else about the script changes.
- `fetch`, `setTimeout` and `setInterval` work; the DOM does not exist in
  the plugin sandbox.
- Penpot's `fetch` sends no cookies and always an empty `Authorization`
  header. So every request is checked first (a CORS preflight), and the
  server must allow requests from Penpot *with that header*. Most public APIs
  do; some don't (the geocoding API of open-meteo, for one). For those, use
  `fetchJson` and its kin.
- Gradient positions (`startX`, `startY`, `endX`, `endY`) go from 0 to 1
  across the layer, not 0 to 100.
- Penpot's own API (the one personal access tokens are for) cannot be
  called from a plugin: Penpot empties the `Authorization` header that
  carries the token and sends no cookies, and its API does not accept
  requests from other sites, so `fetchJson` cannot reach it either. Much of
  it is in the plugin API for the open file: versions, libraries, comments,
  who is here (see the *Penpot* examples). Other APIs that take a token
  work through `fetchJson` (the *GitHub* example). Ask for a token with
  `prompt(…, null, { secret: true })` instead of writing it into the script:
  saved and exported scripts keep it as plain text.

## Install

From the [Penpot Hub](https://penpot.app/penpothub/plugins/script-console):
*Install in Penpot.app*. Or in Penpot, open *Plugins* (⌘⌥P / Ctrl+Alt+P),
paste `https://script-console.girafic.net/manifest.json` and choose
*Install*. The plugin asks for:

- `content:read`, `content:write` — read and change the file;
- `library:read`, `library:write` — use and edit components, colors, tokens;
- `comment:read`, `comment:write` — read comments and add them (two examples);
- `user:read` — your name and who else has the file open (the file overview);
- `allow:localstorage` — keep your saved scripts;
- `allow:downloads` — save files: your scripts, and what scripts save with
  `download()` (the export examples).

### Across files (Penpot 2.20)

Opening other files, ⌘P, *Run in several files* and the examples that work
across files need Script Console as a *global* plugin, with Penpot's
`penpotMgmt`. For now Penpot lets only plugins installed from `localhost`
or a `penpot.app` address run as global plugins, so the hosted manifest
above asks for none of it. To use them, run a copy locally (see
Development) and install `http://localhost:4410/global/manifest.json`. It
also asks for:

- `allow:global` — stay open across the dashboard and files;
- `manage:projects`, `manage:teams` — scripts may create, rename and move
  projects and list your teams through `penpotMgmt`. It does not ask for
  `manage:delete`: no script can delete files, projects or teams.

Without them, Script Console works inside the open file as before, and
the examples that need `penpotMgmt` say so.

## Development

```sh
bun install
bun run dev        # builds on change and serves http://localhost:4410
```

Then install `http://localhost:4410/manifest.json` in Penpot (or
`global/manifest.json`, as a global plugin; see Across files). Two bundles come
out of one build: `index.html` (the UI iframe: React and Monaco) and
`plugin.js` (the sandbox with the `penpot` API, where scripts run).

| Path                        | What                                                      |
| --------------------------- | --------------------------------------------------------- |
| `src/plugin.ts`             | sandbox entry: opens the UI, routes messages              |
| `src/sandbox/runner.ts`     | runs a script like the MCP (globals, flags, error lines)  |
| `src/sandbox/helpers.ts`, `live.ts` | the helpers: data, colours, shapes, search; sliders, timers, animation, viewport |
| `src/sandbox/file-scripts.ts` | scripts kept in the file (shared plugin data)           |
| `src/sandbox/workers.ts`    | the script's side of workers, windows and `fetchJson` & co. |
| `src/ui/worker-host.ts`, `worker-runtime.js` | the plugin window's side: Web Workers, iframes, windows |
| `src/sandbox/serialize.ts`  | return values and log arguments → plain data              |
| `src/sandbox/vendor/`       | `PenpotUtils.ts` from the Penpot MCP                      |
| `src/editor/`               | Monaco setup, types for the editor, TS → JS, source maps, loop checks (`instrument.ts`) |
| `src/ui/files.ts`           | import and export (`.js`/`.ts`, zip)                      |
| `src/components/`, `src/App.tsx` | the UI                                               |
| `src/examples/`             | the built-in examples                                     |

`scripts/build-dts.mjs` turns `PenpotUtils.ts` into the declarations the
editor autocompletes; `dev` and `build` run it first.

`node scripts/e2e/screenshots.mjs` takes the screenshots in `docs/` in a
real Penpot (the same setup as the tests below) and renders the cover from
`scripts/cover.html`.

### Tests

```sh
bun run test                          # unit tests (serializer, console, source maps, loop checks, files, helpers)
bun run preview &                     # serve dist/ on :4410
node scripts/e2e/ui-standalone.mjs    # the UI alone: editor, autocompletion, TS, errors
node scripts/e2e/devenv.mjs           # inside a real Penpot, through the UI
```

`devenv.mjs` logs into the Penpot at `PENPOT_URL` (default
`https://localhost:3449`) with the account in
`~/.config/penpot-harness/account.json`, installs the plugin through the
plugin manager, creates its own files (a library, a file linked to it) and
deletes them afterwards. It runs every example, the script from the forum
case unchanged, unlinks the library and checks the copies; it checks the
live output, the values next to the code, `confirm`, `prompt` and
`selection`; it undoes runs
with one ⌘Z (also across pages and after a failure); it stops a loop
that never ends, a waiting script and its timers; it exports, deletes and
imports scripts, and checks the draft and `storage`; it runs workers and
windows, and checks that the plugin window keeps the size you gave it. It
drives system Chrome through `playwright-core`. An example that needs the
internet and cannot reach it counts as skipped.

## License

[MPL-2.0](LICENSE). `src/sandbox/vendor/PenpotUtils.ts` is copied from the
[Penpot repository](https://github.com/penpot/penpot) (`mcp/packages/plugin`),
and `src/sandbox/runner.ts` and `src/sandbox/console-capture.ts` are adapted
from the MCP's `ExecuteCodeTaskHandler.ts` and `ExecuteCodeTaskConsole.ts`;
each says so at its top. Monaco Editor, acorn and fflate are MIT-licensed.
