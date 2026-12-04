import { describe, expect, expectTypeOf, it } from 'vitest'

import {
	PROTOCOL,
	type ContextMessage,
	type HostMessage,
	type PluginContext,
	type PluginMessage,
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
			space: { spaceId: 'space_1', name: 'Site' },
			environment: 'production',
			theme: 'light',
		} satisfies ContextMessage

		expectTypeOf(context).toExtend<HostMessage>()
		expectTypeOf<
			Omit<ContextMessage, 'type' | 'protocol'>
		>().toEqualTypeOf<PluginContext>()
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
