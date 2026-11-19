import { describe, expect, it, vi } from 'vitest'

const container = vi.hoisted(() => ({ calls: [] as { path: string; body: Record<string, unknown> }[], answer: undefined as unknown as Response }))
vi.mock('./processor', () => ({
  processorFetch: async (_key: string, path: string, body: Record<string, unknown>) => {
    container.calls.push({ path, body })
    return container.answer
  },
}))

const { cutFrames, probe, snapToFrame } = await import('./media')

describe('snapToFrame', () => {
  it('keeps the time on a whole-millisecond frame rate and moves back inside the frame otherwise', () => {
    expect(snapToFrame(1000, 25)).toBe(1000)
    expect(snapToFrame(1039, 25)).toBe(1000)
    expect(snapToFrame(1040, 25)).toBe(1040)
  })

  it('never lands before the frame it names, at 29.97 fps', () => {
    const fps = 30000 / 1001
    for (const t of [0, 33, 34, 1000, 12_345, 59_999]) {
      const snapped = snapToFrame(t, fps)
      expect(snapped).toBeLessThanOrEqual(t)
      expect(t - snapped).toBeLessThan(1000 / fps + 1)
      expect(Math.floor((snapped * fps) / 1000 + 1e-9)).toBe(Math.floor((t * fps) / 1000 + 1e-9))
    }
  })

  it('leaves the time alone without a frame rate', () => {
    expect(snapToFrame(1234, null)).toBe(1234)
  })
})

describe('cutFrames', () => {
  it('asks the container once and returns each frame as bytes, in order', async () => {
    container.answer = Response.json({
      frames: [
        { timeMs: 0, width: 1080, height: 1920, jpeg: Buffer.from([0xff, 0xd8, 1]).toString('base64') },
        { timeMs: 2000, width: 1080, height: 1920, jpeg: Buffer.from([0xff, 0xd8, 2]).toString('base64') },
      ],
    })
    const frames = await cutFrames('accounts/a/posts/p/source/v.mp4', [0, 2000])
    expect(container.calls).toEqual([{ path: '/frames', body: { timesMs: [0, 2000] } }])
    expect(frames.map((f) => [f.timeMs, f.width, f.height, [...f.jpeg]])).toEqual([
      [0, 1080, 1920, [0xff, 0xd8, 1]],
      [2000, 1080, 1920, [0xff, 0xd8, 2]],
    ])
  })

  it('fails when the container loses a frame', async () => {
    container.answer = Response.json({ frames: [] })
    await expect(cutFrames('accounts/a/posts/p/source/v.mp4', [0])).rejects.toThrow('0 frames for 1 times')
  })
})

describe('probe', () => {
  it('reads an answer without fps, as a container from before the frame rate answers during a deploy', async () => {
    container.answer = Response.json({ durationMs: 8000, hasAudio: true })
    expect(await probe('accounts/a/posts/p/source/v.mp4')).toEqual({ durationMs: 8000, hasAudio: true, fps: null })
  })
})
