// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SITE_EDITING_COOKIE } from '../site'
import { FORM_SOURCE } from './formFrame'
import {
	createSiteBridge,
	FORM_BURST_MS,
	FORM_RENDER_MS,
	readSiteEditing,
} from './siteBridge'

type Call = { path: string; body: any; headers: Record<string, string> }

// A window on a site signed in to edit, whose `/cms/api` the test answers.
const site = (answers: Record<string, (body: any) => unknown> = {}) => {
	const calls: Call[] = []
	const reload = vi.fn()
	const assign = vi.fn()
	const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
		const path = url.replace(/^\/cms\/api\//, '')
		const body = init.body ? JSON.parse(init.body as string) : undefined
		calls.push({
			path,
			body,
			headers: (init.headers ?? {}) as Record<string, string>,
		})
		const answer = answers[path]
		if (!answer) return Response.json({ error: 'Not here' }, { status: 404 })
		const value = await answer(body)
		return value instanceof Response ? value : Response.json(value)
	})
	const listeners = new Map<string, (event: unknown) => void>()
	const win = {
		document,
		fetch,
		location: { pathname: '/home', search: '', href: '', reload, assign },
		addEventListener: (type: string, listener: (event: unknown) => void) =>
			listeners.set(type, listener),
		removeEventListener: () => {},
		requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
		cancelAnimationFrame: (id: number) => clearTimeout(id),
		confirm: () => true,
	}
	return { win: win as unknown as Window, calls, reload, assign, listeners }
}

const SESSION = {
	features: ['prompt', 'form', 'save', 'publish'],
	space: {
		defaultLocale: 'en',
		locales: [{ code: 'en' }, { code: 'nl' }],
	},
}

beforeEach(() => {
	document.documentElement.lang = 'nl-NL'
	document.body.innerHTML = `
		<main data-cms-entry="entry_page">
			<section data-cms-uid="hero"><a href="/elsewhere">Hero</a></section>
			<nav data-cms-entry="entry_nav"><div data-cms-uid="link">Link</div></nav>
		</main>`
})
afterEach(() => {
	vi.useRealTimers()
	document.body.innerHTML = ''
	document.cookie = `${SITE_EDITING_COOKIE}=; max-age=0`
})

describe('readSiteEditing', () => {
	it('reads the base path from the editing cookie', () => {
		expect(readSiteEditing(document)).toBeNull()
		document.cookie = `${SITE_EDITING_COOKIE}=${encodeURIComponent('/cms')}`
		expect(readSiteEditing(document)).toBe('/cms')
		for (const basePath of [
			'//evil',
			'/\\evil.test',
			'/\t/evil.test',
			'/\n/evil.test',
		]) {
			document.cookie = `${SITE_EDITING_COOKIE}=${encodeURIComponent(basePath)}`
			expect(readSiteEditing(document)).toBeNull()
		}
	})
})

