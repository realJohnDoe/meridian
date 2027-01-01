import { describe, it, expect, vi, afterEach } from 'vitest'

const FIXED = new Date(2026, 5, 15, 12)
const atModuleLoad = new Date()

afterEach(() => { vi.useRealTimers() })

// The suite must not depend on the machine's date (#1904).
describe('the suite clock', () => {
  it('is fixed while a test file loads', () => {
    expect(atModuleLoad).toEqual(FIXED)
  })

  it('is fixed in every test, and bare fake timers start from it', () => {
    expect(new Date()).toEqual(FIXED)
    vi.useFakeTimers()
    expect(new Date()).toEqual(FIXED)
  })
})
