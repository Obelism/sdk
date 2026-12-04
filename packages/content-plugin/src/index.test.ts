import { afterEach, describe, expect, it } from 'vitest'

import { connect, CONTENT_ORIGIN, PluginError } from './index'

const init = (origin = CONTENT_ORIGIN) => {
	const channel = new MessageChannel()
	window.dispatchEvent(
		new MessageEvent('message', {
			origin,
			data: { type: 'obelism:init', protocol: 1 },
			ports: [channel.port2],
			source: window.parent,
		}),
	)
	return channel.port1
}

const next = (port: MessagePort) =>
	new Promise<Record<string, unknown>>((resolve) => {
		port.onmessage = ({ data }) => resolve(data)
	})

const CONTEXT = {
	type: 'context',
	protocol: 1,
	location: 'field',
	pluginId: 'brand-colour',
	config: {},
	value: 'red',
	readOnly: false,
	can: { create: true, publish: false },
	permissions: ['token', 'navigate'],
	space: { spaceId: 's', name: 'Site' },
	environment: 'develop',
	theme: 'light',
}

class TestResizeObserver {
	static all: TestResizeObserver[] = []
	readonly callback: ResizeObserverCallback
	readonly observed = new Set<Element>()

	constructor(callback: ResizeObserverCallback) {
		this.callback = callback
		TestResizeObserver.all.push(this)
	}

	observe(element: Element) {
		this.observed.add(element)
	}

	unobserve(element: Element) {
		this.observed.delete(element)
	}

	disconnect() {
		this.observed.clear()
	}

	trigger() {
		this.callback([], this as unknown as ResizeObserver)
	}
}

const stubResizeObserver = () => {
	TestResizeObserver.all = []
	Object.assign(globalThis, { ResizeObserver: TestResizeObserver })
	return TestResizeObserver.all
}

const setBodyHeight = (height: number) => {
	document.body.getBoundingClientRect = () => ({ top: 0, height }) as DOMRect
}

const addChild = (bottom: number) => {
	const child = document.createElement('div')
	child.getBoundingClientRect = () => ({ top: 0, bottom }) as DOMRect
	document.body.appendChild(child)
	return child
}

const wait = () => new Promise((resolve) => setTimeout(resolve, 10))

afterEach(() => {
	document.body.replaceChildren()
	document.body.removeAttribute('style')
	Reflect.deleteProperty(document.body, 'getBoundingClientRect')
	Reflect.deleteProperty(globalThis, 'ResizeObserver')
})

