import { ContentClient, type ContentClientOptions } from '@obelism/content'

import type { Plugin } from './index'

export type ContentClientFromPluginOptions = Omit<
	ContentClientOptions,
	'token' | 'space' | 'environment' | 'drafts'
>

// Content's context tokens live five minutes: ask for the next one 30 s
// before, sharing the request between reads that need it.
const REFRESH_BEFORE_MS = 30 * 1000

const TOKEN_HEADER = 'Obelism-Token'

// A delivery client for the plugin's own Space environment, as the person
// while they may read there, drafts included. `source` is a connected
// plugin, or anything else with its `token()`: a backend's own, from the
// token the frame sent it. It needs the `token` permission: plugin.token()
// rejects without it. Options are ContentClient's, except those the token
// decides.
export const createContentClient = (
	source: Pick<Plugin, 'token'>,
	options: ContentClientFromPluginOptions = {},
): ContentClient => {
	let cached: { token: string; expiresAt: number } | null = null
	let pending: Promise<string> | null = null

	const token = () => {
		if (cached && Date.now() < cached.expiresAt - REFRESH_BEFORE_MS) {
			return cached.token
		}
		pending ??= source
			.token()
			.then((next) => {
				cached = { token: next.token, expiresAt: Date.parse(next.expiresAt) }
				return next.token
			})
			.finally(() => {
				pending = null
			})
		return pending
	}

	const send =
		options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args))

	// A token that expired on the way (clock skew, one Content handed out
	// earlier) answers 401: drop it and retry once with a fresh one, so a read
	// doesn't depend on both clocks agreeing.
	const fetchWithRetry: typeof fetch = async (input, init) => {
		const response = await send(input, init)
		if (response.status !== 401) return response
		await response.body?.cancel()
		cached = null
		if (pending) {
			await pending.catch(() => undefined)
			cached = null
		}
		const headers = new Headers(init?.headers)
		headers.set(TOKEN_HEADER, await token())
		return send(input, { ...init, headers })
	}

	return new ContentClient({ ...options, token, fetch: fetchWithRetry })
}
