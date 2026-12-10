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
	// Ready to pick: no search, no folder open, the current page or the
	// folder holding it active.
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
		// Escape outside a folder, or the current page picked.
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
	let openSegment: string | null = null
	// `reset` before the pages arrive: the current row is found once they do.
	let activateCurrentOnLoad = false

	type Row =
		| { kind: 'page'; page: SitePage }
		| { kind: 'folder'; segment: string; pages: SitePage[] }
		| { kind: 'back'; segment: string }

	const segmentOf = (page: SitePage) => page.path.split('/')[0] || null

	const isCurrent = (page: SitePage) => page.entryId === bridge.entryId

	const matchingSearch = (list: SitePage[]) => {
		const query = search.value.trim().toLowerCase()
		return list.filter(
			(page) =>
				!query ||
				page.name.toLowerCase().includes(query) ||
				page.url.toLowerCase().includes(query) ||
				`/${page.path}`.toLowerCase().includes(query),
		)
	}

	const pageRows = (list: SitePage[]) =>
		list.map((page): Row => ({ kind: 'page', page }))

	const rows = (): Row[] => {
		const all = pages ?? []
		if (openSegment !== null) {
			const segment = openSegment
			return [
				{ kind: 'back', segment },
				...pageRows(
					matchingSearch(all.filter((page) => segmentOf(page) === segment)),
				),
			]
		}
		if (search.value.trim()) return pageRows(matchingSearch(all))
		const folders = new Map<string, SitePage[]>()
		for (const page of all) {
			const segment = segmentOf(page)
			if (segment !== null)
				folders.set(segment, [...(folders.get(segment) ?? []), page])
		}
		const result: Row[] = []
		for (const page of all) {
			const segment = segmentOf(page)
			const folder = segment === null ? undefined : folders.get(segment)
			if (segment === null || !folder || folder.length < 2) {
				result.push({ kind: 'page', page })
			} else if (folder[0] === page) {
				result.push({ kind: 'folder', segment, pages: folder })
			}
		}
		return result
	}

	const rowIndex = (test: (row: Row) => boolean) =>
		Math.max(0, rows().findIndex(test))

	const firstPageRow = () => rowIndex((row) => row.kind === 'page')

	const currentRow = () =>
		rowIndex((row) =>
			row.kind === 'page'
				? isCurrent(row.page)
				: row.kind === 'folder' && row.pages.some(isCurrent),
		)

	const showFolder = (segment: string | null) => {
		const left = openSegment
		openSegment = segment
		search.value = ''
		active =
			segment === null
				? rowIndex((row) => row.kind === 'folder' && row.segment === left)
				: firstPageRow()
		render()
		search.focus()
	}

	const choose = (row: Row) => {
		if (row.kind === 'folder') return showFolder(row.segment)
		if (row.kind === 'back') return showFolder(null)
		if (isCurrent(row.page)) return onClose()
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
				option.appendChild(rowText(`/${row.segment}`, names.join(', ')))
				option.appendChild(
					element(doc, 'span', {
						className: 'badge',
						textContent: String(row.pages.length),
					}),
				)
				if (row.pages.some(isCurrent)) {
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
				if (isCurrent(page)) {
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
		const pageCount = options.filter((row) => row.kind !== 'back').length
		const text = error ?? (pages ? '' : labels.pagesLoading)
		note.textContent = text || (pageCount === 0 ? labels.pagesEmpty : '')
		note.hidden = !note.textContent
		note.className = `empty${error ? ' error' : ''}`
	}

	const fetch = () => {
		load ??= bridge.pages().then(
			(list) => {
				pages = list
				error = null
				if (activateCurrentOnLoad) active = currentRow()
				activateCurrentOnLoad = false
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
		active = firstPageRow()
		render()
	})
	search.addEventListener('keydown', (event) => {
		const count = list.children.length
		const searchEmpty = search.value === ''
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
			if (openSegment === null) onClose()
			else if (searchEmpty) showFolder(null)
			else {
				search.value = ''
				active = firstPageRow()
				render()
			}
		} else if (
			openSegment !== null &&
			searchEmpty &&
			(event.key === 'Backspace' || event.key === 'ArrowLeft')
		) {
			event.preventDefault()
			showFolder(null)
		} else if (event.key === 'ArrowRight' && searchEmpty) {
			const row = rows()[active]
			if (row?.kind !== 'folder') return
			event.preventDefault()
			showFolder(row.segment)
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
		current: () => pages?.find(isCurrent) ?? null,
		fetch,
		forget() {
			pages = null
			load = null
			openSegment = null
		},
		reset() {
			search.value = ''
			openSegment = null
			active = currentRow()
			activateCurrentOnLoad = pages === null
			void fetch()
			render()
		},
		render,
	}
}
