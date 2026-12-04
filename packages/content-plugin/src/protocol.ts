// Content's plugin protocol, version 1, as it goes over the frame's port
// (Content's docs/adr/0027): a host posts `obelism:init` with a MessagePort,
// and `HostMessage`s and `PluginMessage`s go over it.

export const PROTOCOL = 1

export type PluginLocation = 'field' | 'page'

export type PluginPermission = 'entry:read' | 'user' | 'token' | 'navigate'

// `not_granted`: the Organization hasn't granted the permission it needs.
// `not_available`: not here (a field asking to navigate). `refused`: Content
// or the person's role said no. `invalid`: the message itself was wrong.
export type PluginErrorCode =
	'not_granted' | 'not_available' | 'refused' | 'invalid'

export type PluginContext = {
	location: PluginLocation
	pluginId: string
	// The environment's settings for the plugin, from its manifest's config.
	config: Record<string, string | number | boolean>
	// For a field: the field, this field's own settings, and its value in
	// `locale`.
	field?:
		| { apiId: string; name: string; type: string; localized: boolean }
		| undefined
	fieldConfig?: Record<string, unknown> | undefined
	value?: unknown
	locale?: string | undefined
	locales?: { code: string; name: string }[] | undefined
	readOnly: boolean
	// What the person may do here: `create` is whether their role may create
	// entries (a field can be read-only for other reasons), and `publish`
	// whether they may publish here (in a reviewed environment, admins only).
	// Neither asks for a permission.
	can: { create: boolean; publish: boolean }
	// The permissions the Organization granted: the installed manifest's,
	// which lag the one you serve until an admin accepts the update. Older
	// Content leaves it out: then they're unknown.
	permissions?: Array<PluginPermission> | undefined
	space: { spaceId: string; name: string }
	environment: string
	theme: 'light' | 'dark'
	// With the `entry:read` permission.
	entry?: PluginEntry | undefined
	// With the `user` permission.
	user?: { id: string; name: string | null; role: string } | undefined
}

export type PluginEntry = {
	entryId: string
	contentType: string | null
	draft: Record<string, unknown>
}

export type ToastTone = 'neutral' | 'positive' | 'negative'

export type ContextMessage = {
	type: 'context'
	protocol: typeof PROTOCOL
} & PluginContext

export type HostMessage =
	| ContextMessage
	| { type: 'value'; value: unknown }
	| { type: 'entry'; entry: PluginEntry }
	| { type: 'token'; id: string; token: string; expiresAt: string }
	| { type: 'entryCreated'; id: string; entryId: string | null }
	| { type: 'entryOpened'; id: string }
	| {
			type: 'error'
			id?: string | undefined
			message: string
			code?: PluginErrorCode | undefined
	  }

export type OpenEntryRequest = {
	entryId: string
	locale?: string | undefined
	field?: string | undefined
}

export type NewEntryRequest = {
	contentType: string
	parent?: string | undefined
}

export type PluginMessage =
	| { type: 'ready' }
	| { type: 'setValue'; value: unknown }
	| { type: 'height'; height: number }
	| { type: 'openLink'; url: string }
	| { type: 'toast'; message: string; tone?: ToastTone | undefined }
	| { type: 'token'; id: string }
	| ({ type: 'openEntry'; id?: string | undefined } & OpenEntryRequest)
	| ({ type: 'newEntry'; id: string } & NewEntryRequest)
