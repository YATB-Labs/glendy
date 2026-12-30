// What a tool of the catalog is: an MCP tool, and the operation behind one route of the public API (src/server/api). The
// catalog and the one place that runs them is tools.ts.
import type { z } from 'zod'
import type { CarouselTool } from '#/server/carousel/tools'
import type { ApiActor } from '#/server/api/keys'
import type { ToolBrandResolver } from './brand-of'
import type { McpActor } from './oauth'

/** Who runs a tool: an AI agent over MCP, or an API key. */
export type ToolActor = McpActor | ApiActor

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
  run: (actor: ToolActor, input: z.infer<I>) => Promise<unknown>,
): McpTool => ({
  tool: { name, description, input, run: run as unknown as CarouselTool['run'] },
  annotations: options.annotations,
  brand: options.brand as ToolBrandResolver,
})
