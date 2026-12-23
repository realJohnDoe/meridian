import { describe, it, expect } from 'vitest'
import { githubFileUrl, type GitHubVaultRef } from './vaultRef'

const vault: GitHubVaultRef = { id: 'v', name: 'V', kind: 'github', github: { owner: 'you', repo: 'family', branch: 'main' } }

describe('githubFileUrl', () => {
  it('links a flat path', () => {
    expect(githubFileUrl(vault, 'call-mom.md')).toBe('https://github.com/you/family/blob/main/call-mom.md')
  })
  it('keeps folders and encodes each segment', () => {
    expect(githubFileUrl(vault, 'lists/café #1.md')).toBe('https://github.com/you/family/blob/main/lists/caf%C3%A9%20%231.md')
  })
  it('keeps the slash in a branch name', () => {
    expect(githubFileUrl({ ...vault, github: { ...vault.github, branch: 'feat/x' } }, 'a.md'))
      .toBe('https://github.com/you/family/blob/feat/x/a.md')
  })
})
