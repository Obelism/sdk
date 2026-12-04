// The plugin side of Obelism Content's plugin protocol, version 1 (Content's
// docs/adr/0027). Content frames the plugin's page, posts
// `{ type: 'obelism:init', protocol: 1 }` with a MessagePort once, from its
// own origin, and everything after goes over that port.

import { PROTOCOL } from './protocol'
import type {
	HostMessage,
	PluginContext,
	PluginEntry,
	PluginErrorCode,
	PluginPermission,
	ToastTone,
} from './protocol'

export {
	PROTOCOL,
	type PluginContext,
	type PluginEntry,
	type PluginErrorCode,
	type PluginLocation,
	type PluginPermission,
	type ToastTone,
} from './protocol'

// What a request to Content rejects with: the host's message, and its `code`
// when Content sends one.
export class PluginError extends Error {
	code?: PluginErrorCode | undefined

	constructor(message: string, code?: PluginErrorCode) {
		super(message)
		this.name = 'PluginError'
		this.code = code
	}
}

export type Plugin = {
	readonly context: PluginContext
	// A field's new value: an unsaved change the editor reviews and saves.
	// JSON, up to 1 MB. Ignored while read-only.
	setValue: (value: unknown) => void
	// The frame's height in pixels (0–4000). connect() keeps it in step
	// with the page's own unless `autoHeight: false`.
	setHeight: (height: number) => void
	openLink: (url: string) => void
	toast: (message: string, tone?: ToastTone) => void
	// A five-minute token for the plugin's backend, with the `token`
	// permission (verify it with @obelism/content-plugin/server). Rejects
	// with a PluginError, code `not_granted`, without asking Content when
	// `context.permissions` lacks `token`.
	token: () => Promise<{ token: string; expiresAt: string }>
	// Opens an entry's form in Content, in `locale`, at the field with apiId
	// `field`. On a page, with the `navigate` permission; an entry outside the
	// plugin's environment gets a toast instead. Resolves once Content opens
	// it; rejects with a PluginError when it doesn't (`not_granted` without
	// asking when `context.permissions` lacks `navigate`). Content that sends
	// no `context.permissions` doesn't answer: then it resolves once asked.
	openEntry: (
		entryId: string,
		options?: { locale?: string | undefined; field?: string | undefined },
	) => Promise<void>
	// Opens Content's New entry dialog for `contentType`, in the folder
	// `parent` (its entry id or path): the person creates the entry, with
	// their own role, not the plugin. On a page, with the `navigate`
	// permission. Resolves with the new entry's id, or null when cancelled;
	// rejects with a PluginError when Content refuses (message `Refused`),
	// or `not_granted` without asking when `context.permissions` lacks
	// `navigate`.
	newEntry: (options: {
		contentType: string
		parent?: string | undefined
	}) => Promise<string | null>
	// The value changed in the form (another language, undo, a restore).
	onValue: (listener: (value: unknown) => void) => () => void
	// The entry changed, with `entry:read`.
	onEntry: (listener: (entry: PluginEntry) => void) => () => void
	// The context changed (the language, read-only).
	onContext: (listener: (context: PluginContext) => void) => () => void
	disconnect: () => void
}

export type ConnectOptions = {
	// Content's origin; `obelism:init` from any other origin, or from a
	// window other than the frame's parent, is ignored. Pass
	// `http://localhost:8789` to build against a local Content.
	origin?: string
	autoHeight?: boolean
	timeout?: number
	window?: Window
}

export const CONTENT_ORIGIN = 'https://content.obelism.studio'

const listeners = <T>() => {
	const set = new Set<(value: T) => void>()
	return {
		add: (listener: (value: T) => void) => {
			set.add(listener)
			return () => {
				set.delete(listener)
			}
		},
		emit: (value: T) => {
			for (const listener of set) listener(value)
		},
	}
}

// Waits for Content's `obelism:init`, says `ready`, and resolves once the
// context arrives.
export const connect = (options: ConnectOptions = {}): Promise<Plugin> => {
	const target = options.window ?? window
	const origin = options.origin ?? CONTENT_ORIGIN
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			target.removeEventListener('message', onInit)
			reject(new Error('Content never connected: is this page in its frame?'))
		}, options.timeout ?? 10_000)

		const onInit = (event: MessageEvent) => {
			if (event.origin !== origin || event.source !== target.parent) return
			const data = event.data as { type?: unknown; protocol?: unknown }
			if (data?.type !== 'obelism:init' || data.protocol !== PROTOCOL) return
			const port = event.ports[0]
			if (!port) return
			target.removeEventListener('message', onInit)
			clearTimeout(timer)
			resolve(open(port, target, options.autoHeight !== false))
		}
		target.addEventListener('message', onInit)
	}).then((plugin) => plugin as Plugin)
}

