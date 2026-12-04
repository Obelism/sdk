// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createContentClient } from './content'
import type { Plugin } from './index'

const FIVE_MINUTES = 5 * 60 * 1000

const plugin = (token: Plugin['token']) => ({ token }) as Plugin

const respond = () =>
	vi.fn<typeof fetch>(async () => Response.json({ items: [], total: 0 }))

const request = (fetchMock: ReturnType<typeof respond>, call = 0) => {
	const [url, init] = fetchMock.mock.calls[call]!
	return {
		url: new URL(String(url)),
		token: new Headers(init?.headers).get('Obelism-Token'),
	}
}

const issued = (token: string) => ({
	token,
	expiresAt: new Date(Date.now() + FIVE_MINUTES).toISOString(),
})

afterEach(() => {
	vi.useRealTimers()
})

describe('createContentClient', () => {
	it('takes one context token for reads within its life', async () => {
		const token = vi.fn(async () => issued('jwt_one'))
		const fetchMock = respond()
		const content = createContentClient(plugin(token), { fetch: fetchMock })

		await content.getEntries()
		await content.getEntries()

		expect(token).toHaveBeenCalledTimes(1)
		expect(fetchMock).toHaveBeenCalledTimes(2)
		expect(request(fetchMock, 0).token).toBe('jwt_one')
		expect(request(fetchMock, 1).token).toBe('jwt_one')
		expect(request(fetchMock, 0).url.pathname).toBe('/api/delivery/v1/entries')
	})

	it('refreshes the token 30 seconds before it expires', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		vi.setSystemTime(new Date('2026-12-04T12:00:00.000Z'))
		const token = vi
			.fn<Plugin['token']>()
			.mockResolvedValueOnce(issued('jwt_one'))
			.mockResolvedValueOnce(issued('jwt_two'))
		const fetchMock = respond()
		const content = createContentClient(plugin(token), { fetch: fetchMock })

		await content.getEntries()
		vi.setSystemTime(new Date(Date.now() + 4 * 60 * 1000))
		await content.getEntries()
		expect(token).toHaveBeenCalledTimes(1)

		vi.setSystemTime(new Date(Date.now() + 31 * 1000))
		await content.getEntries()
		expect(token).toHaveBeenCalledTimes(2)
		expect(request(fetchMock, 2).token).toBe('jwt_two')
	})

	it('shares one token request between concurrent reads', async () => {
		const token = vi.fn(async () => issued('jwt_one'))
		const fetchMock = respond()
		const content = createContentClient(plugin(token), { fetch: fetchMock })

		await Promise.all([content.getEntries(), content.getEntries()])

		expect(token).toHaveBeenCalledTimes(1)
		expect(fetchMock).toHaveBeenCalledTimes(2)
	})

	it('passes the client its other options', async () => {
		const fetchMock = respond()
		const content = createContentClient(
			plugin(async () => issued('jwt')),
			{
				fetch: fetchMock,
				url: 'https://content.example.com',
				locale: 'nl',
			},
		)

		await content.getEntries()

		const { url } = request(fetchMock)
		expect(url.origin).toBe('https://content.example.com')
		expect(url.searchParams.get('locale')).toBe('nl')
	})
})
