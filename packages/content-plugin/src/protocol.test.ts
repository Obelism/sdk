import { describe, expect, expectTypeOf, it } from 'vitest'

import { MANIFEST_SCHEMA } from './index'
import {
	PROTOCOL,
	type ContextMessage,
	type HostMessage,
	type ManifestFieldLocation,
	type PluginContext,
	type PluginFieldType,
	type PluginFieldWidth,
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

	it('takes a field’s display, which older Content leaves out', () => {
		const context = {
			type: 'context',
			protocol: PROTOCOL,
			location: 'field',
			pluginId: 'brand-colour',
			config: {},
			field: {
				apiId: 'colour',
				name: 'Colour',
				type: 'text',
				localized: false,
			},
			value: 'red',
			readOnly: false,
			can: { create: true, publish: false },
			display: 'expanded',
			expandable: true,
			viewportHeight: 640,
			space: { spaceId: 'space_1', name: 'Site' },
			environment: 'production',
			theme: 'dark',
		} satisfies ContextMessage

		expectTypeOf(context).toExtend<HostMessage>()
		const {
			display: _,
			expandable: __,
			viewportHeight: ___,
			...older
		} = context
		expectTypeOf(older).toExtend<ContextMessage>()
	})

	it('takes the replies Content sends', () => {
		const messages = [
			{ type: 'entryOpened', id: '1' },
			{ type: 'displayChanged', id: '4', display: 'expanded' },
			{ type: 'error', id: '2', message: 'Refused', code: 'not_granted' },
			{ type: 'error', message: 'Refused' },
		] satisfies HostMessage[]

		expect(messages).toHaveLength(4)
	})

	it('names the permissions the manifest schema allows', () => {
		expectTypeOf<
			(typeof MANIFEST_SCHEMA.properties.permissions.items.enum)[number]
		>().toEqualTypeOf<PluginPermission>()
	})

	it('names the field location the manifest schema allows', () => {
		const location: ManifestFieldLocation = {
			type: 'field',
			fieldTypes: ['text', 'json'],
			expandable: true,
			width: 'full',
		}
		expect(location.fieldTypes).toEqual(['text', 'json'])
		expectTypeOf<
			(typeof location.fieldTypes)[number]
		>().toEqualTypeOf<PluginFieldType>()
		type Field = (typeof MANIFEST_SCHEMA.properties.locations.items.oneOf)[0]
		expectTypeOf<
			Field['properties']['fieldTypes']['items']['enum'][number]
		>().toEqualTypeOf<PluginFieldType>()
		expectTypeOf<
			Field['properties']['width']['enum'][number]
		>().toEqualTypeOf<PluginFieldWidth>()
	})

	it('takes the messages Content reads', () => {
		const messages = [
			{ type: 'ready' },
			{ type: 'setValue', value: { text: 'hi' } },
			{ type: 'height', height: 320 },
			{ type: 'openLink', url: 'https://example.com' },
			{ type: 'display', id: '4', display: 'expanded' },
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

		expect(messages).toHaveLength(9)
	})
})
