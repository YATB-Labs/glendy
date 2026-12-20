import { describe, expect, it } from 'vitest'
import { httpsRedirect } from './https'

describe('httpsRedirect', () => {
  it('sends http on the production host to https, keeping path and query', () => {
    expect(httpsRedirect(new URL('http://glendy.ai/privacy?a=1&b=2'))).toBe('https://glendy.ai/privacy?a=1&b=2')
  })

  it('leaves https alone', () => {
    expect(httpsRedirect(new URL('https://glendy.ai/'))).toBeNull()
  })

  it('leaves other hosts alone', () => {
    expect(httpsRedirect(new URL('http://localhost:3000/'))).toBeNull()
    expect(httpsRedirect(new URL('http://dev.glendy.ai/'))).toBeNull()
    expect(httpsRedirect(new URL('http://www.glendy.ai/'))).toBeNull()
  })
})
