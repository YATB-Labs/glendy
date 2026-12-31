import { describe, expect, it } from 'vitest'
import { computedDefaults, unsafeDrops } from './check-migrations'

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

describe('computedDefaults', () => {
  const add = (rest: string) => computedDefaults([{ name: '0002_add.sql', sql: `ALTER TABLE \`post\` ADD ${rest};` }])

  it('rejects an added column whose default SQLite must compute', () => {
    const problem = [expect.stringContaining('0002_add.sql: adds `post`.`at`')]
    expect(add('`at` integer DEFAULT (unixepoch() * 1000) NOT NULL')).toEqual(problem)
    expect(add('COLUMN at text DEFAULT CURRENT_TIMESTAMP')).toEqual(problem)
  })

  it('allows a constant default, no default, and a computed default in a new table', () => {
    expect(add("`kind` text DEFAULT 'a (b)' NOT NULL")).toEqual([])
    expect(add('`at` integer')).toEqual([])
    expect(computedDefaults([{ name: '0002_new.sql', sql: 'CREATE TABLE `x` (`at` integer DEFAULT (unixepoch() * 1000));' }])).toEqual([])
  })
})
