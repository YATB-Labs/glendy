import { describe, expect, it } from 'vitest'
import { unsafeDrops } from './check-migrations'

const base = {
  name: '0001_tables.sql',
  sql: 'CREATE TABLE `post` (`id` text PRIMARY KEY);\nCREATE TABLE `snapshot` (`post_id` text REFERENCES `post`(`id`) ON DELETE cascade);',
}

describe('unsafeDrops', () => {
  it('rejects the rebuild drizzle-kit generates for a referenced table', () => {
    const rebuild = {
      name: '0002_rebuild.sql',
      sql: 'CREATE TABLE `__new_post` (`id` text PRIMARY KEY);\nINSERT INTO `__new_post` SELECT * FROM `post`;\nDROP TABLE `post`;\nALTER TABLE `__new_post` RENAME TO `post`;',
    }
    expect(unsafeDrops([base, rebuild])).toEqual([expect.stringContaining('0002_rebuild.sql: drops `post`')])
  })

  it('allows the listed pre-launch rebuild of post', () => {
    expect(unsafeDrops([base, { name: '0013_post_hub.sql', sql: 'DROP TABLE `post`;' }])).toEqual([])
  })

  it('allows dropping a table nothing references', () => {
    expect(unsafeDrops([base, { name: '0002_drop.sql', sql: 'DROP TABLE IF EXISTS `snapshot`;' }])).toEqual([])
  })
})
