// Usage: node ./check.ts <lang>...   Quality checks beyond the repo's own structure check. Exit 1 on a FAIL.
import { existsSync, readFileSync } from 'node:fs'
import * as C from './scripts/content-translations.ts'
import { parseBody } from './src/lib/changelog.ts'
import { createProcessor } from './node_modules/@mdx-js/mdx/index.js'
import remarkGfm from './node_modules/remark-gfm/index.js'
import { parse as yaml } from './node_modules/yaml/dist/index.js'
process.chdir('.')
const mdx = createProcessor({ remarkPlugins: [remarkGfm] })
const SCRIPT: Record<string, RegExp> = Object.fromEntries(Object.entries({ el: 'Greek', bg: 'Cyrillic', ru: 'Cyrillic', sr: 'Cyrillic', uk: 'Cyrillic', he: 'Hebrew', ar: 'Arabic', ur: 'Arabic', fa: 'Arabic', am: 'Ethiopic', hi: 'Devanagari', mr: 'Devanagari', bn: 'Bengali', pa: 'Gurmukhi', gu: 'Gujarati', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', ml: 'Malayalam', th: 'Thai', my: 'Myanmar', ko: 'Hangul', 'zh-Hans': 'Han', 'zh-Hant': 'Han' }).map(([l, s]) => [l, new RegExp(`\\p{Script=${s}}`, 'gu')]))
SCRIPT.ja = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu
const OTHER = /[\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Ethiopic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Thai}\p{Script=Myanmar}\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Lao}\p{Script=Khmer}]/gu
const split = (t: string) => /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(t.replaceAll('\r\n', '\n'))!.slice(1)
type Unit = { at: string; text: string; bold: number }
const LEAF = ['paragraph', 'heading', 'tableCell']
const textOf = (n: any): string => (n.type === 'text' ? n.value : (n.children ?? []).map(textOf).join(''))
const bolds = (n: any): number => +(n.type === 'strong') + (n.children ?? []).reduce((s: number, c: any) => s + bolds(c), 0)
const leaves = (n: any): any[] => (LEAF.includes(n.type) ? [n] : (n.children ?? []).flatMap(leaves))
function blog(t: string): Unit[] {
  const [fm, body] = split(t)
  const f: any = yaml(fm)
  return [
    ...['title', 'description', 'tldr'].map((k) => ({ at: k, text: f[k], bold: 0 })),
    ...f.faq.flatMap((q: any, i: number) => [{ at: `faq ${i + 1} question`, text: q.question, bold: 0 }, { at: `faq ${i + 1} answer`, text: q.answer, bold: 0 }]),
    ...leaves(mdx.parse(body)).map((n, i) => ({ at: `block ${i + 1}`, text: textOf(n), bold: bolds(n) })),
  ]
}
const entry = (e: any): Unit[] => [
  { at: 'title', text: e.title, bold: 0 }, { at: 'summary', text: e.summary, bold: 0 },
  ...parseBody(e.body).flatMap((b, i) => (b.kind === 'image' ? [{ at: `alt ${i}`, text: b.alt, bold: 0 }] : (b.kind === 'list' ? b.items : [b.spans]).map((s) => ({ at: `block ${i}`, text: s.map((x) => x.text).join(''), bold: s.filter((x) => x.style === 'bold').length })))),
]
const words = (t: string) => t.toLowerCase().match(/[a-z]{2,}/g) ?? []
const count = (t: string, re: RegExp) => (t.match(re) ?? []).length
// Numbers of 3+ digits and ratios, ignoring thousand separators.
const nums = (t: string) => (t.replace(/(\d)[.,\u00a0\u202f\u2009 '’](?=\d{3}(?!\d))/g, '$1').replace(/(\d),(\d)/g, '$1.$2').match(/\d+(?:\.\d+)?(?:[×:]\d+(?:\.\d+)?)?/g) ?? []).filter((n) => n.length > 2).sort().join(' ')
const EN = /\b(the|and|your|with|which|that|because|does|how|what)\b/gi
let fails = 0, warns = 0
for (const lang of process.argv.slice(2)) {
  const say = (k: string, m: string) => { k === 'FAIL' ? fails++ : warns++; console.log(`${k} ${lang} ${m}`) }
  const sources = [...C.blogSlugs().map((s) => ['blog', s]), ['changelog', 'glendy-is-here'], ['changelog', '500-free-calls-a-week']]
  for (const [kind, slug] of sources) {
    const path = `content/${kind}/${slug}/${lang}.${kind === 'blog' ? 'mdx' : 'md'}`
    if (!existsSync(path)) { say('FAIL', `${path} is missing`); continue }
    const text = readFileSync(path, 'utf8')
    let en: Unit[], tr: Unit[]
    try {
      if (kind === 'blog') {
        const src = C.blogSource(slug)
        if (!text.includes(`\nsourceHash: "${C.hashOf(src)}"\n`)) say('FAIL', `${slug}: wrong sourceHash`)
        for (const p of C.blogProblems(src, text)) say('FAIL', `${slug}: ${p}`)
        ;[en, tr] = [blog(src), blog(text)]
      } else {
        const [a, b] = [C.readEntry(`content/changelog/${slug}/en.md`), C.readEntry(path)]
        if (a.sourceHash !== b.sourceHash) say('FAIL', `${slug}: wrong sourceHash`)
        for (const p of C.entryProblems(a, b)) say('FAIL', `${slug}: ${p}`)
        ;[en, tr] = [entry(a), entry(b)]
      }
    } catch (e) { say('FAIL', `${slug}: does not parse: ${(e as Error).message}`); continue }
    if (/[٠-٩۰-۹०-९০-৯੦-੯૦-૯௦-௯౦-౯೦-೯൦-൯๐-๙၀-၉]/u.test(text)) say('FAIL', `${slug}: native digits, use 0-9`)
    if (en.length !== tr.length) { say('FAIL', `${slug}: ${tr.length} text units, not ${en.length}`); continue }
    en.forEach((e, i) => {
      const t = tr[i], where = `${slug} ${t.at}`, show = JSON.stringify(t.text.slice(0, 90))
      if (/\*\*|\]\(|`/.test(t.text)) say('FAIL', `${where}: Markdown shows as literal characters: ${show}`)
      if (e.bold !== t.bold) say('FAIL', `${where}: ${t.bold} bold runs, not ${e.bold}: ${show}`)
      if (nums(e.text) !== nums(t.text)) say('WARN', `${where}: numbers [${nums(t.text)}], not [${nums(e.text)}]: ${show}`)
      if (words(e.text).length > 3 && e.text === t.text) say('FAIL', `${where}: still English: ${show}`)
      const n = t.text.length, re = SCRIPT[lang]
      if (re && words(e.text).length > 4) {
        const own = count(t.text, re), latin = count(t.text, /[a-z]/gi)
        if (own < latin * 0.8) say('WARN', `${where}: mostly Latin letters (${own} vs ${latin}): ${show}`)
      }
      if (count(t.text, EN) > 1) say('WARN', `${where}: English words: ${show}`)
      const foreign = count(t.text, OTHER) - (re ? count(t.text, re) : 0)
      if (foreign > 0 && !(lang === 'ja' || lang === 'ko')) say('WARN', `${where}: ${foreign} characters of another script: ${show}`)
      const ratio = n / e.text.length, cjk = ['ja', 'ko', 'zh-Hans', 'zh-Hant'].includes(lang)
      if (e.text.length > 60 && (ratio < (cjk ? 0.2 : 0.55) || ratio > 1.9)) say('WARN', `${where}: length is ${ratio.toFixed(2)}× the English: ${show}`)
    })
  }
}
console.log(`${fails} FAIL, ${warns} WARN`)
process.exitCode = fails ? 1 : 0
