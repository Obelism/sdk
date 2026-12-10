// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ContentBridge, SitePage } from './contract'
import { SHARED_LABELS } from './labels'
import { createPagesPicker } from './pagesPicker'

const page = (entryId: string, name: string, path: string): SitePage => ({
	entryId,
	name,
	contentType: 'page',
	status: 'published',
	path,
	url: `/${path}`,
	product: null,
	collection: null,
})

const PAGES = [
	page('home', 'Home', ''),
	page('a1', 'Wallet', 'article/wallet'),
	page('a2', 'Joins', 'article/joins'),
	page('a3', 'Year', 'article/2024/year'),
	page('a4', 'Launch', 'article/launch'),
	page('pricing', 'Pricing', 'pricing'),
	page('solo', 'Agencies', 'solutions/agencies'),
]

const setup = async (entryId = 'home') => {
	const bridge = {
		entryId,
		pages: vi.fn(async () => PAGES),
		openPage: vi.fn(),
	}
	const onClose = vi.fn()
	const picker = createPagesPicker(
		document,
		bridge as unknown as ContentBridge,
		SHARED_LABELS,
		{ onLoad: () => {}, onClose },
	)
	document.body.append(picker.search, picker.list, picker.note)
	await picker.fetch()
	picker.reset()
	const options = () => [...picker.list.querySelectorAll('li')]
	const titles = () =>
		options().map(
			(option) => option.querySelector('.option-text span')?.textContent,
		)
	const active = () =>
		options().findIndex((o) => o.classList.contains('active'))
	const key = (name: string) =>
		picker.search.dispatchEvent(
			new KeyboardEvent('keydown', { key: name, cancelable: true }),
		)
	const type = (text: string) => {
		picker.search.value = text
		picker.search.dispatchEvent(new Event('input'))
	}
	return { picker, bridge, onClose, options, titles, active, key, type }
}

beforeEach(() => {
	document.body.textContent = ''
})

describe('createPagesPicker folders', () => {
	it('groups a folder of two or more pages into one row, in path order', async () => {
		const { titles, options } = await setup()
		expect(titles()).toEqual(['Home', '/article', 'Pricing', 'Agencies'])
		const folder = options()[1]!
		expect(folder.className).toContain('folder')
		expect(folder.getAttribute('role')).toBe('option')
		expect(folder.id).toBe('obelism-page-1')
		expect(folder.querySelector('.option-path')?.textContent).toBe(
			'Wallet, Joins, 2 more',
		)
		expect(folder.querySelector('.badge')?.textContent).toBe('4')
		expect(folder.querySelector('.current')).toBeNull()
	})

	it('opens a folder on click, with a back row and all its pages', async () => {
		const { options, titles, active } = await setup()
		options()[1]!.click()
		expect(titles()).toEqual(['All pages', 'Wallet', 'Joins', 'Year', 'Launch'])
		expect(options()[0]!.className).toContain('back')
		expect(options()[0]!.querySelector('.option-path')?.textContent).toBe(
			'/article',
		)
		expect(active()).toBe(1)
	})

	it('opens on Enter and ArrowRight, and goes back with the back row, Escape, Backspace and ArrowLeft', async () => {
		const { titles, active, key, onClose, type, picker } = await setup()
		key('ArrowDown')
		expect(active()).toBe(1)
		key('Enter')
		expect(titles()[0]).toBe('All pages')

		key('Escape')
		expect(onClose).not.toHaveBeenCalled()
		expect(titles()[1]).toBe('/article')
		expect(active()).toBe(1)

		key('ArrowRight')
		expect(titles()[0]).toBe('All pages')
		key('Backspace')
		expect(titles()[1]).toBe('/article')

		key('Enter')
		key('ArrowLeft')
		expect(titles()[1]).toBe('/article')

		key('Enter')
		type('x')
		key('Backspace')
		expect(titles()[0]).toBe('All pages')
		type('')
		key('ArrowUp')
		expect(active()).toBe(0)
		key('Enter')
		expect(titles()[1]).toBe('/article')
		expect(picker.search.value).toBe('')

		key('Escape')
		expect(onClose).toHaveBeenCalledOnce()
	})

	it('searches every page flat at the root', async () => {
		const { titles, type } = await setup()
		type('a')
		expect(titles()).toContain('Wallet')
		expect(titles()).not.toContain('/article')
	})

	it('searches only the open folder', async () => {
		const { titles, type, key, active } = await setup()
		key('ArrowDown')
		key('Enter')
		type('pricing')
		expect(titles()).toEqual(['All pages'])
		type('year')
		expect(titles()).toEqual(['All pages', 'Year'])
		expect(active()).toBe(1)
	})

	it('opens a page from a folder', async () => {
		const { options, bridge } = await setup()
		options()[1]!.click()
		options()[2]!.click()
		expect(bridge.openPage).toHaveBeenCalledWith(PAGES[2])
	})

	it('puts a page at the folder’s own path in the folder', async () => {
		const bridge = {
			entryId: 'x',
			pages: vi.fn(async () => [
				page('index', 'Articles', 'article'),
				page('a1', 'Wallet', 'article/wallet'),
			]),
			openPage: vi.fn(),
		}
		const picker = createPagesPicker(
			document,
			bridge as unknown as ContentBridge,
			SHARED_LABELS,
			{ onLoad: () => {}, onClose: () => {} },
		)
		await picker.fetch()
		picker.render()
		expect(
			[...picker.list.querySelectorAll('.option-text span:first-child')].map(
				(span) => span.textContent,
			),
		).toEqual(['/article'])
	})

	it('clears a search in a folder on Escape before leaving it', async () => {
		const { titles, key, type, picker } = await setup()
		key('ArrowDown')
		key('Enter')
		type('year')
		key('Escape')
		expect(picker.search.value).toBe('')
		expect(titles()[0]).toBe('All pages')
		key('Escape')
		expect(titles()[1]).toBe('/article')
	})

	it('activates the current page’s folder when reset before the pages load', async () => {
		const bridge = {
			entryId: 'a3',
			pages: vi.fn(async () => PAGES),
			openPage: vi.fn(),
		}
		const picker = createPagesPicker(
			document,
			bridge as unknown as ContentBridge,
			SHARED_LABELS,
			{ onLoad: () => {}, onClose: () => {} },
		)
		picker.reset()
		await picker.fetch()
		expect(picker.list.querySelector('.active')?.id).toBe('obelism-page-1')
	})

	it('resets to the folder holding the current page, marked', async () => {
		const { picker, options, active, titles } = await setup('a3')
		expect(active()).toBe(1)
		expect(options()[1]!.querySelector('.current')).not.toBeNull()
		options()[1]!.click()
		picker.reset()
		expect(titles()[1]).toBe('/article')
		expect(active()).toBe(1)
	})
})
