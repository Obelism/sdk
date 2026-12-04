import { describe, expect, expectTypeOf, it } from 'vitest'

import { MANIFEST_SCHEMA } from './index'
import {
	PROTOCOL,
	type ContextMessage,
	type HostMessage,
	type PluginContext,
	type PluginMessage,
	type PluginPermission,
} from './protocol'

describe('protocol', () => {
	it('takes the context Content sends, `type` and `protocol` included', () => {
		const context = {
			type: 'context',
			protocol: PROTOCOL,
			location: 'page',
			pluginId: 'stockists',
			config: { region: 'nl' },
			readOnly: false,
			can: { create: true, publish: false },
			permissions: ['token', 'navigate'],
			space: { spaceId: 'space_1', name: 'Site' },
			environment: 'production',
			theme: 'light',
		} satisfies ContextMessage

		expectTypeOf(context).toExtend<HostMessage>()
		const { permissions: _, ...older } = context
		expectTypeOf(older).toExtend<ContextMessage>()
		expectTypeOf<
			Omit<ContextMessage, 'type' | 'protocol'>
		>().toEqualTypeOf<PluginContext>()
	})

	it('takes the replies Content sends', () => {
		const messages = [
			{ type: 'entryOpened', id: '1' },
			{ type: 'error', id: '2', message: 'Refused', code: 'not_granted' },
			{ type: 'error', message: 'Refused' },
		] satisfies HostMessage[]

		expect(messages).toHaveLength(3)
	})

	it('names the permissions the manifest schema allows', () => {
		expectTypeOf<
			(typeof MANIFEST_SCHEMA.properties.permissions.items.enum)[number]
		>().toEqualTypeOf<PluginPermission>()
	})

	it('takes the messages Content reads', () => {
		const messages = [
			{ type: 'ready' },
			{ type: 'setValue', value: { text: 'hi' } },
			{ type: 'height', height: 320 },
			{ type: 'openLink', url: 'https://example.com' },
			{ type: 'toast', message: 'Saved', tone: 'positive' },
			{ type: 'token', id: '1' },
			{
				type: 'openEntry',
				id: '3',
				entryId: 'entry_1',
				locale: 'nl',
				field: 'coordinates',
			},
			{
				type: 'newEntry',
				id: '2',
				contentType: 'stockist',
				parent: 'stockists',
			},
		] satisfies PluginMessage[]

		expect(messages).toHaveLength(8)
	})
})