describe('connect', () => {
	it('speaks to Content over its port', async () => {
		const connecting = connect({ autoHeight: false })
		const port = init()
		expect(await next(port)).toEqual({ type: 'ready' })
		port.postMessage(CONTEXT)
		const plugin = await connecting
		expect(plugin.context.value).toBe('red')

		const sent = next(port)
		plugin.setValue('blue')
		expect(await sent).toEqual({ type: 'setValue', value: 'blue' })

		const values: unknown[] = []
		plugin.onValue((value) => values.push(value))
		port.postMessage({ type: 'value', value: 'green' })
		await new Promise((resolve) => setTimeout(resolve, 10))
		expect(values).toEqual(['green'])
		expect(plugin.context.value).toBe('green')

		const asked = next(port)
		const token = plugin.token()
		const { id } = (await asked) as { id: string }
		port.postMessage({ type: 'token', id, token: 'jwt', expiresAt: 'later' })
		expect(await token).toEqual({ token: 'jwt', expiresAt: 'later' })
		plugin.disconnect()
	})

	it('opens entries and Content’s New entry dialog', async () => {
		const connecting = connect({ autoHeight: false })
		const port = init()
		await next(port)
		port.postMessage({ ...CONTEXT, location: 'page' })
		const plugin = await connecting

		let sent = next(port)
		let opened = plugin.openEntry('e1')
		const open = (await sent) as { id: string }
		expect(open).toEqual({ type: 'openEntry', entryId: 'e1', id: open.id })
		port.postMessage({ type: 'entryOpened', id: open.id })
		await expect(opened).resolves.toBeUndefined()

		sent = next(port)
		opened = plugin.openEntry('e1', { locale: 'nl', field: 'coordinates' })
		const openAt = (await sent) as { id: string }
		expect(openAt).toEqual({
			type: 'openEntry',
			entryId: 'e1',
			locale: 'nl',
			field: 'coordinates',
			id: openAt.id,
		})
		port.postMessage({
			type: 'error',
			id: openAt.id,
			message: 'Not in this environment',
			code: 'refused',
		})
		const refused = await opened.catch((error: unknown) => error)
		expect(refused).toBeInstanceOf(PluginError)
		expect(refused).toMatchObject({
			message: 'Not in this environment',
			code: 'refused',
		})

		sent = next(port)
		let created = plugin.newEntry({ contentType: 'stockist' })
		const asked = (await sent) as { id: string }
		expect(asked).toEqual({
			type: 'newEntry',
			contentType: 'stockist',
			id: asked.id,
		})
		port.postMessage({ type: 'entryCreated', id: asked.id, entryId: 'e2' })
		expect(await created).toBe('e2')

		sent = next(port)
		created = plugin.newEntry({ contentType: 'stockist', parent: 'stockists' })
		const cancelled = (await sent) as { id: string; parent: string }
		expect(cancelled.parent).toBe('stockists')
		port.postMessage({ type: 'entryCreated', id: cancelled.id, entryId: null })
		expect(await created).toBeNull()

		sent = next(port)
		created = plugin.newEntry({ contentType: 'stockist' })
		const { id } = (await sent) as { id: string }
		port.postMessage({ type: 'error', id, message: 'Readers can’t create' })
		await expect(created).rejects.toThrow('Readers can’t create')
		plugin.disconnect()
	})

	it('refuses without asking what the Organization hasn’t granted', async () => {
		const connecting = connect({ autoHeight: false })
		const port = init()
		await next(port)
		port.postMessage({ ...CONTEXT, location: 'page', permissions: [] })
		const plugin = await connecting

		const sent: unknown[] = []
		port.onmessage = ({ data }) => sent.push(data)
		const refusals = await Promise.all(
			[
				plugin.openEntry('e1'),
				plugin.newEntry({ contentType: 'stockist' }),
				plugin.token(),
			].map((request) => request.catch((error: unknown) => error)),
		)
		for (const refusal of refusals) {
			expect(refusal).toBeInstanceOf(PluginError)
			expect(refusal).toHaveProperty('code', 'not_granted')
		}
		expect(refusals.map((refusal) => (refusal as Error).message)).toEqual([
			"navigate isn't granted to this plugin",
			"navigate isn't granted to this plugin",
			"token isn't granted to this plugin",
		])
		await new Promise((resolve) => setTimeout(resolve, 10))
		expect(sent).toEqual([])
		plugin.disconnect()
	})

	it('asks Content when it doesn’t say what it granted', async () => {
		const connecting = connect({ autoHeight: false })
		const port = init()
		await next(port)
		const { permissions: _, ...older } = CONTEXT
		port.postMessage({ ...older, location: 'page' })
		const plugin = await connecting

		let sent = next(port)
		await expect(plugin.openEntry('e1')).resolves.toBeUndefined()
		expect(await sent).toEqual({ type: 'openEntry', entryId: 'e1' })

		sent = next(port)
		const created = plugin.newEntry({ contentType: 'stockist' })
		const { id } = (await sent) as { id: string }
		port.postMessage({ type: 'error', id, message: 'Refused' })
		const refused = await created.catch((error: unknown) => error)
		expect(refused).toBeInstanceOf(PluginError)
		expect(refused).toMatchObject({ message: 'Refused', code: undefined })

		sent = next(port)
		void plugin.token().catch(() => undefined)
		expect(await sent).toMatchObject({ type: 'token' })
		plugin.disconnect()
	})

	it('answers a token beside a pending newEntry', async () => {
		const connecting = connect({ autoHeight: false })
		const port = init()
		await next(port)
		port.postMessage({ ...CONTEXT, location: 'page' })
		const plugin = await connecting

		let sent = next(port)
		const created = plugin.newEntry({ contentType: 'stockist' })
		const entryRequest = (await sent) as { id: string }
		sent = next(port)
		const token = plugin.token()
		const tokenRequest = (await sent) as { id: string }

		port.postMessage({
			type: 'token',
			id: tokenRequest.id,
			token: 'jwt',
			expiresAt: 'later',
		})
		expect(await token).toEqual({ token: 'jwt', expiresAt: 'later' })
		port.postMessage({
			type: 'entryCreated',
			id: entryRequest.id,
			entryId: 'e3',
		})
		expect(await created).toBe('e3')
		plugin.disconnect()
	})

	it('expands and collapses where Content offers it', async () => {
		const connecting = connect({ autoHeight: false })
		const port = init()
		await next(port)
		port.postMessage({
			...CONTEXT,
			display: 'inline',
			expandable: true,
			viewportHeight: 600,
		})
		const plugin = await connecting

		const displays: (string | undefined)[] = []
		plugin.onContext((context) => displays.push(context.display))

		let sent = next(port)
		const expanding = plugin.expand()
		const asked = (await sent) as { id: string }
		expect(asked).toEqual({
			type: 'display',
			display: 'expanded',
			id: asked.id,
		})
		port.postMessage({
			type: 'displayChanged',
			id: asked.id,
			display: 'expanded',
		})
		await expect(expanding).resolves.toBeUndefined()
		expect(plugin.context.display).toBe('expanded')

		sent = next(port)
		const collapsing = plugin.collapse()
		const again = (await sent) as { id: string }
		expect(again).toEqual({ type: 'display', display: 'inline', id: again.id })
		port.postMessage({
			type: 'displayChanged',
			id: again.id,
			display: 'inline',
		})
		await expect(collapsing).resolves.toBeUndefined()
		expect(plugin.context.display).toBe('inline')
		expect(displays).toEqual(['expanded', 'inline'])
		plugin.disconnect()
	})

	it('refuses to expand where it isn’t available, without asking', async () => {
		const connecting = connect({ autoHeight: false })
		const port = init()
		await next(port)
		port.postMessage({ ...CONTEXT, display: 'inline', expandable: false })
		const plugin = await connecting

		const sent: unknown[] = []
		port.onmessage = ({ data }) => sent.push(data)
		const refused = await plugin.expand().catch((error: unknown) => error)
		expect(refused).toBeInstanceOf(PluginError)
		expect(refused).toMatchObject({
			message: "Expanding isn't available here",
			code: 'not_available',
		})
		await expect(plugin.collapse()).rejects.toMatchObject({
			code: 'not_available',
		})

		// Older Content: no `expandable` at all.
		port.postMessage({ ...CONTEXT, display: 'inline' })
		await wait()
		await expect(plugin.expand()).rejects.toMatchObject({
			code: 'not_available',
		})
		await wait()
		expect(sent).toEqual([])
		plugin.disconnect()
	})

	it('collapses on Escape while expanded, leaving one it didn’t get', async () => {
		const connecting = connect({ autoHeight: false })
		const port = init()
		await next(port)
		port.postMessage({ ...CONTEXT, display: 'expanded', expandable: true })
		const plugin = await connecting

		const sent: unknown[] = []
		port.onmessage = ({ data }) => sent.push(data)

		window.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Escape', repeat: true }),
		)
		const handled = new KeyboardEvent('keydown', {
			key: 'Escape',
			cancelable: true,
		})
		handled.preventDefault()
		window.dispatchEvent(handled)
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
		await wait()
		expect(sent).toEqual([])

		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
		await wait()
		expect(sent).toHaveLength(1)
		const asked = sent[0] as { id: string }
		expect(asked).toEqual({ type: 'display', display: 'inline', id: asked.id })

		port.postMessage({
			type: 'displayChanged',
			id: asked.id,
			display: 'inline',
		})
		port.postMessage({ ...CONTEXT, display: 'inline', expandable: true })
		await wait()
		sent.length = 0
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
		await wait()
		expect(sent).toEqual([])
		plugin.disconnect()
	})

	it('reports the content’s height, shrinking with it', async () => {
		const observers = stubResizeObserver()
		document.body.style.margin = '8px 0 12px'
		setBodyHeight(800)
		const connecting = connect()
		const port = init()
		await next(port)
		port.postMessage(CONTEXT)
		const plugin = await connecting
		expect(TestResizeObserver.all).toHaveLength(1)

		let sent = next(port)
		observers[0]!.trigger()
		expect(await sent).toEqual({ type: 'height', height: 820 })

		setBodyHeight(200)
		sent = next(port)
		observers[0]!.trigger()
		expect(await sent).toEqual({ type: 'height', height: 220 })
		plugin.disconnect()
	})

	it('takes a child’s height even when it overflows the body', async () => {
		const observers = stubResizeObserver()
		setBodyHeight(300)
		const child = addChild(900)
		const connecting = connect()
		const port = init()
		await next(port)
		port.postMessage(CONTEXT)
		const plugin = await connecting
		expect(observers[0]!.observed).toEqual(new Set([document.body, child]))

		const sent = next(port)
		observers[0]!.trigger()
		expect(await sent).toEqual({ type: 'height', height: 900 })
		plugin.disconnect()
	})

	it('shrinks even when the body fills the frame', async () => {
		const observers = stubResizeObserver()
		document.body.style.minHeight = '100vh'
		setBodyHeight(500)
		addChild(200)
		const connecting = connect()
		const port = init()
		await next(port)
		port.postMessage(CONTEXT)
		const plugin = await connecting

		const sent = next(port)
		observers[0]!.trigger()
		expect(await sent).toEqual({ type: 'height', height: 200 })
		plugin.disconnect()
	})

	it('watches a child added after it connected', async () => {
		const observers = stubResizeObserver()
		setBodyHeight(500)
		const connecting = connect()
		const port = init()
		await next(port)
		port.postMessage(CONTEXT)
		const plugin = await connecting

		const sent: unknown[] = []
		port.onmessage = ({ data }) => sent.push(data)
		const child = addChild(640)
		await wait()
		expect(observers[0]!.observed.has(child)).toBe(true)
		expect(sent).toEqual([{ type: 'height', height: 640 }])
		plugin.disconnect()
	})

	it('holds its height while expanded and reports it again inline', async () => {
		const observers = stubResizeObserver()
		setBodyHeight(500)
		const connecting = connect()
		const port = init()
		await next(port)
		port.postMessage({ ...CONTEXT, display: 'expanded', expandable: true })
		const plugin = await connecting

		const sent: unknown[] = []
		port.onmessage = ({ data }) => sent.push(data)
		observers[0]!.trigger()
		await wait()
		expect(sent).toEqual([])

		setBodyHeight(480)
		const reported = next(port)
		port.postMessage({ ...CONTEXT, display: 'inline', expandable: true })
		expect(await reported).toEqual({ type: 'height', height: 480 })
		plugin.disconnect()
	})

	it('ignores an init from another origin', async () => {
		const connecting = connect({ autoHeight: false, timeout: 50 })
		init('https://evil.example.com')
		await expect(connecting).rejects.toThrow('never connected')
	})
})
