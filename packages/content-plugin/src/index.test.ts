import { describe, expect, it } from 'vitest'

import { connect, CONTENT_ORIGIN } from './index'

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
	space: { spaceId: 's', name: 'Site' },
	environment: 'develop',
	theme: 'light',
}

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
		plugin.openEntry('e1')
		expect(await sent).toEqual({ type: 'openEntry', entryId: 'e1' })

		sent = next(port)
		plugin.openEntry('e1', { locale: 'nl', field: 'coordinates' })
		expect(await sent).toEqual({
			type: 'openEntry',
			entryId: 'e1',
			locale: 'nl',
			field: 'coordinates',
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

	it('ignores an init from another origin', async () => {
		const connecting = connect({ autoHeight: false, timeout: 50 })
		init('https://evil.example.com')
		await expect(connecting).rejects.toThrow('never connected')
	})
})
