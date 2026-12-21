// The catalog's pages at the root of www (decision of 10 Dec 2026, EmitOptions.pageSite): every page URL the emitter
// publishes names the page there, every file stays under the site. Without pageSite nothing changes.
import { describe, expect, test } from 'vitest'
import { checkCompat } from '../../lib/core/compat.ts'
import { loadSearchIndex, searchModules, type SearchIndexData } from '../../lib/core/search.ts'
import { buildEmit } from '../../lib/emit/index.ts'
import type { EmitResult } from '../../lib/emit/index.ts'
import type { ModulesIndex } from '../../lib/schema/published/modules.ts'
import type { z } from 'zod'
import { fixtureData, fixtureEmit, json, NOW, text } from './helpers.ts'

const SITE = 'https://www.openmercato.com/run'
const PAGES = 'https://www.openmercato.com'
const KSEF = '@fastwhitecat/integration-ksef-direct'

let cached: EmitResult | null = null
function emitAtRoot(): EmitResult {
  if (!cached)
    cached = buildEmit(fixtureData(), {
      site: SITE,
      base: '/run',
      home: '/modules',
      pageSite: PAGES,
      now: NOW,
      mcpUrl: null,
      originTrialTokens: null,
    })
  return cached
}

type Index = z.infer<typeof ModulesIndex>

/** Every absolute address under `origin` in the published text files. */
function addresses(r: EmitResult, origin: string): string[] {
  const out = new Set<string>()
  const re = new RegExp(`${origin.replace(/[.]/g, '\\.')}/[^\\s"'<>)\\]|\`*,]+`, 'g')
  for (const [path, v] of r.public)
    if (typeof v === 'string' && /\.(json|md|txt|xml|html)$/.test(path))
      for (const m of v.matchAll(re)) out.add(m[0].replace(/[.;:]+$/, ''))
  return [...out]
}

describe('pageSite', () => {
  test('a module names its page at the root of www and its files under the site', () => {
    const index = json<Index>(emitAtRoot(), 'modules.json')
    const e = index.entries.find((x) => x.path === KSEF)!
    expect(e.links.page).toBe(`${PAGES}/m/${KSEF}`)
    expect(e.links.md).toBe(`${SITE}/m/${KSEF}.md`)
    expect(e.links.json).toBe(`${SITE}/m/${KSEF}.json`)
    expect(index.site).toBe(SITE)
    expect(index.pageSite).toBe(PAGES)
  })

  test('the agent card links the page and the receipts at the root of www', () => {
    const card = text(emitAtRoot(), `m/${KSEF}.md`)
    expect(card).toContain(`Card: ${PAGES}/m/${KSEF} · JSON: ${SITE}/m/${KSEF}.json`)
    expect(card).toMatch(new RegExp(`${PAGES.replace(/\./g, '\\.')}/r/r_\\d{8}_[0-9a-f]+`))
    expect(card).not.toMatch(/openmercato\.com\/run\/r\//)
  })

  test('the feed links the home page and the module pages at the root of www, its own file under the site', () => {
    const feed = text(emitAtRoot(), 'feed.xml')
    expect(feed).toContain(`<link href="${PAGES}/modules"/>`)
    expect(feed).toContain(`<link rel="self" href="${SITE}/feed.xml"/>`)
    expect(feed).not.toMatch(/openmercato\.com\/run\/m\//)
  })

  test('search names module and built-in pages at the root of www', () => {
    const data = json<SearchIndexData>(emitAtRoot(), 'search-index.json')
    expect(data.site).toBe(SITE)
    expect(data.pageSite).toBe(PAGES)
    const searcher = loadSearchIndex(data)
    const modules = searchModules(searcher, { query: 'ksef' })
    const builtIn = searchModules(searcher, { query: 'exchange rates' })
    expect(modules.results.length).toBeGreaterThan(0)
    expect(builtIn.builtIn.length).toBeGreaterThan(0)
    const pages = [...modules.results.map((r) => r.card), ...builtIn.builtIn.map((x) => x.page)]
    for (const p of pages) expect(p.startsWith(`${PAGES}/`) && !p.startsWith(SITE), p).toBe(true)
  })

  test('check_compat names the receipt page at the root of www', () => {
    const index = json<Index>(emitAtRoot(), 'modules.json')
    const out = checkCompat(
      { refs: [KSEF], omVersion: '0.9.0' },
      { entries: index.entries, builtIn: [], lines: index.lines, site: index.site, pageSite: index.pageSite, now: NOW },
    )
    const url = out.results[0]?.receiptUrl
    expect(url).toMatch(/^https:\/\/www\.openmercato\.com\/r\/r_/)
  })

  test('no published address names a page under the site; the files keep it', () => {
    const r = emitAtRoot()
    const underSite = addresses(r, SITE).map((a) => a.slice(SITE.length))
    const pages = underSite.filter((p) => /^\/(?:m|r|t|c|built-in)\/[^.]*$/.test(p) || /^\/(?:modules|compat)$/.test(p))
    expect(pages).toEqual([])
    expect(underSite).toContain('/modules.json')
    expect(underSite).toContain(`/m/${KSEF}.md`)
  })

  test('without pageSite every address stays under the site, as before', () => {
    const r = fixtureEmit()
    const index = json<Index>(r, 'modules.json')
    expect(index.pageSite).toBeUndefined()
    expect(index.entries.every((e) => e.links.page.startsWith(`${index.site}/m/`))).toBe(true)
    expect(json<SearchIndexData>(r, 'search-index.json').pageSite).toBeUndefined()
  })
})
