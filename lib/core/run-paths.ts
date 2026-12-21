// Where the catalog's pages answer on www.openmercato.com (decision of 10 Dec 2026): at the root of the main site,
// without the /run prefix (`/compat`, `/m/<package>`), the home page at `/modules`. Two of its pages have names the
// main site already holds (its /about and /for-agents), so they answer under the home page instead:
// `/modules/about`, `/modules/for-agents`. The catalog's files (data, agent cards, badges, sitemaps, fonts, its
// llms.txt) keep their addresses under /run: released tools, READMEs and crawlers fetch them there. Every page
// address under /run moves here with a 301 (movedRunPage). Isomorphic: no Node APIs.
import { isFilePath, MAIN_SITE_RUN } from './site-host.ts'

/** The base the catalog's files keep on www: `/run`. */
export const RUN_FILE_BASE = MAIN_SITE_RUN.base

/** The address of the catalog's home page: `/modules`. */
export const RUN_HOME = MAIN_SITE_RUN.home

/**
 * Pages of the catalog whose address is not their site path, by site path: the main site's pages of the same name
 * keep the root.
 */
export const RUN_PAGE_ALIASES: Readonly<Record<string, string>> = {
  '/about': `${RUN_HOME}/about`,
  '/for-agents': `${RUN_HOME}/for-agents`,
}

/**
 * The first path segments of the catalog's pages at the root of www. The main site cannot give them to a page or a
 * landing (RESERVED_SEGMENTS of lib/schema/www-content.ts).
 */
export const RUN_SEGMENTS = [
  RUN_HOME.slice(1),
  'built-in',
  'compat',
  'quality',
  'radar',
  'submit',
  'templates',
  'm',
  'c',
  't',
  'r',
] as const

/** Extensions of the files a page links besides the published data: fonts, styles, scripts, icons. */
const ASSET_EXT = /\.(?:woff2?|css|m?js|ico|webmanifest|html)$/i

/**
 * True for a site path that names a file and not a page: a published file (isFilePath: `/llms.txt`, `/m/<x>.json`,
 * `/badge/<x>.svg`) or an asset of the pages (`/fonts/Geist-Regular.woff2`, `/favicon.png`). Such a path keeps its
 * address under RUN_FILE_BASE.
 */
export function isRunFile(path: string): boolean {
  return isFilePath(path) || ASSET_EXT.test(path) || path.startsWith('/fonts/')
}

/**
 * The address on www of a catalog page, from its site path (the path without a base, as href() of
 * site/src/lib/url.ts takes it): `/` is the home page (`/modules`), an alias names its own address
 * (`/about` to `/modules/about`), every other page keeps its path (`/m/@x/y`). A query or a fragment is the caller's.
 */
export function runPagePath(path: string): string {
  if (path === '/' || path === '') return RUN_HOME
  return RUN_PAGE_ALIASES[path] ?? path
}

/** True for an address on www that a catalog page answers (`/modules`, `/modules/about`, `/compat`, `/m/@x/y`). */
export function isRunPage(path: string): boolean {
  if (Object.values(RUN_PAGE_ALIASES).includes(path)) return true
  const first = path.split('/')[1] ?? ''
  if (!(RUN_SEGMENTS as readonly string[]).includes(first)) return false
  // the home page has no subpages besides its aliases
  return first !== RUN_HOME.slice(1) || path === RUN_HOME
}

/**
 * The address a page under /run moved to (`/run/compat` to `/compat`, `/run/about` to `/modules/about`, `/run`,
 * `/run/` and `/run/modules` to `/modules`), or null for any other path: a file under /run (`/run/llms.txt`,
 * `/run/m/<x>.md`, `/run/sitemap-index.xml`, `/run/_astro/...`) keeps its address, and a path that names no page of
 * the catalog is left to the 404 page.
 */
export function movedRunPage(path: string): string | null {
  const base = RUN_FILE_BASE
  if (path === base || path === `${base}/`) return RUN_HOME
  if (!path.startsWith(`${base}/`)) return null
  const rest = path.slice(base.length).replace(/\/+$/, '')
  if (rest === '' || isRunFile(rest)) return null
  if (rest === RUN_HOME) return RUN_HOME
  const to = runPagePath(rest)
  return to !== rest || isRunPage(rest) ? to : null
}

/** An address under /run on www, with or without its origin, in a text such as HTML or a sitemap; never one of another host. */
const RUN_ADDRESS = /(?<![\w.:/-])(https:\/\/www\.openmercato\.com)?(\/run\/[^"'\s<>?#)&]+)/g

/**
 * A text with each address of a catalog page under /run written as the page's address at the root of www; the
 * addresses of files keep /run, and so does the bare base `/run`, the site root a page's own script names (here.ts).
 * For comparing a build that named the pages under /run with one that names them here.
 */
export function movedRunLinks(text: string): string {
  return text.replace(RUN_ADDRESS, (_all, origin: string | undefined, path: string) => {
    return `${origin ?? ''}${movedRunPage(path) ?? path}`
  })
}

/**
 * The absolute address of a page of the catalog at `path` (`/m/<x>`, `/r/<id>`, `/built-in/<id>`): at its address
 * under `pageSite` when the pages are at the root of www (`https://www.openmercato.com/m/<x>`), else under `site`
 * with the files (`https://www.openmercato.com/run/m/<x>`).
 */
export function runPageUrl(site: string, pageSite: string | null | undefined, path: string): string {
  return pageSite ? `${pageSite.replace(/\/+$/, '')}${runPagePath(path)}` : `${site}${path}`
}
