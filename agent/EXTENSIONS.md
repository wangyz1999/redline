# redline extensions

An extension adds panels, commands and status items to the page. It is JavaScript in
`~/.redline/extensions/<id>/`, and it runs only after the person turns it on in the page.
Any change to its files turns it off again until they agree to the new version. An error it
throws turns it off and shows the person the message.

```
~/.redline/extensions/<id>/extension.json   { "id", "name", "version", "description", "main", "style" }
~/.redline/extensions/<id>/index.js         export function activate(redline) { ... }
~/.redline/extensions/<id>/style.css        optional, loaded with it
```

`redline ext new NAME` writes a working template. `redline ext enable NAME` asks the person
in the page (at a terminal, the person can agree there). `redline ext list` shows each one's
state and last error; `redline ext disable NAME` turns one off.

## `activate(redline)`

`activate` may return a function; it runs when the extension is turned off or reloaded. So
does an exported `deactivate()`.

| | |
|---|---|
| `redline.version` | the API version (`"1"`) |
| `redline.id` | the extension's id |
| `redline.doc.path`, `.format` | the open file and its format (`markdown`, `latex`, `typst`, `docx`, ...) |
| `redline.doc.text()` | the text, markup included |
| `redline.doc.parse()` | `{ changes }`: every suggestion and comment, with `kind`, `start`, `end`, `oldText`, `newText`, `notes` |
| `redline.doc.stats()` | counts: `clean`, `original` (`{ chars, words }`), `pending`, `comments`, `sections`, `config` |
| `redline.doc.clean()` | the text with every suggestion accepted, comments removed |
| `redline.doc.selection()` | `{ from, to }` in the document view (UTF-16 offsets) |
| `redline.on(event, fn)` | `change` (the text changed), `open` (another file), `select` (another suggestion or comment); returns a function that stops listening |
| `redline.panels.register({ id, title, side, render(el) })` | a tab in the right (default) or left panel; `render` draws into `el` and may return a cleanup |
| `redline.commands.register({ id, label, description, run(arg) })` | a command in the palette, also `redline ui run ext.<extension>.<id> [ARG]` |
| `redline.status.register({ id, render(el) })` | a small item in the top bar |
| `redline.edit(from, to, text)` | replace `[from, to)` as a suggestion signed with the extension's id, whatever the mode |
| `redline.toast(text)` | a short message |
| `redline.setting(id)` | a setting's value (`redline ui schema` lists them) |

Every `register` returns a function that takes the item away again.

## Example

```js
export function activate(redline) {
  redline.panels.register({
    id: "words",
    title: "Words",
    render(el) {
      const draw = () => (el.textContent = `${redline.doc.stats().clean.words} words`);
      draw();
      return redline.on("change", draw);
    },
  });
  redline.commands.register({
    id: "trim",
    label: "Suggest removing double spaces",
    run() {
      const text = redline.doc.text();
      const at = text.indexOf("  ");
      if (at >= 0) redline.edit(at, at + 2, " ");
    },
  });
}
```

Draw with the page's own classes and variables (`var(--fg)`, `var(--line)`, `rl-btn`) so
light and dark themes both work. Fetch nothing from the network.
