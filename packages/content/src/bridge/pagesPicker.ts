import type { ContentBridge, SitePage } from './contract'
import { element, fill, icon } from './dom'
import type { SharedLabels } from './labels'

// The space's pages as a combobox: a search above a list, to go to one
// (`bridge.pages()`, `bridge.openPage()`). The prompt box and the on-site
// editor each place its parts.

export type PagesPicker = {
	searchRow: HTMLLabelElement
	search: HTMLInputElement
	list: HTMLUListElement
	note: HTMLParagraphElement
	readonly pages: SitePage[] | null
	readonly error: string | null
	current(): SitePage | null
	// Fetched once; again after a failure, or after `forget`.
	fetch(): Promise<void>
	forget(): void
	// Ready to pick: no search, the current page active.
	reset(): void
	render(): void
}

export const createPagesPicker = (
	doc: Document,
	bridge: ContentBridge,
	labels: SharedLabels,
	{
		onLoad,
		onClose,
	}: {
		onLoad: () => void
		// Escape, or the current page picked.
		onClose: () => void
	},
): PagesPicker => {
	const search = element(doc, 'input', {
		type: 'text',
		placeholder: labels.pagesSearch,
		autocomplete: 'off',
		spellcheck: false,
	})
	search.setAttribute('role', 'combobox')
	search.setAttribute('aria-label', labels.pagesSearch)
	search.setAttribute('aria-autocomplete', 'list')
	search.setAttribute('aria-expanded', 'true')
	search.setAttribute('aria-controls', 'obelism-pages')
	const searchRow = element(
		doc,
		'label',
		{ className: 'search' },
		icon(doc, 'search'),
		search,
	)
	const list = element(doc, 'ul', { className: 'options', id: 'obelism-pages' })
	list.setAttribute('role', 'listbox')
	list.setAttribute('aria-label', labels.pages)
	const note = element(doc, 'p', { className: 'empty' })

	let pages: SitePage[] | null = null
	let load: Promise<void> | null = null
	let error: string | null = null
	let active = 0
	// The first path segment of the folder shown, if one is.
	let folder: string | null = null

	type Row =
		| { kind: 'page'; page: SitePage }
		| { kind: 'folder'; segment: string; pages: SitePage[] }
		| { kind: 'back'; segment: string }

	const segmentOf = (page: SitePage) => {
		const slash = page.path.indexOf('/')
		return slash > 0 ? page.path.slice(0, slash) : null
	}

	const filter = (list: SitePage[]) => {
		const query = search.value.trim().toLowerCase()
		return list.filter(
			(page) =>
				!query ||
				page.name.toLowerCase().includes(query) ||
				page.url.toLowerCase().includes(query) ||
				`/${page.path}`.toLowerCase().includes(query),
		)
	}

	const folderPages = (segment: string) =>
		(pages ?? []).filter((page) => segmentOf(page) === segment)

	const rows = (): Row[] => {
		if (folder !== null) {
			return [
				{ kind: 'back', segment: folder },
				...filter(folderPages(folder)).map((page): Row => ({
					kind: 'page',
					page,
				})),
			]
		}
		if (search.value.trim()) {
			return filter(pages ?? []).map((page): Row => ({ kind: 'page', page }))
		}
		const counts = new Map<string, number>()
		for (const page of pages ?? []) {
			const segment = segmentOf(page)
			if (segment !== null) counts.set(segment, (counts.get(segment) ?? 0) + 1)
		}
		const result: Row[] = []
		const seen = new Set<string>()
		for (const page of pages ?? []) {
			const segment = segmentOf(page)
			if (segment === null || (counts.get(segment) ?? 0) < 2) {
				result.push({ kind: 'page', page })
			} else if (!seen.has(segment)) {
				seen.add(segment)
				result.push({ kind: 'folder', segment, pages: folderPages(segment) })
			}
		}
		return result
	}

	const rowIndex = (test: (row: Row) => boolean) =>
		Math.max(0, rows().findIndex(test))

	const openFolder = (segment: string) => {
		folder = segment
		search.value = ''
		active = 1
		render()
		search.focus()
	}

	const closeFolder = () => {
		const segment = folder
		folder = null
		search.value = ''
		active = rowIndex((row) => row.kind === 'folder' && row.segment === segment)
		render()
		search.focus()
	}

	const choose = (row: Row) => {
		if (row.kind === 'folder') return openFolder(row.segment)
		if (row.kind === 'back') return closeFolder()
		if (row.page.entryId === bridge.entryId) return onClose()
		// Asks first when changes aren't saved; stays here if told no.
		bridge.openPage(row.page)
	}

	const currentCheck = () => {
		const check = icon(doc, 'check')
		check.classList.add('current')
		check.removeAttribute('aria-hidden')
		check.setAttribute('role', 'img')
		check.setAttribute('aria-label', labels.pageCurrent)
		return check
	}

	const rowText = (title: string, path: string) =>
		element(
			doc,
			'span',
			{ className: 'option-text' },
			element(doc, 'span', { textContent: title }),
			element(doc, 'span', { className: 'option-path', textContent: path }),
		)

	const render = () => {
		const options = rows()
		active = Math.max(0, Math.min(active, options.length - 1))
		list.textContent = ''
		options.forEach((row, index) => {
			const option = element(doc, 'li', {
				className: `option${row.kind === 'page' ? '' : ` ${row.kind}`}${index === active ? ' active' : ''}`,
				id: `obelism-page-${index}`,
			})
			option.setAttribute('role', 'option')
			option.setAttribute('aria-selected', String(index === active))
			if (row.kind === 'back') {
				option.appendChild(icon(doc, 'chevronLeft'))
				option.appendChild(rowText(labels.pagesFolderBack, `/${row.segment}`))
			} else if (row.kind === 'folder') {
				const names = row.pages.slice(0, 2).map(({ name }) => name)
				if (row.pages.length > 2) {
					names.push(
						fill(labels.pagesFolderMore, { count: row.pages.length - 2 }),
					)
				}
				option.setAttribute(
					'aria-label',
					fill(labels.pagesFolder, {
						name: `/${row.segment}`,
						count: row.pages.length,
					}),
				)
				option.appendChild(rowText(`/${row.segment}`, names.join(', ')))
				option.appendChild(
					element(doc, 'span', {
						className: 'badge',
						textContent: String(row.pages.length),
					}),
				)
				if (row.pages.some(({ entryId }) => entryId === bridge.entryId)) {
					option.appendChild(currentCheck())
				}
				option.appendChild(icon(doc, 'chevronRight'))
			} else {
				const { page } = row
				option.appendChild(rowText(page.name, page.url))
				if (page.status !== 'published') {
					option.appendChild(
						element(doc, 'span', {
							className: 'badge',
							textContent:
								page.status === 'draft' ? labels.pageDraft : labels.pageChanged,
						}),
					)
				}
				if (page.entryId === bridge.entryId) {
					option.setAttribute('aria-current', 'page')
					option.appendChild(currentCheck())
				}
			}
			option.addEventListener('click', () => choose(row))
			list.appendChild(option)
		})
		const activeOption = list.children[active]
		if (activeOption) {
			search.setAttribute('aria-activedescendant', activeOption.id)
			activeOption.scrollIntoView?.({ block: 'nearest' })
		} else {
			search.removeAttribute('aria-activedescendant')
		}
		const pageRows = options.filter((row) => row.kind !== 'back').length
		const text = error ?? (pages ? '' : labels.pagesLoading)
		note.textContent = text || (pageRows === 0 ? labels.pagesEmpty : '')
		note.hidden = !note.textContent
		note.className = `empty${error ? ' error' : ''}`
	}

	const fetch = () => {
		load ??= bridge.pages().then(
			(list) => {
				pages = list
				error = null
				render()
				onLoad()
			},
			(reason: unknown) => {
				load = null
				error = reason instanceof Error ? reason.message : String(reason)
				render()
				onLoad()
			},
		)
		return load
	}

	search.addEventListener('input', () => {
		active = folder === null ? 0 : 1
		render()
	})
	search.addEventListener('keydown', (event) => {
		const count = list.children.length
		const empty = search.value === ''
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault()
			if (count === 0) return
			active = (active + (event.key === 'ArrowDown' ? 1 : -1) + count) % count
			render()
		} else if (event.key === 'Enter' && !event.isComposing) {
			event.preventDefault()
			const row = rows()[active]
			if (row) choose(row)
		} else if (event.key === 'Escape') {
			event.preventDefault()
			if (folder === null) onClose()
			else closeFolder()
		} else if (
			folder !== null &&
			empty &&
			(event.key === 'Backspace' || event.key === 'ArrowLeft')
		) {
			event.preventDefault()
			closeFolder()
		} else if (event.key === 'ArrowRight' && empty) {
			const row = rows()[active]
			if (row?.kind !== 'folder') return
			event.preventDefault()
			openFolder(row.segment)
		}
	})

	return {
		searchRow,
		search,
		list,
		note,
		get pages() {
			return pages
		},
		get error() {
			return error
		},
		current: () =>
			pages?.find(({ entryId }) => entryId === bridge.entryId) ?? null,
		fetch,
		forget() {
			pages = null
			load = null
			folder = null
		},
		reset() {
			search.value = ''
			folder = null
			active = rowIndex((row) =>
				row.kind === 'page'
					? row.page.entryId === bridge.entryId
					: row.kind === 'folder' &&
						row.pages.some(({ entryId }) => entryId === bridge.entryId),
			)
			void fetch()
			render()
		},
		render,
	}
}
