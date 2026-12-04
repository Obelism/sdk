# @obelism/content-plugin

Build plugins for [Obelism Content](https://content.obelism.studio/docs/guides/plugins): your own web page as a field's input or a dashboard page, loaded by Content in a sandboxed frame.

```ts
import { connect } from '@obelism/content-plugin'

const plugin = await connect()
input.value = String(plugin.context.value ?? '')
input.oninput = () => plugin.setValue(input.value)
plugin.onValue((value) => (input.value = String(value ?? '')))
```

In React, `usePlugin()` from `@obelism/content-plugin/react` gives `{ plugin, context, error }`, kept current.

On your backend, with the `token` permission:

```ts
import { verifyContextToken } from '@obelism/content-plugin/server'

const claims = await verifyContextToken(token, { pluginId: 'brand-colour' })
```

Content signs these tokens ML-DSA-65 (post-quantum), and `verifyContextToken` verifies them on any runtime. Content has signed ML-DSA-65 only since its 2026-12-03 rotation, so a plugin on 0.3 or later is needed to verify the tokens it issues now; 0.4 no longer accepts ES256 tokens. `claims.secondFactor` is `'totp' | 'recovery_code' | 'passkey' | 'delegated'` when present, and every failure throws a `ContextTokenError`.

A host, or a test that speaks the protocol itself, gets its message types from `@obelism/content-plugin/protocol`: `HostMessage` (what Content sends), `PluginMessage` (what it reads) and `PROTOCOL`, the version `connect()` accepts.

## Your page's headers

Content frames your page, so allow it, and, for editing on your own site, your site too (browsers check every frame up to the top):

```http
Content-Security-Policy: frame-ancestors https://content.obelism.studio https://www.example.com
```

## The manifest

Register a plugin in Content (**Plugins**) by the URL of its manifest. `MANIFEST_SCHEMA` is its JSON Schema.

```json
{
	"id": "brand-colour",
	"name": "Brand colour",
	"url": "https://plugins.example.com/brand-colour/",
	"locations": [{ "type": "field", "fieldTypes": ["text"] }],
	"permissions": ["token"]
}
```

A plugin that needs a type around its input can bring it: `contentTypes`
lists up to five, as a model file holds them. Each is added to an
environment's model when the plugin is turned on there, unless a type with
that `apiId` exists. A model managed in code gets none: Content names them
for you to add to the model file.

```json
{
	"contentTypes": [
		{
			"apiId": "swatch",
			"name": "Swatch",
			"kind": "data",
			"description": "A named colour of the brand.",
			"fields": [
				{ "apiId": "name", "name": "Name", "type": "text", "required": true },
				{
					"apiId": "colour",
					"name": "Colour",
					"type": "text",
					"editor": { "plugin": "brand-colour" }
				}
			]
		}
	]
}
```

## Starter: a field editor

```html
<!doctype html>
<input id="value" />
<script type="module">
	import { connect } from 'https://esm.sh/@obelism/content-plugin'

	const input = document.getElementById('value')
	const plugin = await connect()
	input.value = String(plugin.context.value ?? '')
	input.disabled = plugin.context.readOnly
	input.oninput = () => plugin.setValue(input.value)
	plugin.onValue((value) => (input.value = String(value ?? '')))
</script>
```

## Starter: a page

```ts
import { connect } from '@obelism/content-plugin'

const plugin = await connect()
const { token } = await plugin.token()
const report = await fetch('/api/report', {
	headers: { Authorization: `Bearer ${token}` },
}).then((response) => response.json())
```

## Opening entries

A page can send the person to an entry and open Content's New entry dialog, with `"permissions": ["navigate"]` in its manifest (and `token` to read the entries). Both work on a page only. Content checks the person's role, so a reader can't create, and shows a toast when it refuses. The plugin creates nothing itself: `newEntry` resolves with the new entry's id, or `null` when the dialog is closed. `openEntry` resolves once Content opens the entry, and ignores a `locale` the Space doesn't have and a `field` the entry's type doesn't have, opening the form as usual.

When Content doesn't do what was asked, `openEntry`, `newEntry` and `token()` reject with a `PluginError`. Its message is Content's (`Refused` for a refused `newEntry`, whatever the reason: the toast tells the person which), and its `code`, when Content sends one, says why:

- `not_granted`: the Organization hasn't granted the permission it needs (`navigate isn't granted to this plugin`)
- `not_available`: not here, such as navigating from a field
- `refused`: Content or the person's role said no
- `invalid`: the request itself was wrong

`context.permissions` is what the Organization granted, and is missing on older Content. A new permission in your manifest applies only once an admin accepts the plugin's update in Content, so until then it is the installed manifest's, not the one you serve. Check it to hide navigation until it's granted: without `navigate`, `openEntry` and `newEntry` reject with `not_granted` without asking Content, and so does `token()` without `token`. Without `permissions`, nothing is checked before asking, and `openEntry` resolves as soon as it has asked, since that Content doesn't answer it.

A page hides New from someone who may not create: `context.can.create` is whether the person's role may create entries, and `context.can.publish` whether they may publish in this environment (in a reviewed one, admins only). Neither asks for a permission.

```ts
import { connect, PluginError } from '@obelism/content-plugin'

const plugin = await connect()
const navigates = plugin.context.permissions?.includes('navigate') ?? true
const { token } = await plugin.token()
const problems = await fetch('/api/stockists/problems', {
	headers: { Authorization: `Bearer ${token}` },
}).then((response) => response.json())

for (const entry of problems) {
	const row = list.appendChild(
		document.createElement(navigates ? 'button' : 'span'),
	)
	row.textContent = entry.name
	if (navigates) {
		row.onclick = () =>
			plugin.openEntry(entry.id, { field: 'coordinates' }).catch(() => {})
	}
}

newButton.hidden = !navigates || !plugin.context.can.create
newButton.onclick = async () => {
	try {
		const id = await plugin.newEntry({
			contentType: 'stockist',
			parent: 'stockists',
		})
		if (id) await plugin.openEntry(id)
	} catch (error) {
		if (!(error instanceof PluginError)) throw error
	}
}
```

## Reading entries

`createContentClient` from `@obelism/content-plugin/content` gives a page's frame the delivery client for its own Space environment, drafts included, as the person while they may read there. It needs `"permissions": ["token"]`, since the token is what reads. The rest of `ContentClient` works as it does on a site; the client takes a fresh context token for each request, so a token's five minutes never end under it. When Content refuses one that expired on the way, it drops it and retries the request once with a fresh one.

```ts
import { connect } from '@obelism/content-plugin'
import { createContentClient } from '@obelism/content-plugin/content'

const plugin = await connect()
const content = createContentClient(plugin)

for await (const stockist of content.getAllEntries({
	contentType: 'stockist',
})) {
	// …
}
```

Content accepts the token from the plugin's active origin in that environment: the environment's URL override if set, else the manifest's. A backend uses the token the frame sent it as its own source:

```ts
const content = createContentClient({
	token: async () => ({ token, expiresAt }),
})
```

The client's options (`locale`, `depth`, `richText`, `url`, `timeout`, `init`, `fetch`, …) go in the second argument; `token`, `space`, `environment` and `drafts` are the token's to decide.

## More room: expanding, full width and fullscreen

A field sits in the form's column, its frame sized to its content. A plugin that needs more room asks for it in its manifest:

```json
{
	"locations": [
		{
			"type": "field",
			"fieldTypes": ["json"],
			"expandable": true,
			"width": "full"
		}
	]
}
```

`expandable` is the consent: Content draws its own Expand button on the field and lets the plugin expand there. `width: "full"` spans the whole content area: the entry page's aside moves below the form. Like any manifest change, both apply once an admin accepts the plugin's update.

With `expandable: true`, `plugin.expand()` gives the field the entry page and `plugin.collapse()` hands it back. Both resolve once Content has applied it, and reject with a `PluginError`: code `not_available` where there is no consent or no entry page (the canvas panel, the site form, and Content from before this, where `context.expandable` is false or missing and the SDK doesn't ask), and code `refused` when Content declines, such as within three seconds of the person collapsing it themselves.

`context.display` is `'inline'` or `'expanded'`, and `context.expandable` says whether expanding works here, so a plugin can show a compact summary inline and its full editor when expanded:

```ts
import { connect } from '@obelism/content-plugin'

const plugin = await connect()
const summary = document.getElementById('summary')!
const editor = document.getElementById('editor')!
const render = () => {
	const { display, viewportHeight } = plugin.context
	summary.hidden = display === 'expanded'
	editor.hidden = display !== 'expanded'
	editor.style.height = `${viewportHeight ?? 480}px`
}
plugin.onContext(render)
render()
```

`plugin.onContext` fires on every change (React's `usePlugin` keeps `context` current for you), as Content sends the whole context again. `context.viewportHeight` is the CSS pixels a plugin can use: the viewport below Content's entry bar inline, the frame's own height expanded. Use it rather than `100vh`, which inside a frame is the frame's own height and so grows with the height `autoHeight` sets.

While `context.display` is `'expanded'`, the SDK listens for Escape in the frame and collapses on it, unless the event was already handled, so add no Escape handling of your own. Content's Back button always works.

A frame's height maxes at 20000 px, `setHeight` and `autoHeight` alike. With `autoHeight` (on by default), the SDK measures the page's content — its children's extent, not the document or the body's box — so the frame grows with content that overflows the body and shrinks again when a field gets shorter. It pauses while expanded, where Content sizes the frame to the available viewport, and reports the content's height again on collapsing. The form scrolls, not the plugin. Avoid `height: 100%` and `min-height: 100vh` on the body: they tie it to the frame and fight the measuring.

Fullscreen is the plugin's own: with `expandable: true`, on the entry page, call `element.requestFullscreen()` from a click. The frame allows it there, not in the site form, where the form is nested in the site's own page.