describe('createSiteBridge', () => {
	it('says which environment the session edits, once it loaded', async () => {
		const { win } = site({
			session: () => ({ ...SESSION, environment: 'staging' }),
		})
		const bridge = createSiteBridge(win, '/cms')
		expect(bridge.environment).toBeNull()
		await vi.waitFor(() => expect(bridge.environment).toBe('staging'))
	})

	it('edits in memory, then saves and publishes what changed', async () => {
		const { win, calls, reload } = site({
			session: () => SESSION,
			'entries/entry_page': () => ({
				content: { title: { en: 'Old', nl: 'Oud' } },
				draftRevision: 3,
			}),
			'entries/entry_page/prompt': ({ content }) => ({
				content: { ...content, title: { ...content.title, nl: 'Nieuw' } },
				summary: 'Changed the title',
			}),
			'entries/entry_page/preview': ({ content }) => ({
				entry: { id: 'entry_page', fields: { title: content.title.nl } },
			}),
			'entries/entry_page/save': () => ({ draftRevision: 4 }),
			'entries/entry_page/publish': () => ({ status: 'published' }),
		})
		const bridge = createSiteBridge(win, '/cms')
		expect(bridge.mode).toBe('site')
		expect(bridge.entryId).toBe('entry_page')
		await vi.waitFor(() =>
			expect(bridge.getState().features).toContain('prompt'),
		)

		const updates: unknown[] = []
		bridge.on('update', ({ entry }) => updates.push(entry))

		const { summary } = await bridge.prompt('Translate the title')
		expect(summary).toBe('Changed the title')
		const prompt = calls.find(({ path }) => path.endsWith('/prompt'))!
		expect(prompt.body).toMatchObject({
			prompt: 'Translate the title',
			locale: 'nl',
			uid: null,
			content: { title: { en: 'Old', nl: 'Oud' } },
		})
		expect(prompt.headers['x-obelism-content']).toBe('1')
		expect(updates).toEqual([{ id: 'entry_page', fields: { title: 'Nieuw' } }])
		expect(bridge.getState()).toMatchObject({ unsaved: true, canUndo: true })

		bridge.undo()
		await vi.waitFor(() => expect(updates).toHaveLength(2))
		expect(bridge.getState()).toMatchObject({ unsaved: false, canUndo: false })

		await bridge.prompt('Translate the title')
		await bridge.save()
		const save = calls.find(({ path }) => path.endsWith('/save'))!
		expect(save.body).toEqual({
			content: { title: { en: 'Old', nl: 'Nieuw' } },
			baseRevision: 3,
		})
		expect(bridge.getState().unsaved).toBe(false)

		await bridge.publish()
		expect(calls.at(-1)!.path).toBe('entries/entry_page/publish')
		// With an `update` listener the page shows the content itself.
		expect(reload).not.toHaveBeenCalled()
	})

	it('acts on the entry around the selected block, while selecting', async () => {
		const { win, calls } = site({
			session: () => SESSION,
			'entries/entry_nav': () => ({ content: {}, draftRevision: 1 }),
			'entries/entry_nav/prompt': () => ({ content: { a: 1 }, summary: '' }),
		})
		const bridge = createSiteBridge(win, '/cms')
		await vi.waitFor(() =>
			expect(bridge.getState().features).toContain('prompt'),
		)

		const link = document.querySelector<HTMLElement>('[data-cms-uid="link"]')!
		link.click()
		expect(bridge.getState().selectedUid).toBeNull()

		bridge.setSelecting(true)
		link.click()
		expect(bridge.getState().selectedUid).toBe('link')
		expect(link.hasAttribute('data-cms-selected')).toBe(true)

		await bridge.prompt('Shorter')
		expect(calls.at(-1)).toMatchObject({
			path: 'entries/entry_nav/prompt',
			body: { uid: 'link' },
		})
	})

	it('reports a save conflict and keeps the changes', async () => {
		const { win } = site({
			session: () => SESSION,
			'entries/entry_page': () => ({ content: {}, draftRevision: 1 }),
			'entries/entry_page/prompt': () => ({ content: { a: 1 }, summary: '' }),
			'entries/entry_page/save': () =>
				Response.json(
					{ error: 'This entry was changed by someone else' },
					{ status: 409 },
				),
		})
		const bridge = createSiteBridge(win, '/cms')
		await vi.waitFor(() => expect(bridge.getState().features).toContain('save'))
		await bridge.prompt('Change it')
		await expect(bridge.save()).rejects.toThrow(/someone else/)
		expect(bridge.getState()).toMatchObject({ unsaved: true, saving: false })
	})

	it('makes a page like this one and opens it', async () => {
		const { win, calls, assign } = site({
			session: () => ({
				...SESSION,
				features: [...SESSION.features, 'create'],
			}),
			entries: () => ({
				entryId: 'entry_new',
				path: 'solutions/agencies',
				summary: 'A page for agencies',
			}),
		})
		const bridge = createSiteBridge(win, '/cms', {
			pagePath: (path, locale) => `/${locale}/${path}`,
		})
		await vi.waitFor(() =>
			expect(bridge.getState().features).toContain('create'),
		)

		const result = await bridge.createPage(
			'/solutions/agencies',
			' For agencies ',
		)
		expect(result).toEqual({
			summary: 'A page for agencies',
			entryId: 'entry_new',
			path: 'solutions/agencies',
			url: '/nl/solutions/agencies',
		})
		const create = calls.find(({ path }) => path === 'entries')!
		expect(create.body).toEqual({
			path: '/solutions/agencies',
			prompt: 'For agencies',
			locale: 'nl',
			from: 'entry_page',
		})
		expect(create.headers['x-obelism-content']).toBe('1')
		expect(assign).toHaveBeenCalledWith('/nl/solutions/agencies')
		expect(bridge.getState().prompting).toBe(false)
	})

	it('only makes pages with the feature, and without unsaved changes', async () => {
		const reader = createSiteBridge(
			site({ session: () => SESSION }).win,
			'/cms',
		)
		await vi.waitFor(() =>
			expect(reader.getState().features).toContain('prompt'),
		)
		await expect(reader.createPage('about', 'x')).rejects.toThrow(
			'You may not add pages here',
		)

		const { win, calls } = site({
			session: () => ({
				...SESSION,
				features: [...SESSION.features, 'create'],
			}),
			'entries/entry_page': () => ({ content: {}, draftRevision: 1 }),
			'entries/entry_page/prompt': () => ({ content: { a: 1 }, summary: '' }),
		})
		const bridge = createSiteBridge(win, '/cms')
		await vi.waitFor(() =>
			expect(bridge.getState().features).toContain('create'),
		)
		await expect(bridge.createPage(' ', 'x')).rejects.toThrow(
			'Say where the page goes',
		)
		await bridge.prompt('Change it')
		await expect(bridge.createPage('about', 'x')).rejects.toThrow(
			'Save or undo your changes',
		)
		expect(calls.some(({ path }) => path === 'entries')).toBe(false)
	})

	it('shows and applies JSON, undone like a prompt', async () => {
		const { win, calls } = site({
			session: () => SESSION,
			'entries/entry_page': () => ({
				content: { title: { en: 'Old', nl: 'Oud' } },
				draftRevision: 3,
			}),
			'entries/entry_page/view': ({ content }) => ({
				view: { title: content.title.nl },
			}),
			'entries/entry_page/apply': ({ changes, content }) =>
				changes.title === content.title.nl
					? { content, changed: [] }
					: {
							content: { title: { ...content.title, nl: changes.title } },
							changed: ['title'],
						},
			'entries/entry_page/preview': ({ content }) => ({
				entry: { id: 'entry_page', fields: { title: content.title.nl } },
			}),
		})
		const bridge = createSiteBridge(win, '/cms')
		await vi.waitFor(() =>
			expect(bridge.getState().features).toContain('prompt'),
		)
		const updates: unknown[] = []
		bridge.on('update', ({ entry }) => updates.push(entry))

		expect(await bridge.view()).toEqual({ title: 'Oud' })
		expect(calls.at(-1)).toMatchObject({
			path: 'entries/entry_page/view',
			body: {
				content: { title: { en: 'Old', nl: 'Oud' } },
				locale: 'nl',
				uid: null,
			},
			headers: { 'x-obelism-content': '1' },
		})

		expect(await bridge.applyJson({ title: 'Oud' })).toEqual({ changed: [] })
		expect(bridge.getState()).toMatchObject({ unsaved: false, canUndo: false })

		expect(await bridge.applyJson({ title: 'Nieuw' })).toEqual({
			changed: ['title'],
		})
		expect(calls.find(({ path }) => path.endsWith('/apply'))!.body).toEqual({
			changes: { title: 'Oud' },
			content: { title: { en: 'Old', nl: 'Oud' } },
			locale: 'nl',
			uid: null,
		})
		expect(updates).toEqual([{ id: 'entry_page', fields: { title: 'Nieuw' } }])
		expect(bridge.getState()).toMatchObject({
			unsaved: true,
			canUndo: true,
			prompting: false,
		})
		// The view has the change that isn't saved.
		expect(await bridge.view()).toEqual({ title: 'Nieuw' })

		bridge.undo()
		await vi.waitFor(() => expect(updates).toHaveLength(2))
		expect(bridge.getState()).toMatchObject({ unsaved: false, canUndo: false })
		await expect(bridge.applyJson([] as never)).rejects.toThrow('an object')
	})

	it('shows and applies JSON for the block asked for', async () => {
		const { win, calls } = site({
			session: () => SESSION,
			'entries/entry_nav': () => ({ content: {}, draftRevision: 1 }),
			'entries/entry_nav/view': () => ({ view: { _uid: 'link' } }),
			'entries/entry_nav/apply': () =>
				Response.json({ error: 'label: Required' }, { status: 422 }),
		})
		const bridge = createSiteBridge(win, '/cms')
		await vi.waitFor(() =>
			expect(bridge.getState().features).toContain('prompt'),
		)
		await bridge.view({ uid: 'link' })
		expect(calls.at(-1)).toMatchObject({
			path: 'entries/entry_nav/view',
			body: { uid: 'link' },
		})
		await expect(
			bridge.applyJson({ label: null }, { uid: 'link' }),
		).rejects.toThrow('label: Required')
		expect(bridge.getState()).toMatchObject({
			prompting: false,
			canUndo: false,
		})
	})

	it('lists the pages in the page’s locale, and opens one', async () => {
		const confirm = vi.fn(() => false)
		const { win, calls, assign } = site({
			session: () => SESSION,
			pages: () => ({
				pages: [
					{
						entryId: 'entry_home',
						name: 'Home',
						contentType: 'page',
						status: 'published',
						paths: { en: '', nl: '' },
					},
					{
						entryId: 'entry_agencies',
						name: 'Agencies',
						contentType: 'page',
						status: 'draft',
						paths: { en: 'solutions/agencies' },
					},
					{
						entryId: 'entry_de',
						name: 'Nur Deutsch',
						contentType: 'page',
						status: 'changed',
						paths: { de: 'nur' },
					},
					{
						entryId: 'entry_nowhere',
						name: 'Nowhere',
						contentType: 'page',
						status: 'draft',
						paths: {},
					},
				],
			}),
			'entries/entry_page': () => ({ content: {}, draftRevision: 1 }),
			'entries/entry_page/prompt': () => ({ content: { a: 1 }, summary: '' }),
		})
		;(win as unknown as { confirm: typeof confirm }).confirm = confirm
		const bridge = createSiteBridge(win, '/cms', {
			pagePath: (path, locale) => `/${locale}/${path}`,
		})
		await vi.waitFor(() =>
			expect(bridge.getState().features).toContain('prompt'),
		)

		const pages = await bridge.pages()
		expect(calls.at(-1)).toMatchObject({ path: 'pages', body: undefined })
		expect(pages).toEqual([
			{
				entryId: 'entry_home',
				name: 'Home',
				contentType: 'page',
				status: 'published',
				path: '',
				url: '/nl/',
				product: null,
				collection: null,
			},
			{
				entryId: 'entry_agencies',
				name: 'Agencies',
				contentType: 'page',
				status: 'draft',
				path: 'solutions/agencies',
				url: '/en/solutions/agencies',
				product: null,
				collection: null,
			},
			{
				entryId: 'entry_de',
				name: 'Nur Deutsch',
				contentType: 'page',
				status: 'changed',
				path: 'nur',
				url: '/de/nur',
				product: null,
				collection: null,
			},
		])

		bridge.openPage(pages[1]!)
		expect(assign).toHaveBeenLastCalledWith('/en/solutions/agencies')
		expect(confirm).not.toHaveBeenCalled()

		await bridge.prompt('Change it')
		bridge.openPage(pages[0]!)
		expect(confirm).toHaveBeenCalled()
		expect(assign).toHaveBeenCalledTimes(1)

		confirm.mockReturnValue(true)
		bridge.openPage(pages[0]!)
		expect(assign).toHaveBeenLastCalledWith('/nl/')
		// Asked once: leaving doesn't ask again.
		expect(bridge.getState().unsaved).toBe(false)

		expect(() =>
			bridge.openPage({ ...pages[1]!, url: 'javascript:alert(1)//h' }),
		).toThrow()
		expect(assign).toHaveBeenLastCalledWith('/nl/')
	})

	describe('openForm', () => {
		const CMS = 'https://content.obelism.studio'
		let codes = 0
		const formSite = (answers: Record<string, (body: any) => unknown> = {}) =>
			site({
				session: () => SESSION,
				form: () => ({ url: `${CMS}/site/form#code=${++codes}` }),
				'entries/entry_page': () => ({
					content: { title: { en: 'Old', nl: 'Oud' } },
					draftRevision: 3,
				}),
				'entries/entry_nav': () => ({
					content: { label: 'Nav' },
					draftRevision: 1,
				}),
				'entries/entry_page/preview': ({ content }) => ({
					entry: { id: 'entry_page', fields: { title: content.title.nl } },
				}),
				'entries/entry_page/prompt': ({ content }) => ({
					content: { ...content, title: { ...content.title, nl: 'Prompt' } },
					summary: 'Changed',
				}),
				...answers,
			})

		// Opens the form in a container, and talks to it as the CMS would.
		const open = async (
			win: Window,
			listeners: Map<string, (event: unknown) => void>,
			bridge: ReturnType<typeof createSiteBridge>,
		) => {
			const container = document.createElement('div')
			document.body.appendChild(container)
			const onReady = vi.fn()
			const onError = vi.fn()
			const handle = bridge.openForm(container, { onReady, onError })
			await vi.waitFor(() =>
				expect(container.querySelector('iframe')).not.toBeNull(),
			)
			const iframe = container.querySelector('iframe')!
			const postMessage = vi.spyOn(iframe.contentWindow!, 'postMessage')
			const receive = (
				data: Record<string, unknown>,
				{ origin = CMS, source = iframe.contentWindow } = {},
			) =>
				listeners.get('message')!({
					origin,
					source,
					data: { source: FORM_SOURCE, ...data },
				})
			const sent = () => postMessage.mock.calls.map(([data]) => data)
			return { container, iframe, handle, onReady, onError, receive, sent }
		}

		it('opens a fresh form, and keeps it and the page in step', async () => {
			const { win, calls, listeners } = formSite()
			const bridge = createSiteBridge(win, '/cms')
			await vi.waitFor(() =>
				expect(bridge.getState().features).toContain('prompt'),
			)
			const updates: unknown[] = []
			bridge.on('update', ({ entry }) => updates.push(entry))

			const form = await open(win, listeners, bridge)
			const formCall = calls.find(({ path }) => path === 'form')!
			expect(formCall.body).toEqual({})
			expect(formCall.headers['x-obelism-content']).toBe('1')
			expect(form.iframe.src).toBe(
				`${CMS}/site/form#code=${codes}&entry=entry_page`,
			)
			expect(form.sent()).toEqual([])

			form.receive({ type: 'ready' })
			expect(form.onReady).toHaveBeenCalled()
			expect(form.sent()).toEqual([
				{
					source: 'obelism-content-bridge',
					type: 'content',
					entryId: 'entry_page',
					content: { title: { en: 'Old', nl: 'Oud' } },
					locale: 'nl',
					selectedUid: null,
				},
			])

			// Messages from elsewhere change nothing.
			const edit = (nl: string) => ({
				type: 'change',
				content: { title: { en: 'Old', nl } },
			})
			form.receive(edit('Evil'), { origin: 'https://evil.test' })
			form.receive(edit('Evil'), { source: window })
			expect(bridge.getState().unsaved).toBe(false)

			// A burst of edits: one undo step, one render once they settle,
			// and nothing sent back.
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
			form.receive(edit('N'))
			vi.advanceTimersByTime(FORM_RENDER_MS - 1)
			form.receive(edit('Ni'))
			vi.advanceTimersByTime(FORM_RENDER_MS - 1)
			form.receive(edit('Nieuw'))
			expect(bridge.getState()).toMatchObject({ unsaved: true, canUndo: true })
			expect(calls.filter(({ path }) => path.endsWith('/preview'))).toEqual([])
			await vi.advanceTimersByTimeAsync(FORM_RENDER_MS)
			await vi.waitFor(() => expect(updates).toHaveLength(1))
			expect(updates).toEqual([
				{ id: 'entry_page', fields: { title: 'Nieuw' } },
			])
			expect(
				calls.filter(({ path }) => path.endsWith('/preview')),
			).toHaveLength(1)
			expect(form.sent()).toHaveLength(1)

			// After a pause, a new step.
			vi.advanceTimersByTime(FORM_BURST_MS)
			form.receive(edit('Nieuwer'))
			vi.useRealTimers()

			// Undo goes back a step, and the form shows it.
			bridge.undo()
			expect(form.sent().at(-1)).toMatchObject({
				content: { title: { en: 'Old', nl: 'Nieuw' } },
			})
			bridge.undo()
			expect(form.sent().at(-1)).toMatchObject({
				content: { title: { en: 'Old', nl: 'Oud' } },
			})
			expect(bridge.getState()).toMatchObject({
				unsaved: false,
				canUndo: false,
			})

			// A prompt too, and the next edit is a step of its own.
			await bridge.prompt('Change the title')
			expect(form.sent().at(-1)).toMatchObject({
				content: { title: { en: 'Old', nl: 'Prompt' } },
			})
			form.receive(edit('Prompt!'))
			bridge.undo()
			expect(form.sent().at(-1)).toMatchObject({
				content: { title: { en: 'Old', nl: 'Prompt' } },
			})

			form.handle.close()
			expect(form.iframe.isConnected).toBe(false)
			form.receive(edit('Closed'))
			expect(form.sent().at(-1)).toMatchObject({
				content: { title: { en: 'Old', nl: 'Prompt' } },
			})

			// Every form gets its own address.
			const again = await open(win, listeners, bridge)
			expect(calls.filter(({ path }) => path === 'form')).toHaveLength(2)
			expect(again.iframe.src).not.toBe(form.iframe.src)
			bridge.destroy()
			expect(again.iframe.isConnected).toBe(false)
		})

		it('shows the variant whose tab the form opens, while the form is open, never saving it', async () => {
			const intro = {
				_type: '_improve',
				_uid: 'b1',
				kind: 'test',
				slug: 'home-intro',
				variants: {
					control: [{ _type: 'intro' }],
					quiet: [{ _type: 'quiet' }],
				},
			}
			const previews: unknown[] = []
			const { win, calls, listeners } = formSite({
				'entries/entry_page': () => ({
					content: { body: [intro] },
					draftRevision: 3,
				}),
				'entries/entry_page/preview': ({ content }) => {
					previews.push(content)
					return { entry: { id: 'entry_page', fields: content } }
				},
			})
			const bridge = createSiteBridge(win, '/cms')
			await vi.waitFor(() =>
				expect(bridge.getState().features).toContain('prompt'),
			)
			bridge.on('update', () => {})
			const form = await open(win, listeners, bridge)
			form.receive({ type: 'ready' })

			const variant = (option: unknown, slug = 'home-intro') => ({
				type: 'variant',
				entryId: 'entry_page',
				kind: 'test',
				slug,
				option,
			})
			form.receive(variant('quiet'), { origin: 'https://evil.test' })
			form.receive(variant(7))
			expect(previews).toEqual([])

			form.receive(variant('quiet'))
			await vi.waitFor(() => expect(previews).toHaveLength(1))
			expect(previews[0]).toEqual({
				body: [{ ...intro, variants: { quiet: [{ _type: 'quiet' }] } }],
			})

			form.receive(variant('control', 'other-test'))
			await vi.waitFor(() => expect(previews).toHaveLength(2))
			expect(previews[1]).toEqual(previews[0])
			expect(bridge.getState().unsaved).toBe(false)

			form.handle.close()
			await vi.waitFor(() => expect(previews).toHaveLength(3))
			expect(previews[2]).toEqual({ body: [intro] })
			expect(calls.some(({ path }) => path.endsWith('/save'))).toBe(false)
		})

		it('keeps the page on the latest render when an earlier answer comes late', async () => {
			const intro = {
				_type: '_improve',
				_uid: 'b1',
				kind: 'test',
				slug: 'home-intro',
				variants: { control: [], quiet: [{ _type: 'quiet' }] },
			}
			let release = () => {}
			const held = new Promise<void>((resolve) => (release = resolve))
			const { win, listeners } = formSite({
				'entries/entry_page': () => ({
					content: { body: [intro] },
					draftRevision: 3,
				}),
				'entries/entry_page/preview': async ({ content }) => {
					if (Object.keys(content.body[0].variants).length === 1) await held
					return { entry: { id: 'entry_page', fields: content } }
				},
			})
			const bridge = createSiteBridge(win, '/cms')
			await vi.waitFor(() =>
				expect(bridge.getState().features).toContain('prompt'),
			)
			const updates: unknown[] = []
			bridge.on('update', ({ entry }) => updates.push(entry))
			const form = await open(win, listeners, bridge)
			form.receive({ type: 'ready' })
			form.receive({
				type: 'variant',
				entryId: 'entry_page',
				kind: 'test',
				slug: 'home-intro',
				option: 'quiet',
			})
			form.handle.close()
			await vi.waitFor(() => expect(updates).toHaveLength(1))
			release()
			await new Promise((resolve) => setTimeout(resolve, 10))
			expect(updates).toEqual([{ id: 'entry_page', fields: { body: [intro] } }])
		})

		it('follows the selection to the entry around it', async () => {
			const { win, calls, listeners } = formSite({
				'entries/entry_page/save': () => ({ draftRevision: 4 }),
				'entries/entry_nav/save': () => ({ draftRevision: 2 }),
			})
			const bridge = createSiteBridge(win, '/cms')
			await vi.waitFor(() =>
				expect(bridge.getState().features).toContain('prompt'),
			)
			const form = await open(win, listeners, bridge)
			form.receive({ type: 'ready' })

			bridge.select('link')
			await vi.waitFor(() =>
				expect(form.sent().at(-1)).toEqual({
					source: 'obelism-content-bridge',
					type: 'content',
					entryId: 'entry_nav',
					content: { label: 'Nav' },
					locale: 'nl',
					selectedUid: 'link',
				}),
			)
			form.receive({ type: 'change', content: { label: 'Menu' } })
			// Said to be of the page: the page's, though the nav is shown.
			form.receive({
				type: 'change',
				entryId: 'entry_page',
				content: { title: { en: 'Old', nl: 'Pagina' } },
			})
			await bridge.save()
			expect(
				calls
					.filter(({ path }) => path.endsWith('/save'))
					.map(({ path, body }) => [path, body.content]),
			).toEqual([
				['entries/entry_page/save', { title: { en: 'Old', nl: 'Pagina' } }],
				['entries/entry_nav/save', { label: 'Menu' }],
			])
			expect(bridge.getState().unsaved).toBe(false)
		})

		it('reports what keeps it from opening', async () => {
			const { win, listeners } = formSite({
				form: () => Response.json({ error: 'No forms here' }, { status: 403 }),
			})
			const bridge = createSiteBridge(win, '/cms')
			const container = document.createElement('div')

			// Before the session says what may be done.
			const early = vi.fn()
			bridge.openForm(container, { onError: early })
			await vi.waitFor(() =>
				expect(early).toHaveBeenCalledWith('You may not edit content here'),
			)

			await vi.waitFor(() =>
				expect(bridge.getState().features).toContain('prompt'),
			)
			const onError = vi.fn()
			bridge.openForm(container, { onError })
			await vi.waitFor(() =>
				expect(onError).toHaveBeenCalledWith('No forms here'),
			)
			expect(container.children).toHaveLength(0)
			expect(listeners.has('message')).toBe(false)
		})

		it('mounts nothing once closed, or replaced by another form', async () => {
			let answer: (value: unknown) => void = () => {}
			const { win, calls } = formSite({
				form: () => new Promise((resolve) => (answer = resolve)),
			})
			const bridge = createSiteBridge(win, '/cms')
			await vi.waitFor(() =>
				expect(bridge.getState().features).toContain('prompt'),
			)
			const first = document.createElement('div')
			const onError = vi.fn()
			const handle = bridge.openForm(first, { onError })
			await vi.waitFor(() =>
				expect(calls.some(({ path }) => path === 'form')).toBe(true),
			)
			handle.close()
			answer({ url: `${CMS}/site/form#code=late` })
			await new Promise((resolve) => setTimeout(resolve, 10))
			expect(first.children).toHaveLength(0)
			expect(onError).not.toHaveBeenCalled()
		})
	})

	it('signs out through the site’s logout', () => {
		const { win } = site({ session: () => SESSION })
		const bridge = createSiteBridge(win, '/cms')
		bridge.signOut()
		expect(win.location.href).toBe('/cms/logout?return_to=%2Fhome')
	})

	it('makes a product page for the product the page shows', async () => {
		document.body.innerHTML = `<main data-cms-product="gid://shopify/Product/42" data-cms-product-handle="mug"></main>`
		const { win, calls, reload } = site({
			session: () => ({ ...SESSION, features: ['prompt', 'create'] }),
			'product-pages': () => ({
				entryId: 'entry_mug',
				path: 'products/mug',
				created: true,
			}),
			pages: () => ({
				pages: [
					{
						entryId: 'entry_mug',
						name: 'Mug',
						contentType: 'productPage',
						status: 'draft',
						paths: { en: 'products/mug' },
						product: { id: 'gid://shopify/Product/42', handle: 'mug' },
					},
				],
			}),
		})
		const bridge = createSiteBridge(win, '/cms', {
			productPath: (handle, locale) => `/${locale}/shop/${handle}`,
		})
		await vi.waitFor(() =>
			expect(bridge.getState().features).toContain('create'),
		)
		expect(bridge.entryId).toBeNull()
		expect(bridge.product).toEqual({
			id: 'gid://shopify/Product/42',
			handle: 'mug',
		})

		expect(await bridge.createProductPage()).toEqual({
			entryId: 'entry_mug',
			path: 'products/mug',
			created: true,
		})
		expect(calls.at(-1)).toMatchObject({
			path: 'product-pages',
			body: { product: { id: 'gid://shopify/Product/42', handle: 'mug' } },
		})
		expect(reload).toHaveBeenCalled()

		const [page] = await bridge.pages()
		expect(page).toMatchObject({
			url: '/en/shop/mug',
			product: { id: 'gid://shopify/Product/42', handle: 'mug' },
		})

		document.body.innerHTML = '<main></main>'
		expect(bridge.product).toBeNull()
		await expect(bridge.createProductPage()).rejects.toThrow(
			'Nothing on this page is marked as a product',
		)
	})

	it('makes a collection page for the collection the page shows', async () => {
		document.body.innerHTML = `<main data-cms-collection="gid://shopify/Collection/7" data-cms-collection-handle="sale"></main>`
		const { win, calls, reload } = site({
			session: () => ({
				...SESSION,
				features: ['prompt', 'create'],
				collectionPath: '/shop/{handle}',
			}),
			'collection-pages': () => ({
				entryId: 'entry_sale',
				path: 'collections/sale',
				created: true,
			}),
			pages: () => ({
				pages: [
					{
						entryId: 'entry_sale',
						name: 'Sale',
						contentType: 'collectionPage',
						status: 'draft',
						paths: { en: 'collections/sale' },
						product: null,
						collection: { id: 'gid://shopify/Collection/7', handle: 'sale' },
					},
				],
			}),
		})
		const bridge = createSiteBridge(win, '/cms')
		await vi.waitFor(() =>
			expect(bridge.getState().features).toContain('create'),
		)
		expect(bridge.product).toBeNull()
		expect(bridge.collection).toEqual({
			id: 'gid://shopify/Collection/7',
			handle: 'sale',
		})

		expect(await bridge.createCollectionPage()).toEqual({
			entryId: 'entry_sale',
			path: 'collections/sale',
			created: true,
		})
		expect(calls.at(-1)).toMatchObject({
			path: 'collection-pages',
			body: {
				collection: { id: 'gid://shopify/Collection/7', handle: 'sale' },
			},
		})
		expect(reload).toHaveBeenCalled()

		// At the environment's collection path.
		const [page] = await bridge.pages()
		expect(page).toMatchObject({
			url: '/shop/sale',
			collection: { id: 'gid://shopify/Collection/7', handle: 'sale' },
		})

		document.body.innerHTML = '<main></main>'
		await expect(bridge.createCollectionPage()).rejects.toThrow(
			'Nothing on this page is marked as a collection',
		)
	})

	it("opens product pages at the environment's product path", async () => {
		const { win } = site({
			session: () => ({ ...SESSION, productPath: '/shop/{handle}' }),
			pages: () => ({
				pages: [
					{
						entryId: 'entry_mug',
						name: 'Mug',
						contentType: 'productPage',
						status: 'draft',
						paths: { en: 'products/mug' },
						product: { id: 'gid://shopify/Product/42', handle: 'mug' },
					},
				],
			}),
		})
		const bridge = createSiteBridge(win, '/cms')
		await vi.waitFor(() =>
			expect(bridge.getState().features).toContain('prompt'),
		)
		const [page] = await bridge.pages()
		expect(page?.url).toBe('/shop/mug')
	})

	it('asks for the clicks of the links the page tags, and tags the ones selected while selecting', async () => {
		document.body.insertAdjacentHTML(
			'beforeend',
			'<button data-numbers-id="menu">Menu</button>' +
				'<main data-cms-entry="entry_home">' +
				'<a data-cms-uid="b_work" data-numbers-id="b_work">Our work</a>' +
				'<a data-cms-uid="b_contact" data-numbers-id="b_contact">Contact</a>' +
				'</main>',
		)
		for (const element of document.querySelectorAll('[data-numbers-id]'))
			element.getBoundingClientRect = () =>
				({ top: 10, bottom: 50, right: 200, width: 100, height: 40 }) as DOMRect
		const stats = {
			b_work: { clicks: 30, clickers: 25, viewers: 100, rate: 0.25 },
			menu: { clicks: 3, clickers: 2, viewers: 4, rate: 0.5 },
		}
		const { win, calls } = site({
			session: () => SESSION,
			stats: () => ({ stats }),
		})
		const bridge = createSiteBridge(win, '/cms')
		await vi.waitFor(() => expect(bridge.getState().stats).toEqual(stats))
		expect(calls.find(({ path }) => path === 'stats')?.body).toEqual({
			uids: ['menu', 'b_work', 'b_contact'],
			entries: expect.arrayContaining(['entry_home']),
		})

		const tags = () =>
			[
				...(document
					.querySelector('[data-obelism-stats]')
					?.shadowRoot?.querySelectorAll('[data-status]') ?? []),
			].map(
				(tag) =>
					`${tag.getAttribute('data-uid')}:${tag.getAttribute('data-status')}`,
			)
		const click = (selector: string) =>
			document
				.querySelector(selector)
				?.dispatchEvent(
					new MouseEvent('click', { bubbles: true, cancelable: true }),
				)

		bridge.setSelecting(true)
		expect(tags()).toEqual([])
		click('[data-cms-uid="b_work"]')
		await vi.waitFor(() => expect(tags()).toEqual(['b_work:rate']))
		// The first stays, to compare with.
		click('[data-cms-uid="b_contact"]')
		await vi.waitFor(() =>
			expect(tags()).toEqual(['b_work:rate', 'b_contact:none']),
		)
		click('[data-numbers-id="menu"]')
		await vi.waitFor(() =>
			expect(tags()).toEqual([
				'menu:counting',
				'b_work:rate',
				'b_contact:none',
			]),
		)
		bridge.setSelecting(false)
		expect(tags()).toEqual([])
		bridge.destroy()
		expect(document.querySelector('[data-obelism-stats]')).toBeNull()
	})

	it('tags every rate on the page with showAllStats, none selected', async () => {
		document.body.insertAdjacentHTML(
			'beforeend',
			'<button data-numbers-id="menu">Menu</button>' +
				'<main data-cms-entry="entry_home">' +
				'<a data-cms-uid="b_work" data-numbers-id="b_work">Our work</a>' +
				'</main>',
		)
		for (const element of document.querySelectorAll('[data-numbers-id]'))
			element.getBoundingClientRect = () =>
				({ top: 10, bottom: 50, right: 200, width: 100, height: 40 }) as DOMRect
		const stats = {
			b_work: { clicks: 30, clickers: 25, viewers: 100, rate: 0.25 },
			menu: { clicks: 3, clickers: 2, viewers: 4, rate: 0.5 },
		}
		const { win } = site({
			session: () => SESSION,
			stats: () => ({ stats }),
		})
		const bridge = createSiteBridge(win, '/cms')
		await vi.waitFor(() => expect(bridge.getState().stats).toEqual(stats))
		const tags = () =>
			[
				...(document
					.querySelector('[data-obelism-stats]')
					?.shadowRoot?.querySelectorAll('[data-status]') ?? []),
			].map((tag) => tag.getAttribute('data-uid'))

		bridge.setSelecting(true)
		expect(tags()).toEqual([])
		bridge.showAllStats(true)
		expect(bridge.getState().statsAll).toBe(true)
		expect(tags()).toEqual(['menu', 'b_work'])
		bridge.showAllStats(false)
		expect(bridge.getState().statsAll).toBe(false)
		expect(tags()).toEqual([])
		bridge.destroy()
	})

	it('tags nothing when the CMS has no stats for the site', async () => {
		document.body.insertAdjacentHTML(
			'beforeend',
			'<a data-numbers-id="hero">Our work</a>',
		)
		const { win, calls } = site({ session: () => SESSION })
		const bridge = createSiteBridge(win, '/cms')
		await vi.waitFor(() =>
			expect(calls.some(({ path }) => path === 'stats')).toBe(true),
		)
		await new Promise((resolve) => setTimeout(resolve, 0))
		bridge.setSelecting(true)
		expect(document.querySelector('[data-obelism-stats]')).toBeNull()
		bridge.destroy()
	})
})
