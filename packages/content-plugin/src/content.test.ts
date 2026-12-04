// @vitest-environment node

import {
	afterEach,
	describe,
	expect,
	expectTypeOf,
	it,
	vi,
	type Mock,
} from 'vitest'

import {
	createContentClient,
	type ContentClientFromPluginOptions,
} from './content'
import { PluginError, type Plugin } from './index'

const FIVE_MINUTES = 5 * 60 * 1000

type TokenSource = Pick<Plugin, 'token'>['token']

const source = (token: TokenSource) => ({ token })

const respond = (): Mock<typeof fetch> =>
	vi.fn<typeof fetch>(async () => Response.json({ items: [], total: 0 }))

const request = (fetchMock: Mock<typeof fetch>, call = 0) => {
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
		const content = createContentClient(source(token), { fetch: fetchMock })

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
			.fn<TokenSource>()
			.mockResolvedValueOnce(issued('jwt_one'))
			.mockResolvedValueOnce(issued('jwt_two'))
		const fetchMock = respond()
		const content = createContentClient(source(token), { fetch: fetchMock })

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
		const content = createContentClient(source(token), { fetch: fetchMock })

		await Promise.all([content.getEntries(), content.getEntries()])

		expect(token).toHaveBeenCalledTimes(1)
		expect(fetchMock).toHaveBeenCalledTimes(2)
	})

	it('takes any token source, such as a backend’s', async () => {
		const fetchMock = respond()
		const content = createContentClient(
			{ token: async () => issued('jwt_backend') },
			{ fetch: fetchMock },
		)

		await content.getEntries()

		expect(request(fetchMock).token).toBe('jwt_backend')
	})

	it('retries a 401 once with a fresh token', async () => {
		const token = vi
			.fn<TokenSource>()
			.mockResolvedValueOnce(issued('jwt_one'))
			.mockResolvedValueOnce(issued('jwt_two'))
		const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
			const sent = new Headers(init?.headers).get('Obelism-Token')
			return sent === 'jwt_two'
				? Response.json({ items: [], total: 0 })
				: new Response(null, { status: 401 })
		})
		const content = createContentClient(source(token), { fetch: fetchMock })

		await content.getEntries()

		expect(token).toHaveBeenCalledTimes(2)
		expect(fetchMock).toHaveBeenCalledTimes(2)
		expect(request(fetchMock, 1).token).toBe('jwt_two')
	})

	it('passes on the plugin’s refusal of a token', async () => {
		const fetchMock = respond()
		const refusal = new PluginError('Not granted', 'not_granted')
		const content = createContentClient(
			{ token: async () => Promise.reject(refusal) },
			{ fetch: fetchMock },
		)

		await expect(content.getEntries()).rejects.toBe(refusal)
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('does not retry a second 401', async () => {
		const token = vi.fn(async () => issued('jwt'))
		const fetchMock = vi.fn<typeof fetch>(
			async () => new Response(null, { status: 401 }),
		)
		const content = createContentClient(source(token), { fetch: fetchMock })

		await expect(content.getEntries()).rejects.toThrow()

		expect(fetchMock).toHaveBeenCalledTimes(2)
	})

	it('passes the client its other options', async () => {
		const fetchMock = respond()
		const content = createContentClient(
			{ token: async () => issued('jwt') },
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

	it('leaves the space, environment and drafts to the token', () => {
		expectTypeOf<ContentClientFromPluginOptions>().not.toHaveProperty('space')
		expectTypeOf<ContentClientFromPluginOptions>().not.toHaveProperty(
			'environment',
		)
		expectTypeOf<ContentClientFromPluginOptions>().not.toHaveProperty('drafts')
		expectTypeOf<ContentClientFromPluginOptions>().toHaveProperty('locale')
	})
})
