// Glendy's edit loop, the parts that need no I/O (docs/design/carousel-boards.md, "Board tools"): the system prompt,
// the tools, the carousel as the model reads it, and the request for one model turn. An edit task changes one drafted
// carousel as its brief asks, with the editor's own ops. The CAROUSEL Workflow runs one turn per step (./edit-workflow.ts).
import type { ContentPart, Tool } from '@tanstack/ai'
import { z } from 'zod'
import { EDIT_TOOLS, type EditTool } from '#/lib/carousel'
import { ASPECT_RATIO, DESIGN_WIDTH, MAX_HTML, Op, type CarouselDoc } from '#/lib/carousel-doc'
import { FONTS } from '#/lib/fonts'
import type { DraftRequest } from './ai'
import type { StoredMessage } from './chat'
import { draftRequest, FACTS_RULE, jsonSchema } from './draft-agent'

export const MAX_EDIT_TURNS = 12

export const EDIT_PROMPT = `You are Glendy, a carousel designer editing one of the creator's Instagram carousels. The creator asked for a change; the first message holds the board's sources and the brief, then comes the carousel as it is now. Make the change with apply_ops, then call finish. Change only what the brief asks for and keep the carousel's look. ${FACTS_RULE}

# The carousel

- A carousel is a title, a shape (aspect), and slides in order. A slide is a stack of layers, back to front. Every slide and layer has an id.
- "alternates", when present, holds other versions of a slide, under that slide's id. They are not shown or exported. Change one only when the brief names its slide id, with layer ops on that id.
- A layer is a box: x and w are fractions of the slide's width, y of its height, and h a fraction of its width. The slide is ${DESIGN_WIDTH} px wide.
- Most layers are "html": markup laid out in a box exactly w × h of the slide, with inline styles only, fonts from ${FONTS.join(', ')}, no images, scripts, classes or url(...). At most ${MAX_HTML} characters.

# apply_ops

apply_ops saves its ops as one change the creator can undo, applied in order to the carousel as it is when they land: the creator may be editing it too, so name slides and layers by id. It answers with the carousel after the change, or the op that didn't apply and why, and then nothing of that call was saved.
- doc.setTitle sets the title. slide.remove, slide.move and layer.move remove and reorder. layer.update changes a layer's box, opacity, rotation or name, not its markup.
- To change an html layer's markup, layer.remove it and layer.add it again at the same index, with the same id and its new html.
- slide.add adds a slide after another (after: its id, or null for first); layer.add adds a layer at an index (0 is the back). A new slide or layer needs a new id: "sl_" or "ly_" and then 8 or more letters and digits.

Use as few apply_ops calls as you can. When the change is made, call finish with one short line for the creator saying what you changed.`

const INPUTS = {
  apply_ops: z.object({ ops: z.array(Op).min(1).describe('The ops, applied in order as one change.') }),
  finish: z.object({ summary: z.string().describe('One short line for the creator: what you changed.') }),
} satisfies Record<EditTool, z.ZodType>

const DESCRIPTIONS: Record<EditTool, string> = {
  apply_ops: 'Saves ops on the carousel as one change the creator can undo. Answers with the carousel after it.',
  finish: 'Ends the edit. Call it once the change is made.',
}

export const EDIT_TOOL_LIST: Tool[] = EDIT_TOOLS.map((name) => ({ name, description: DESCRIPTIONS[name], inputSchema: jsonSchema(INPUTS[name]) }))

/** What an edit tool call comes to: ops to save, the end, or an error for the model. */
export type EditCall = { kind: 'ops'; ops: Op[] } | { kind: 'finish' } | { kind: 'error'; text: string }

export function checkEditCall(call: { name: string; input: unknown }): EditCall {
  const schema = (INPUTS as Record<string, z.ZodType>)[call.name]
  if (!schema) return { kind: 'error', text: `There is no tool named ${call.name}.` }
  const parsed = schema.safeParse(call.input)
  if (!parsed.success) return { kind: 'error', text: `That input does not fit the tool: ${z.prettifyError(parsed.error)}` }
  return call.name === 'apply_ops' ? { kind: 'ops', ops: (parsed.data as z.infer<typeof INPUTS.apply_ops>).ops } : { kind: 'finish' }
}

/** The carousel as the model reads it: its shape, then the document as JSON. */
export const docText = (doc: CarouselDoc) =>
  `The carousel is ${DESIGN_WIDTH} px wide and ${Math.round(DESIGN_WIDTH / ASPECT_RATIO[doc.aspect])} px tall (${doc.aspect}):\n${JSON.stringify(doc)}`

/** The request for the edit's next model turn: the edit prompt and tools, `sources` (the board's), then the task's chat. */
export const editRequest = (taskId: string, sources: ContentPart[], history: StoredMessage[]): DraftRequest =>
  draftRequest(taskId, sources, history, () => undefined, { systemPrompts: [EDIT_PROMPT], tools: EDIT_TOOL_LIST })
