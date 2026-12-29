// What an MCP tool is. The catalog and the one place that runs them is tools.ts.
import type { z } from 'zod'
import type { CarouselTool } from '#/server/carousel/tools'
import type { ToolBrandResolver } from './brand-of'
import type { McpActor } from './oauth'

export type McpToolAnnotations = {
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

export type McpTool = {
  tool: CarouselTool
  annotations: McpToolAnnotations
  /** Resolves the brand metered for this tool, or `'none'` for brand-less discovery calls. */
  brand: ToolBrandResolver
}

export const makeTool = <I extends z.ZodObject>(
  name: string,
  description: string,
  input: I,
  options: { annotations: McpToolAnnotations; brand: ToolBrandResolver<z.infer<I>> },
  run: (actor: McpActor, input: z.infer<I>) => Promise<unknown>,
): McpTool => ({
  tool: { name, description, input, run: run as unknown as CarouselTool['run'] },
  annotations: options.annotations,
  brand: options.brand as ToolBrandResolver,
})
