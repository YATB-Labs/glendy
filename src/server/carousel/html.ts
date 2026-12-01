// The trust boundary for html layers (docs/design/carousel-editor.md, "The document"): markup a model wrote, or a
// client sent in an op, is cut down to inline-styled text, photos of the carousel's own video, and plain SVG before it
// is stored. Nothing in it can run code or load anything from outside: no scripts, handlers, links or external URLs.
import sanitize from 'sanitize-html'

const SVG_TAGS = ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath']
const TAGS = ['div', 'span', 'p', 'b', 'strong', 'i', 'em', 'u', 'br', 'img', ...SVG_TAGS]
const SVG_ATTRIBUTES = [
  'viewBox', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'fill', 'stroke', 'stroke-width',
  'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'opacity', 'fill-opacity', 'stroke-opacity', 'transform', 'offset', 'stop-color',
  'stop-opacity', 'gradientUnits', 'gradientTransform', 'id', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline',
  'letter-spacing', 'preserveAspectRatio', 'fill-rule', 'clip-rule', 'clip-path',
]
// What loads a resource or runs code from CSS. A backslash is a CSS escape, which could spell any of them.
const UNSAFE = /url\(|image-set\(|image\(|cross-fade\(|element\(|src\(|expression|javascript:|@import|behavior|-moz-binding|\\|\/\*/i
// A paint server inside the same SVG, as fill="url(#fade)".
const LOCAL_REF = /^url\(#[A-Za-z_][\w-]*\)$/
const PHOTO_SRC = /^photo:[a-z]{2}_[A-Za-z0-9]{8,}$/
const FRAME_SRC = /^frame:\d+$/
// The parser lowercases every name, so SVG's camelCase ones are put back.
const SVG_CASE = Object.fromEntries(
  ['linearGradient', 'radialGradient', 'clipPath', 'viewBox', 'gradientUnits', 'gradientTransform', 'preserveAspectRatio'].map((n) => [n.toLowerCase(), n]),
)

/** Keeps the safe declarations of a style. Declarations are split on `;`, so a dropped one never leaves a fragment behind. */
const safeStyle = (style: string) =>
  style
    .split(';')
    .filter((d) => d.trim() && !UNSAFE.test(d))
    .join(';')

function safeAttributes(attribs: Record<string, string>) {
  const kept: Record<string, string> = {}
  for (const [lower, value] of Object.entries(attribs)) {
    const name = SVG_CASE[lower] ?? lower
    if (name === 'style') {
      const style = safeStyle(value)
      if (style) kept.style = style
    } else if (!UNSAFE.test(value) || (['fill', 'stroke', 'clip-path'].includes(name) && LOCAL_REF.test(value.trim()))) kept[name] = value
  }
  return kept
}

/**
 * The markup with only what an html layer may hold, where an img shows a photo by id. With `frames`, an img is instead
 * `<img src="frame:MS">`, a model's placeholder for a video frame it has yet to cut, and a photo id it made up is
 * dropped. Idempotent.
 */
export function sanitizeHtml(html: string, { frames = false } = {}) {
  return sanitize(html, {
    allowedTags: TAGS,
    allowedAttributes: { '*': ['style'], img: ['style', 'src', 'alt'], ...Object.fromEntries(SVG_TAGS.map((t) => [t, ['style', ...SVG_ATTRIBUTES]])) },
    allowedSchemes: [],
    allowedSchemesByTag: { img: [frames ? 'frame' : 'photo'] },
    allowProtocolRelative: false,
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'title', 'template', 'iframe', 'object', 'select'],
    transformTags: { '*': (tagName, attribs) => ({ tagName: SVG_CASE[tagName] ?? tagName, attribs: safeAttributes(attribs) }) },
    exclusiveFilter: ({ tag, attribs }) => tag === 'img' && !(frames ? FRAME_SRC : PHOTO_SRC).test(attribs.src ?? ''),
  })
}
