import { describe, expect, it } from 'vitest'
import { fileKind } from './file-kind'

describe('fileKind', () => {
  it.each([
    ['a.mov', 'video/quicktime', 'video'],
    ['a.png', 'image/png', 'image'],
    ['a.wav', 'audio/wav', 'audio'],
    ['brief.pdf', 'application/pdf', 'pdf'],
    ['Brief.PDF', 'application/octet-stream', 'pdf'],
    ['notes', 'text/plain', 'text'],
    ['captions.srt', 'application/octet-stream', 'text'],
    ['cut.fcpxml', 'application/octet-stream', 'text'],
    ['launch.prproj', 'application/octet-stream', 'other'],
    ['notes.md.zip', 'application/zip', 'other'],
  ])('%s (%s) is %s', (name, contentType, kind) => expect(fileKind(name, contentType)).toBe(kind))
})
