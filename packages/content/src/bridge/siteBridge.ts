import { ENTRY_ATTRIBUTE, UID_ATTRIBUTE } from '../editable'
import { parseCookies } from '../cookies'
import { SITE_EDITING_COOKIE, SITE_REQUEST_HEADER } from '../site'
import { siteApi } from '../siteApi'
import type { Entry, ShopifyItem } from '../types'
import {
	type ApplyJsonResult,
	blockSelector,
	type ContentBridge,
	type CreatePageResult,
	type CreateProductPageResult,
	createBridgeState,
	createStatsView,
	type FormHandle,
	type PromptResult,
	readStats,
	selectionStyle,
	showSelection,
	type SitePage,
} from './contract'
import { type FormContent, type FormFrame, mountFormFrame } from './formFrame'
import {
	SHOP,
	type ShopKind,
	pageShopItem,
	shopItemOf,
	shopKindOf,
} from './shop'
import { mountStatsOverlay, TAG_ATTRIBUTE } from './statsOverlay'
import { type ShownVariant, showVariants, variantKey } from './variants'

// The bridge on a site signed in to edit (`/cms/login`, from
// @obelism/content/site), outside the visual editor. It plays the editor's
// part itself: it keeps the changed content in memory, asks the site's
// `/cms/api/…` (which forwards to the CMS with the session's token) to apply
// prompts and to shape the content for rendering, hands that to `update`
// listeners like the editor would, and saves or publishes on request.
//
// What it edits is the page's entry — the outermost element marked with
// `editable(entry)` — or, for a selected block, the entry around that block.
// Besides prompts it shows the CMS's own entry form (`openForm`, an iframe
// kept in step with the content here, see formFrame.ts), edits JSON (`view`,
// then `applyJson`: the raw alternative), and lists the space's pages to go
// to one.

// The CMS's limit on ids in one stats request.
const MAX_STATS_IDS = 500
const MAX_STATS_ENTRIES = 20
// After the page changes, before asking for the ids it newly tags.
const STATS_DELAY_MS = 1000

// Plain path segments only: the URL parser drops tabs and newlines and reads
// \ as /, so anything looser can resolve to another origin.
const BASE_PATH = /^(?:\/[\w.~-]+)+$/

// Page addresses come from the CMS's session and pages: never a javascript:
// or data: URL.
const webUrl = (url: string) => {
	const { protocol } = new URL(url, 'https://site.invalid')
	if (protocol !== 'https:' && protocol !== 'http:') {
		throw new Error(`Not a page address: ${url}`)
	}
	return url
}

// The form page told which entry it is for, so it loads that entry's fields
// while the bar hands over the content, not after. In the fragment beside the
// code: a fragment never reaches a server, and the address is single use.
const withEntry = (address: string, entryId: string) => {
	try {
		const url = new URL(address)
		const params = new URLSearchParams(url.hash.slice(1))
		params.set('entry', entryId)
		url.hash = params.toString()
		return url.toString()
	} catch {
		return address
	}
}

// The base path of the site's handler while signed in to edit, else null.
export const readSiteEditing = (doc: Document): string | null => {
	const basePath = parseCookies(doc.cookie).get(SITE_EDITING_COOKIE)
	return basePath && BASE_PATH.test(basePath) ? basePath : null
}

type SessionInfo = {
	features: string[]
	environment?: string
	// Where product pages are on the site, with {handle}: the environment's
	// setting in the CMS (from 2026-10-20).
	productPath?: string
	// …and collection pages (from 2026-10-21).
	collectionPath?: string
	space: { defaultLocale: string; locales: { code: string }[] }
}

type PagesAnswer = {
	pages: {
		entryId: string
		name: string
		contentType: string
		status: SitePage['status']
		// The CMS path by locale code.
		paths: Record<string, string>
		// A product page's product (CMS versions from 2026-10-20).
		product?: ShopifyItem | null
		// A collection page's collection (from 2026-10-21).
		collection?: ShopifyItem | null
	}[]
}

