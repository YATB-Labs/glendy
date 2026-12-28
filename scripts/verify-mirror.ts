// Turns the page right to left with the words it already shows, and compares where every box lands: each must be the
// mirror image of its left-to-right place. A picture that must not mirror sits in dir="ltr", and a name in <bdi>: only their outsides are compared.
import type { Page } from 'playwright-core'

/** The boxes that did not mirror, outermost first. */
export const unmirrored = (page: Page) =>
  page.evaluate(async () => {
    const still = document.head.appendChild(document.createElement('style'))
    still.textContent = '*, ::before, ::after { transition: none !important; animation: none !important }'
    const html = document.documentElement
    const visible = () => [...document.body.querySelectorAll<HTMLElement>('*')].filter((el) => {
      // Inside a line of words, a box goes where the words' own direction puts it. On a tilted card, only the card itself is compared.
      const inline = getComputedStyle(el).display.startsWith('inline')
      let turned = false
      for (let up = el.parentElement; up; up = up.parentElement) turned ||= getComputedStyle(up).rotate !== 'none'
      return el.checkVisibility({ visibilityProperty: true }) && !inline && !turned && !el.parentElement!.closest('[dir=ltr]:not(html), bdi, svg')
    })
    const measure = async (dir: string, shown: HTMLElement[]) => {
      html.dir = dir
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      return new Map(shown.map((el) => [el, el.getBoundingClientRect()]))
    }
    const before = html.dir
    let [shown, ltr, rtl, settled] = [visible(), new Map<HTMLElement, DOMRect>(), new Map<HTMLElement, DOMRect>(), false]
    // Something that loads between the two turns moves boxes too, so measure until left to right gives the same twice.
    for (let tries = 0; !settled && tries < 20; tries++) {
      shown = visible()
      ltr = await measure('ltr', shown)
      rtl = await measure('rtl', shown)
      const again = await measure('ltr', shown)
      settled = shown.every((el) => JSON.stringify(ltr.get(el)) === JSON.stringify(again.get(el)))
    }
    html.dir = before
    still.remove()
    if (!settled) return ['the page never stopped moving']
    const off = (el: HTMLElement) => {
      const [a, b] = [ltr.get(el)!, rtl.get(el)!]
      return a.width > 0 && Math.max(Math.abs(html.clientWidth - a.right - b.left), Math.abs(a.width - b.width), Math.abs(a.top - b.top)) > 2
    }
    const wrong = shown.filter(off)
    return wrong
      .filter((el) => !wrong.some((other) => other !== el && other.contains(el)))
      .map((el) => {
        const [a, b] = [ltr.get(el)!, rtl.get(el)!]
        return `<${el.tagName.toLowerCase()} class="${(el.getAttribute('class') ?? '').slice(0, 90)}"> "${(el.textContent ?? '').trim().slice(0, 30)}" is ${Math.round(b.left)}..${Math.round(b.right)}, not ${Math.round(html.clientWidth - a.right)}..${Math.round(html.clientWidth - a.left)}`
      })
  })

/** Right-to-left words in a dir="ltr" picture, with a number or a mark that lands on the wrong side. They need their own dir="auto". */
export const misread = (page: Page) =>
  page.evaluate(() => {
    const wrong = new Set<string>()
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (words.nextNode()) {
      const text = words.currentNode.textContent!.trim()
      const el = words.currentNode.parentElement!
      if (!el.closest('[dir=ltr]:not(html)') || !el.checkVisibility({ visibilityProperty: true })) continue
      if (!/^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text) || /^[\p{Script=Arabic}\p{Script=Hebrew}\p{M}\s]+$/u.test(text)) continue
      // Nobody sees these.
      if (el.closest('.sr-only')) continue
      let up = el
      while (getComputedStyle(up).unicodeBidi === 'normal') up = up.parentElement!
      // `plaintext` finds a direction only in letters outside isolate marks. Without one it is left to right.
      const outside = up.textContent!.replace(/[\u2066-\u2068][^\u2069]*\u2069/g, '')
      const { direction, unicodeBidi } = getComputedStyle(up)
      if (unicodeBidi === 'plaintext' ? !/\p{L}/u.test(outside) : direction !== 'rtl') wrong.add(text.slice(0, 60))
    }
    return [...wrong]
  })
