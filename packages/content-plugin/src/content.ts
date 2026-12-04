import { ContentClient, type ContentClientOptions } from '@obelism/content'

import type { Plugin } from './index'

export type ContentClientFromPluginOptions = Omit<ContentClientOptions, 'token'>

// Content's context tokens live five minutes: ask for the next one 30 s
// before, sharing the request between reads that need it.
const REFRESH_BEFORE_MS = 30 * 1000

// A delivery client for the plugin's own Space environment, as the person
// while they may read there, drafts included. It needs the `token`
// permission: plugin.token() rejects without it. Options are ContentClient's,
// except `token`.
export const createContentClient = (
	plugin: Plugin,
	options: ContentClientFromPluginOptions = {},
): ContentClient => {
	let cached: { token: string; expiresAt: number } | null = null
	let pending: Promise<string> | null = null

	const token = () => {
		if (cached && Date.now() < cached.expiresAt - REFRESH_BEFORE_MS) {
			return cached.token
		}
		pending ??= plugin
			.token()
			.then(({ token, expiresAt }) => {
				cached = { token, expiresAt: Date.parse(expiresAt) }
				return token
			})
			.finally(() => {
				pending = null
			})
		return pending
	}

	return new ContentClient({ ...options, token })
}