const open = (port: MessagePort, target: Window, autoHeight: boolean) =>
	new Promise<Plugin>((resolve) => {
		const value = listeners<unknown>()
		const entry = listeners<PluginEntry>()
		const contextChanged = listeners<PluginContext>()
		type Reply = Extract<
			HostMessage,
			{ type: 'token' | 'entryCreated' | 'entryOpened' }
		>
		const pending = new Map<
			string,
			{
				reply: Reply['type']
				resolve: (message: Reply) => void
				reject: (error: PluginError) => void
			}
		>()
		let context: PluginContext | null = null
		let observer: ResizeObserver | undefined
		const send = (message: unknown) => port.postMessage(message)
		const request = <T extends Reply['type']>(
			message: { type: string } & Record<string, unknown>,
			reply: T,
		) =>
			new Promise<Extract<Reply, { type: T }>>((resolveReply, rejectReply) => {
				const id = Math.random().toString(36).slice(2)
				pending.set(id, {
					reply,
					resolve: resolveReply as (message: Reply) => void,
					reject: rejectReply,
				})
				send({ ...message, id })
			})
		const notGranted = (permission: PluginPermission) =>
			context?.permissions && !context.permissions.includes(permission)
				? Promise.reject(
						new PluginError(
							`The Organization hasn't granted the ${permission} permission`,
							'not_granted',
						),
					)
				: null

		const plugin: Plugin = {
			get context() {
				return context!
			},
			setValue: (next) => send({ type: 'setValue', value: next }),
			setHeight: (height) => send({ type: 'height', height }),
			openLink: (url) => send({ type: 'openLink', url }),
			toast: (message, tone = 'neutral') =>
				send({ type: 'toast', message, tone }),
			token: () =>
				notGranted('token') ??
				request({ type: 'token' }, 'token').then(({ token, expiresAt }) => ({
					token,
					expiresAt,
				})),
			openEntry: (entryId, options = {}) => {
				const message = {
					type: 'openEntry',
					entryId,
					...(options.locale === undefined ? {} : { locale: options.locale }),
					...(options.field === undefined ? {} : { field: options.field }),
				}
				if (!context?.permissions) {
					send(message)
					return Promise.resolve()
				}
				return (
					notGranted('navigate') ??
					request(message, 'entryOpened').then(() => undefined)
				)
			},
			newEntry: ({ contentType, parent }) =>
				notGranted('navigate') ??
				request(
					{
						type: 'newEntry',
						contentType,
						...(parent === undefined ? {} : { parent }),
					},
					'entryCreated',
				).then(({ entryId }) => entryId),
			onValue: value.add,
			onEntry: entry.add,
			onContext: contextChanged.add,
			disconnect: () => {
				observer?.disconnect()
				port.close()
			},
		}

		port.onmessage = ({ data }: MessageEvent<HostMessage>) => {
			switch (data?.type) {
				case 'context': {
					const { type: _, protocol: __, ...next } = data
					const first = context === null
					context = next
					if (first) resolve(plugin)
					else contextChanged.emit(next)
					return
				}
				case 'value':
					if (context) context = { ...context, value: data.value }
					value.emit(data.value)
					return
				case 'entry':
					if (context) context = { ...context, entry: data.entry }
					entry.emit(data.entry)
					return
				case 'token':
				case 'entryCreated':
				case 'entryOpened': {
					const waiting = pending.get(data.id)
					if (waiting?.reply !== data.type) return
					pending.delete(data.id)
					waiting.resolve(data)
					return
				}
				case 'error':
					if (data.id) {
						pending
							.get(data.id)
							?.reject(new PluginError(data.message, data.code))
						pending.delete(data.id)
					}
			}
		}
		port.start()

		if (autoHeight && typeof ResizeObserver !== 'undefined') {
			const body = target.document.documentElement
			observer = new ResizeObserver(() =>
				plugin.setHeight(Math.ceil(body.scrollHeight)),
			)
			observer.observe(body)
		}
		send({ type: 'ready' })
	})

// A manifest's JSON Schema, for an editor to check one as it is written.
export const MANIFEST_SCHEMA = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	title: 'Obelism Content plugin manifest',
	type: 'object',
	required: ['id', 'name', 'url', 'locations'],
	properties: {
		id: { type: 'string', pattern: '^[a-z][a-z0-9-]{1,62}$' },
		name: { type: 'string', minLength: 1, maxLength: 64 },
		url: { type: 'string', format: 'uri', pattern: '^https://' },
		locations: {
			type: 'array',
			minItems: 1,
			items: {
				oneOf: [
					{
						type: 'object',
						required: ['type', 'fieldTypes'],
						properties: {
							type: { const: 'field' },
							fieldTypes: {
								type: 'array',
								minItems: 1,
								items: {
									enum: [
										'text',
										'textarea',
										'richtext',
										'number',
										'boolean',
										'datetime',
										'select',
										'asset',
										'reference',
										'link',
										'shopify',
										'json',
									],
								},
							},
						},
					},
					{
						type: 'object',
						required: ['type', 'title'],
						properties: {
							type: { const: 'page' },
							title: { type: 'string', minLength: 1, maxLength: 64 },
						},
					},
				],
			},
		},
		permissions: {
			type: 'array',
			items: { enum: ['entry:read', 'user', 'token', 'navigate'] },
		},
		config: {
			type: 'object',
			required: ['type', 'properties'],
			properties: {
				type: { const: 'object' },
				properties: {
					type: 'object',
					additionalProperties: {
						type: 'object',
						required: ['type'],
						properties: {
							type: { enum: ['string', 'number', 'boolean'] },
							title: { type: 'string' },
							description: { type: 'string' },
							enum: { type: 'array', items: { type: 'string' } },
						},
					},
				},
				required: { type: 'array', items: { type: 'string' } },
			},
		},
		// As a model file holds them; a field's `editor` may only be this
		// plugin. Content checks the rest.
		contentTypes: {
			type: 'array',
			maxItems: 5,
			items: {
				type: 'object',
				required: ['apiId', 'name', 'kind', 'description', 'fields'],
				properties: {
					apiId: { type: 'string', pattern: '^[a-z][a-zA-Z0-9_]{0,63}$' },
					name: { type: 'string', minLength: 1, maxLength: 256 },
					kind: { enum: ['page', 'data', 'block'] },
					description: { type: 'string', maxLength: 1024, pattern: '\\S' },
					fields: { type: 'array', maxItems: 200, items: { type: 'object' } },
				},
			},
		},
	},
} as const