type Working = {
	// The content as edited here, and as last stored.
	content: unknown
	saved: unknown
	revision: number
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// Edits in the form further apart than this are separate undo steps.
export const FORM_BURST_MS = 1000
// How long the page waits for the form's edits to settle before it shows
// them.
export const FORM_RENDER_MS = 300

export type SiteBridgeOptions = {
	// Where a CMS path (`solutions/agencies`) is on the site, in a locale.
	// Default: `/` + path.
	pagePath?: ((path: string, locale: string) => string) | undefined
	// Where a product page is on the site, by its product's handle: your
	// product route. Default: the environment's product path in the CMS
	// (Settings), else `/products/` + handle.
	productPath?: ((handle: string, locale: string) => string) | undefined
	// The same for a collection page. Default: the environment's collection
	// path in the CMS, else `/collections/` + handle.
	collectionPath?: ((handle: string, locale: string) => string) | undefined
}

export const createSiteBridge = (
	win: Window,
	basePath: string,
	{
		pagePath = (path) => `/${path.replace(/^\/+/, '')}`,
		productPath: ownProductPath,
		collectionPath: ownCollectionPath,
	}: SiteBridgeOptions = {},
): ContentBridge => {
	const doc = win.document
	const { on, getState, setState, emit, listeners } = createBridgeState()
	const cleanup: (() => void)[] = []
	const working = new Map<string, Working>()
	// Content before each prompt, newest last, for undo.
	const history: { entryId: string; content: unknown }[] = []
	// Entries changed here since the last publish.
	const touched = new Set<string>()
	let session: SessionInfo | null = null
	// Where a product or collection page is on the site: the site's own
	// routing when it said, else the environment's setting in the CMS, else
	// the CMS's default path.
	const shopPath = (kind: ShopKind, handle: string, locale: string) => {
		const own = kind === 'product' ? ownProductPath : ownCollectionPath
		if (own) return own(handle, locale)
		const { setting, route } = SHOP[kind]
		return (session?.[setting] ?? route).replaceAll(
			'{handle}',
			encodeURIComponent(handle),
		)
	}
	// The open form's, if any; and when the form last changed content, for
	// undo steps (-Infinity: the next edit starts a new step).
	let closeForm: (() => void) | null = null
	let lastFormEdit = -Infinity
	const renderTimers = new Map<string, ReturnType<typeof setTimeout>>()
	// Per entry, the improve options whose tabs the open form shows: the page
	// shows them too, never saved.
	const shownVariants = new Map<string, Map<string, ShownVariant>>()
	// A slower answer to an earlier render must not replace a later one.
	const latestRender = new Map<string, number>()

	const refreshUnsaved = () =>
		setState({
			unsaved: [...working.values()].some(
				({ content, saved }) => !same(content, saved),
			),
			canUndo: history.length > 0,
			undoSteps: history.length,
		})

	const api = async <T>(path: string, body?: unknown): Promise<T> => {
		const response = await win.fetch(
			`${basePath}/api/${path}`,
			body === undefined
				? { credentials: 'same-origin' }
				: {
						method: 'POST',
						credentials: 'same-origin',
						headers: {
							'Content-Type': 'application/json',
							[SITE_REQUEST_HEADER]: '1',
						},
						body: JSON.stringify(body),
					},
		)
		const data = (await response.json().catch(() => ({}))) as {
			error?: unknown
		}
		if (response.status === 401) {
			setState({ features: [] })
			throw new Error('You were signed out. Sign in again to edit.')
		}
		if (!response.ok) {
			throw new Error(
				typeof data.error === 'string'
					? data.error
					: `Obelism Content answered ${response.status}`,
			)
		}
		return data as T
	}

	const pageEntryId = () =>
		doc.querySelector(`[${ENTRY_ATTRIBUTE}]`)?.getAttribute(ENTRY_ATTRIBUTE) ??
		null

	const entryFor = (uid: string | null) => {
		const block = uid ? doc.querySelector(blockSelector(uid)) : null
		return (
			block?.closest(`[${ENTRY_ATTRIBUTE}]`)?.getAttribute(ENTRY_ATTRIBUTE) ??
			pageEntryId()
		)
	}

	// The page's language when the space has it (or its base language), else
	// the space's default.
	const locale = () => {
		if (!session) return undefined
		const codes = session.space.locales.map(({ code }) => code)
		const lang = doc.documentElement.lang
		if (codes.includes(lang)) return lang
		const base = lang.split('-')[0] ?? ''
		return codes.includes(base) ? base : session.space.defaultLocale
	}

	// One request per entry at a time: a second would overwrite edits made
	// while the first was out.
	const loading = new Map<string, Promise<Working>>()
	const load = async (entryId: string) => {
		const loaded = working.get(entryId)
		if (loaded) return loaded
		let pending = loading.get(entryId)
		if (!pending) {
			pending = api<{ content: unknown; draftRevision: number }>(
				siteApi.entry(entryId),
			)
				.then((entry) => {
					const fresh = working.get(entryId) ?? {
						content: entry.content,
						saved: entry.content,
						revision: entry.draftRevision,
					}
					working.set(entryId, fresh)
					return fresh
				})
				.finally(() => loading.delete(entryId))
			loading.set(entryId, pending)
		}
		return pending
	}

	// The entry a prompt or JSON acts on, for the block `uid` (the selected
	// one when left out).
	const target = (option: string | null | undefined) => {
		const uid = option === undefined ? getState().selectedUid : option
		const entryId = entryFor(uid)
		if (!entryId) {
			throw new Error(
				'Nothing on this page is marked as an entry: add editable(entry)',
			)
		}
		return { uid, entryId }
	}

	// The blocks selected on this page, and the tags clicked outside the
	// blocks: only their rates show (statsOverlay.ts), so a few can be
	// compared without every tag at once.
	const revealed = new Set<string>()
	const asked = new Set<string>()
	const answered = new Set<string>()
	const stats = createStatsView(() =>
		mountStatsOverlay(win, {
			selector: blockSelector,
			onSelect: (uid) => highlight(uid),
			checked: (id) => answered.has(id),
			shows: (id, element) =>
				getState().statsAll ||
				revealed.has(
					element.closest(`[${UID_ATTRIBUTE}]`)?.getAttribute(UID_ATTRIBUTE) ??
						id,
				),
		}),
	)

	const highlight = (uid: string | null) => {
		if (getState().selectedUid !== uid) setState({ selectedUid: uid })
		showSelection(doc, uid)
		if (uid && !revealed.has(uid)) {
			revealed.add(uid)
			stats.refresh()
		}
	}

	// Shows the in-memory content through `update`, shaped like the delivery
	// API. A page without `update` listeners shows it once saved (it reloads).
	const render = async (entryId: string) => {
		if (listeners.update.size === 0) return
		const attempt = (latestRender.get(entryId) ?? 0) + 1
		latestRender.set(entryId, attempt)
		const content = showVariants(
			working.get(entryId)?.content,
			shownVariants.get(entryId),
		)
		const { entry } = await api<{ entry: Entry }>(siteApi.preview(entryId), {
			content,
			locale: locale(),
		})
		if (latestRender.get(entryId) !== attempt) return
		emit('update', { entry, selectedUid: getState().selectedUid })
		win.requestAnimationFrame(() => highlight(getState().selectedUid))
	}

	const logError = (error: unknown) =>
		console.error('[@obelism/content bridge]', error)

	// Renders once the form's edits settle.
	const renderSoon = (entryId: string) => {
		clearTimeout(renderTimers.get(entryId))
		renderTimers.set(
			entryId,
			setTimeout(() => {
				renderTimers.delete(entryId)
				void render(entryId).catch(logError)
			}, FORM_RENDER_MS),
		)
	}

	const afterStore = (event: 'saved' | 'published') => {
		emit(event, {})
		if (listeners.update.size === 0) win.location.reload()
	}

	const saveAll = async () => {
		for (const [entryId, entry] of working) {
			if (same(entry.content, entry.saved)) continue
			const { draftRevision } = await api<{ draftRevision: number }>(
				siteApi.save(entryId),
				{ content: entry.content, baseRevision: entry.revision },
			)
			entry.saved = entry.content
			entry.revision = draftRevision
			touched.add(entryId)
		}
		history.length = 0
		lastFormEdit = -Infinity
		refreshUnsaved()
	}

	const has = (feature: string) => getState().features.includes(feature)

	// Makes the page kind's page for `item`, or the one it has already, and
	// reloads the page: the site's route finds it now (drafts, while editing).
	const createShopPage = async (
		kind: ShopKind,
		item: ShopifyItem | undefined,
	): Promise<CreateProductPageResult> => {
		const shop = SHOP[kind]
		if (!item) {
			throw new Error(
				`Nothing on this page is marked as a ${kind}: add ${shop.marker}`,
			)
		}
		if (!has('create')) throw new Error('You may not add pages here')
		if (getState().unsaved) {
			throw new Error('Save or undo your changes before adding a page')
		}
		setState({ prompting: true })
		try {
			const made = await api<CreateProductPageResult>(siteApi.shopPages(kind), {
				[kind]: { id: item.id, handle: item.handle },
			})
			win.location.reload()
			return made
		} finally {
			setState({ prompting: false })
		}
	}

	const bridge: ContentBridge = {
		isEditing: true,
		mode: 'site',
		get entryId() {
			return pageEntryId()
		},
		get product() {
			return pageShopItem(doc, 'product')
		},
		get collection() {
			return pageShopItem(doc, 'collection')
		},
		get environment() {
			return session?.environment ?? null
		},
		on,
		getState,

		async prompt(prompt, options = {}): Promise<PromptResult> {
			const text = prompt.trim()
			if (!text) throw new Error('Say what to change')
			if (!has('prompt')) throw new Error('You may not edit content here')
			const { uid, entryId } = target(options.uid)
			setState({ prompting: true })
			try {
				const entry = await load(entryId)
				const result = await api<{ content: unknown; summary: string }>(
					siteApi.prompt(entryId),
					{ prompt: text, content: entry.content, locale: locale(), uid },
				)
				history.push({ entryId, content: entry.content })
				lastFormEdit = -Infinity
				entry.content = result.content
				refreshUnsaved()
				await render(entryId)
				return { summary: result.summary }
			} finally {
				setState({ prompting: false })
			}
		},

		async createPage(path, prompt): Promise<CreatePageResult> {
			const text = prompt.trim()
			if (!text) throw new Error('Say what the page is for')
			if (!path.trim())
				throw new Error('Say where the page goes, like /pricing')
			if (!has('create')) throw new Error('You may not add pages here')
			// Opening the new page would lose them.
			if (getState().unsaved) {
				throw new Error('Save or undo your changes before adding a page')
			}
			setState({ prompting: true })
			try {
				const created = await api<{
					entryId: string
					path: string
					summary: string
				}>(siteApi.createEntry(), {
					path,
					prompt: text,
					locale: locale(),
					from: pageEntryId(),
				})
				const url = pagePath(created.path, locale() ?? '')
				win.location.assign(webUrl(url))
				return {
					summary: created.summary,
					entryId: created.entryId,
					path: created.path,
					url,
				}
			} finally {
				setState({ prompting: false })
			}
		},

		createProductPage: (product = pageShopItem(doc, 'product') ?? undefined) =>
			createShopPage('product', product),

		createCollectionPage: (
			collection = pageShopItem(doc, 'collection') ?? undefined,
		) => createShopPage('collection', collection),

		async view(options = {}) {
			const { uid, entryId } = target(options.uid)
			const entry = await load(entryId)
			const { view } = await api<{ view: Record<string, unknown> }>(
				siteApi.view(entryId),
				{ content: entry.content, locale: locale(), uid },
			)
			return view
		},

		async applyJson(changes, options = {}): Promise<ApplyJsonResult> {
			if (!has('prompt')) throw new Error('You may not edit content here')
			if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
				throw new Error('Send the fields to change as an object')
			}
			const { uid, entryId } = target(options.uid)
			setState({ prompting: true })
			try {
				const entry = await load(entryId)
				const result = await api<{
					content: unknown
					changed?: string[]
					view?: Record<string, unknown> | null
				}>(siteApi.apply(entryId), {
					changes,
					content: entry.content,
					locale: locale(),
					uid,
				})
				// Nothing to undo when nothing changed.
				if (!same(result.content, entry.content)) {
					history.push({ entryId, content: entry.content })
					lastFormEdit = -Infinity
					entry.content = result.content
					refreshUnsaved()
					await render(entryId)
				}
				return {
					changed: result.changed ?? [],
					...(result.view && { view: result.view }),
				}
			} finally {
				setState({ prompting: false })
			}
		},

		openForm(container, options = {}): FormHandle {
			const { title = 'Content form', onReady, onError, onEscape } = options
			closeForm?.()
			let closed = false
			let frame: FormFrame | null = null
			// What the form was last sent, or sent back itself.
			let shown: FormContent | null = null
			let unsubscribe = () => {}
			const fail = (error: unknown) => {
				if (!closed)
					onError?.(error instanceof Error ? error.message : String(error))
			}
			const close = () => {
				if (closed) return
				closed = true
				unsubscribe()
				frame?.destroy()
				if (closeForm === close) closeForm = null
				for (const entryId of [...shownVariants.keys()]) {
					shownVariants.delete(entryId)
					void render(entryId).catch(logError)
				}
			}
			closeForm = close

			// Sends the form the entry for the selection, when anything of it
			// changed: prompts, undo, a reload after saving, the selection.
			const show = () => {
				if (closed || !frame) return
				const entryId = entryFor(getState().selectedUid)
				if (!entryId) return
				const entry = working.get(entryId)
				if (!entry) {
					load(entryId).then(show, fail)
					return
				}
				const next: FormContent = {
					entryId,
					content: entry.content,
					locale: locale(),
					selectedUid: getState().selectedUid,
				}
				if (
					shown &&
					shown.entryId === next.entryId &&
					shown.content === next.content &&
					shown.locale === next.locale &&
					shown.selectedUid === next.selectedUid
				) {
					return
				}
				shown = next
				frame.show(next)
			}

			const change = (content: Record<string, unknown>, from?: string) => {
				const entryId = from ?? shown?.entryId
				const entry = entryId === undefined ? undefined : working.get(entryId)
				if (
					closed ||
					entryId === undefined ||
					!entry ||
					same(content, entry.content)
				) {
					return
				}
				const now = Date.now()
				if (now - lastFormEdit >= FORM_BURST_MS) {
					history.push({ entryId, content: entry.content })
				}
				lastFormEdit = now
				entry.content = content
				// Not sent back: the form has it.
				if (shown?.entryId === entryId) shown = { ...shown, content }
				refreshUnsaved()
				renderSoon(entryId)
			}

			const showVariant = (variant: ShownVariant, entryId: string) => {
				if (closed || !working.has(entryId)) return
				const shownHere = shownVariants.get(entryId) ?? new Map()
				shownHere.set(variantKey(variant), variant)
				shownVariants.set(entryId, shownHere)
				void render(entryId).catch(logError)
			}

			const start = async () => {
				if (!has('form')) throw new Error('You may not edit content here')
				const { entryId } = target(undefined)
				// Two calls with nothing between them: the entry the bar edits,
				// and a fresh address for the form (works once, for a minute).
				const [, { url }] = await Promise.all([
					load(entryId),
					api<{ url?: unknown }>(siteApi.form(), {}),
				])
				if (closed) return
				const address = typeof url === 'string' ? url : ''
				frame = mountFormFrame(
					win,
					container,
					withEntry(address, entryId),
					title,
					{
						onReady: () => onReady?.(),
						onChange: change,
						onVariant: showVariant,
						onError: (message) => onError?.(message),
						onEscape: () => onEscape?.(),
					},
				)
				unsubscribe = on('change', show)
				show()
			}
			start().catch(fail)
			return { close }
		},

		async pages() {
			const { pages } = await api<PagesAnswer>(siteApi.pages())
			const preferred = [locale(), session?.space.defaultLocale]
			return pages.flatMap((page): SitePage[] => {
				// The page's path in this locale, else the default's, else any.
				const code =
					preferred.find(
						(code) => code !== undefined && page.paths[code] !== undefined,
					) ?? Object.keys(page.paths)[0]
				const path = code === undefined ? undefined : page.paths[code]
				if (code === undefined || path === undefined) return []
				const shop = shopKindOf(page)
				const item = shopItemOf(page)
				return [
					{
						entryId: page.entryId,
						name: page.name,
						contentType: page.contentType,
						status: page.status,
						path,
						url:
							shop && item
								? shopPath(shop, item.handle, code)
								: pagePath(path, code),
						product: page.product ?? null,
						collection: page.collection ?? null,
					},
				]
			})
		},

		openPage(page) {
			if (
				getState().unsaved &&
				!win.confirm('Leave this page and lose the changes you have not saved?')
			) {
				return
			}
			// Asked already: no second question from `beforeunload`.
			working.clear()
			history.length = 0
			refreshUnsaved()
			win.location.assign(webUrl(page.url))
		},

		undo() {
			const last = history.pop()
			const entry = last && working.get(last.entryId)
			if (!last || !entry) return
			lastFormEdit = -Infinity
			entry.content = last.content
			refreshUnsaved()
			void render(last.entryId).catch(logError)
		},

		async save() {
			if (!has('save')) throw new Error('You may not edit content here')
			setState({ saving: true })
			try {
				await saveAll()
			} finally {
				setState({ saving: false })
			}
			afterStore('saved')
		},

		async publish() {
			if (!has('publish')) throw new Error('You may not publish here')
			setState({ publishing: true })
			try {
				await saveAll()
				const page = pageEntryId()
				const entries = touched.size > 0 ? [...touched] : page ? [page] : []
				if (entries.length === 0) {
					throw new Error(
						'Nothing on this page is marked as an entry: add editable(entry)',
					)
				}
				for (const entryId of entries) {
					await api(siteApi.publish(entryId), {})
					touched.delete(entryId)
				}
			} finally {
				setState({ publishing: false })
			}
			afterStore('published')
		},

		signOut() {
			if (
				getState().unsaved &&
				!win.confirm('Sign out and lose the changes you have not saved?')
			) {
				return
			}
			working.clear()
			refreshUnsaved()
			const returnTo = win.location.pathname + win.location.search
			win.location.href = `${basePath}/logout?return_to=${encodeURIComponent(returnTo)}`
		},

		select(uid) {
			highlight(uid)
		},

		setSelecting(selecting) {
			if (selecting) doc.documentElement.setAttribute('data-cms-selecting', '')
			else doc.documentElement.removeAttribute('data-cms-selecting')
			setState({ selecting, statsVisible: selecting })
			showStats()
		},

		showAllStats(all) {
			setState({ statsAll: all })
			showStats()
		},

		destroy() {
			closeForm?.()
			renderTimers.forEach((timer) => clearTimeout(timer))
			renderTimers.clear()
			cleanup.splice(0).forEach((undo) => undo())
		},
	}

	const style = doc.createElement('style')
	style.textContent = selectionStyle('html[data-cms-selecting] ')
	doc.head.appendChild(style)
	cleanup.push(() => style.remove())
	cleanup.push(() => doc.documentElement.removeAttribute('data-cms-selecting'))

	// Capture phase, so a block that is also a link selects instead of
	// navigating — only while selecting, so the site stays usable.
	const onClick = (event: MouseEvent) => {
		if (!getState().selecting) return
		const target = event.target as Element | null
		const element = target?.closest?.(`[${UID_ATTRIBUTE}]`)
		// A tagged element outside the blocks (a menu button) can't be
		// selected: a click shows its rate, when the CMS answered for it.
		const tag = element ? null : target?.closest?.(`[${TAG_ATTRIBUTE}]`)
		const tagId = tag?.getAttribute(TAG_ATTRIBUTE)
		if (tagId && answered.has(tagId)) {
			event.preventDefault()
			event.stopPropagation()
			if (!revealed.has(tagId)) {
				revealed.add(tagId)
				stats.refresh()
			}
			return
		}
		if (!element) return
		event.preventDefault()
		event.stopPropagation()
		highlight(element.getAttribute(UID_ATTRIBUTE))
	}
	doc.addEventListener('click', onClick, true)
	cleanup.push(() => doc.removeEventListener('click', onClick, true))

	const onBeforeUnload = (event: BeforeUnloadEvent) => {
		if (!getState().unsaved) return
		event.preventDefault()
		event.returnValue = ''
	}
	win.addEventListener('beforeunload', onBeforeUnload)
	cleanup.push(() => win.removeEventListener('beforeunload', onBeforeUnload))

	// The tags on the page's links (statsOverlay.ts) of what was selected,
	// while blocks are outlined: the rates of the ids the page tags, asked for
	// as they appear.
	let statsOff = false
	let statsTimer: ReturnType<typeof setTimeout> | null = null
	const showStats = () =>
		stats.update(getState().stats, getState().statsVisible)
	const loadStats = async () => {
		if (statsOff) return
		const ids = [
			...new Set(
				[...doc.querySelectorAll(`[${TAG_ATTRIBUTE}]`)].map(
					(element) => element.getAttribute(TAG_ATTRIBUTE) ?? '',
				),
			),
		].filter((id) => id && !asked.has(id))
		const batch = ids.slice(0, MAX_STATS_IDS)
		if (!batch.length) return
		batch.forEach((id) => asked.add(id))
		// So a draft's copy of a live block gets the live one's clicks.
		const entries = [
			...new Set(
				[...doc.querySelectorAll(`[${ENTRY_ATTRIBUTE}]`)].map(
					(element) => element.getAttribute(ENTRY_ATTRIBUTE) ?? '',
				),
			),
		]
			.filter(Boolean)
			.slice(0, MAX_STATS_ENTRIES)
		try {
			const { stats } = await api<{ stats?: unknown }>(siteApi.stats(), {
				uids: batch,
				...(entries.length > 0 && { entries }),
			})
			batch.forEach((id) => answered.add(id))
			setState({ stats: { ...getState().stats, ...readStats(stats) } })
		} catch {
			// No tags rather than wrong ones, and no asking again.
			statsOff = true
			return
		}
		showStats()
		if (ids.length > batch.length) scheduleStats()
	}
	const scheduleStats = () => {
		if (statsTimer !== null || statsOff) return
		statsTimer = setTimeout(() => {
			statsTimer = null
			void loadStats()
		}, STATS_DELAY_MS)
	}
	const Observer = (
		win as Window & { MutationObserver?: typeof MutationObserver }
	).MutationObserver
	const statsObserver =
		typeof Observer === 'function' ? new Observer(scheduleStats) : null
	cleanup.push(() => {
		statsObserver?.disconnect()
		if (statsTimer !== null) clearTimeout(statsTimer)
		stats.destroy()
	})

	api<SessionInfo>(siteApi.session())
		.then((info) => {
			session = info
			setState({ features: info.features })
			void loadStats()
			statsObserver?.observe(doc.body, { childList: true, subtree: true })
		})
		.catch((error: unknown) =>
			console.error('[@obelism/content bridge]', error),
		)

	return bridge
}
