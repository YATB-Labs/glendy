import { describe, expect, it } from 'vitest'
import { presign } from './presign'

describe('presign', () => {
  it("matches AWS's published SigV4 query-string example", async () => {
    // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
    const url = await presign({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      expiresInSeconds: 86400,
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      now: new Date('2013-05-24T00:00:00Z'),
    })
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    )
  })

  it('signs every given header, so the URL is bound to those values', async () => {
    const base = { method: 'PUT' as const, url: new URL('https://acct.r2.cloudflarestorage.com/bucket/staging/b1/mu_1'), expiresInSeconds: 900, accessKeyId: 'id', secretAccessKey: 'secret', now: new Date('2026-12-17T00:00:00Z') }
    const jpeg = await presign({ ...base, headers: { 'content-type': 'image/jpeg', 'content-length': '123' } })
    const png = await presign({ ...base, headers: { 'content-type': 'image/png', 'content-length': '123' } })
    expect(new URL(jpeg).searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host')
    expect(new URL(jpeg).searchParams.get('X-Amz-Signature')).not.toBe(new URL(png).searchParams.get('X-Amz-Signature'))
  })
})
