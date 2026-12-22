import { createHash } from 'node:crypto'
import { expect, type BrowserContext, type Page } from '@playwright/test'

/**
 * A stateful, in-memory GitHub for the browser tests: the REST and GraphQL
 * calls a GitHub vault makes against `api.github.com`, plus the Worker's
 * `POST /oauth/token`. State lives in the test process, so a test can change
 * the "remote" at any moment and read back what the app pushed.
 *
 * The one rule that makes it worth having: writes are compare-and-swap on the
 * blob `sha`, exactly like the Contents API. A mock that accepted any write
 * would let a sync conflict pass unnoticed. Blob shas are real git blob shas
 * (`githubBackend.ts` compares them with its own), and any request the mock
 * does not know fails the test.
 */

const OWNER = 'octo'
const REPO = 'notes'
const BRANCH = 'main'
const API = 'https://api.github.com'
const ID = `${OWNER}/${REPO}`

/** The git blob sha of `content`, as GitHub reports it. */
function blobSha(content: string): string {
  const bytes = Buffer.from(content, 'utf8')
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}

export class MockRepo {
  private files = new Map<string, string>()
  /** Requests the mock had no answer for; the `githubVault` fixture fails the test on any. */
  readonly unmocked: string[] = []

  constructor(files: Record<string, string> = {}) {
    for (const [path, content] of Object.entries(files)) this.files.set(path, content)
  }

  /** Changes the remote behind the app's back, as another device would. */
  write(path: string, content: string): void { this.files.set(path, content) }
  read(path: string): string | undefined { return this.files.get(path) }
  paths(): string[] { return [...this.files.keys()].sort() }

  /** Answers one `api.github.com` request. */
  handle(method: string, url: URL, body: Record<string, unknown>): { status: number; json: unknown } | null {
    const path = decodeURIComponent(url.pathname)
    const repo = `/repos/${OWNER}/${REPO}`
    const ok = (json: unknown, status = 200) => ({ status, json })
    const fail = (status: number, message: string) => ({ status, json: { message } })

    if (method === 'GET' && path === '/user/installations') return ok({ installations: [{ id: 1 }] })
    if (method === 'GET' && path === '/user/installations/1/repositories') {
      return ok({ repositories: [{ name: REPO, default_branch: BRANCH, owner: { login: OWNER } }] })
    }
    if (method === 'POST' && path === '/graphql') return ok({ data: { repository: { ref: { target: {} } } } })
    if (method === 'GET' && path === repo) return ok({ permissions: { push: true }, default_branch: BRANCH })
    if (method === 'GET' && path === `${repo}/branches/${BRANCH}`) return ok({ name: BRANCH })
    if (method === 'GET' && path === `${repo}/git/trees/${BRANCH}`) {
      const tree = this.paths().map(p => ({ type: 'blob', path: p, sha: blobSha(this.files.get(p)!) }))
      return ok({ tree, truncated: false })
    }

    const contents = path.startsWith(`${repo}/contents/`) ? path.slice(`${repo}/contents/`.length) : null
    if (contents === null) return null
    const current = this.files.get(contents)
    const sha = typeof body.sha === 'string' ? body.sha : undefined

    if (method === 'GET') {
      if (current === undefined) return fail(404, 'Not Found')
      return ok({ type: 'file', name: contents, path: contents, sha: blobSha(current), content: Buffer.from(current).toString('base64') })
    }
    if (method === 'PUT' || method === 'DELETE') {
      if (current === undefined && method === 'DELETE') return fail(404, 'Not Found')
      // The compare-and-swap: a write must name the blob it is replacing.
      if (current !== undefined && sha === undefined) return fail(422, "Invalid request.\n\n\"sha\" wasn't supplied.")
      if (current !== undefined && sha !== blobSha(current)) return fail(409, `${contents} does not match ${blobSha(current)}`)
      if (current === undefined && sha !== undefined) return fail(422, `Invalid request.\n\n"sha" was supplied but ${contents} does not exist.`)
      if (method === 'DELETE') {
        this.files.delete(contents)
        return ok({ commit: {} })
      }
      const next = Buffer.from(String(body.content), 'base64').toString('utf8')
      this.files.set(contents, next)
      return ok({ content: { sha: blobSha(next) }, commit: {} }, current === undefined ? 201 : 200)
    }
    return null
  }
}

/**
 * Wires `repo` into the context: the GitHub API, the token endpoint, and a
 * block on service workers so the PWA worker cannot hide requests from `route`.
 * Call before the first navigation.
 */
export async function mockGitHub(context: BrowserContext, repo: MockRepo): Promise<void> {
  await context.route('**/oauth/token', route =>
    route.fulfill({ json: { access_token: 'tok', refresh_token: 'ref', expires_in: 28800 } }))

  await context.route(`${API}/**`, async route => {
    const request = route.request()
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, PUT, POST, DELETE, OPTIONS',
      // `*` does not cover Authorization, so echo what the preflight asks for.
      'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? '*',
      'access-control-expose-headers': 'etag',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const raw = request.postData()
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    const answer = repo.handle(request.method(), new URL(request.url()), body)
    if (!answer) {
      repo.unmocked.push(`${request.method()} ${request.url()}`)
      return route.fulfill({ status: 500, headers: cors, json: { message: 'unmocked' } })
    }
    return route.fulfill({ status: answer.status, headers: cors, json: answer.json })
  })
}

/**
 * Signs in through the real `/auth/callback` (state and verifier planted where
 * `startGitHubSignIn` would have put them), picks the mock repo, and waits for
 * the app to land on the agenda.
 */
export async function connectGitHubVault(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('meridian.tourDone', '1'))
  await page.goto('/settings')
  await page.evaluate(() => {
    sessionStorage.setItem('meridian_oauth_verifier', 'verifier')
    sessionStorage.setItem('meridian_oauth_state', 'state')
  })
  await page.goto('/auth/callback?code=c&state=state')
  await page.getByRole('button', { name: new RegExp(ID) }).click()
  await expect(page).not.toHaveURL(/\/auth\/callback/)
}
