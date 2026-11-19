import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { crc32, zip } from './zip'

describe('zip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('writes an archive that unzip lists in order, tests clean and extracts byte for byte', () => {
    const files = [
      { name: '01.jpg', data: new Uint8Array([0xff, 0xd8, 1, 2, 3]) },
      { name: '02.jpg', data: Uint8Array.from({ length: 70_000 }, (_, i) => (i * 31) % 251) },
      { name: '03.jpg', data: new Uint8Array() },
    ]
    const dir = mkdtempSync(join(tmpdir(), 'glendy-zip-'))
    const path = join(dir, 'carousel.zip')
    writeFileSync(path, zip(files, new Date(2026, 10, 18, 9, 30, 4)))

    expect(execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n')).toEqual(['01.jpg', '02.jpg', '03.jpg'])
    expect(execFileSync('unzip', ['-tq', path], { encoding: 'utf8' })).toMatch(/No errors detected/)
    expect(execFileSync('unzip', ['-Z', '-T', path], { encoding: 'utf8' })).toContain('20261118.093004')
    execFileSync('unzip', ['-q', path, '-d', join(dir, 'out')])
    for (const { name, data } of files) expect(new Uint8Array(readFileSync(join(dir, 'out', name)))).toEqual(data)
  })
})
