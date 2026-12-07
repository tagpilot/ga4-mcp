// All of gtm-mcp's own tools (everything except connect / connection_status), as one registration
// shared by the server and the '@tagpilot/gtm-mcp/connect' library export.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AccessTokenSource } from '../core.js';
import { GtmApi, type GtmApiOptions } from '../google/api.js';
import { registerAnalysisTools } from './analysis.js';
import { registerContainerTools } from './containers.js';
import { registerEntityTools } from './entities.js';

/** The data tools, in registration order. */
export const GTM_TOOL_NAMES = [
  'list_accounts',
  'list_containers',
  'list_workspaces',
  'get_container',
  'list_versions',
  'get_live_version',
  'get_tag',
  'get_trigger',
  'get_variable',
  'find_references',
  'diff',
  'audit_container',
] as const;

export type GtmToolName = (typeof GTM_TOOL_NAMES)[number];

/** How to use the data tools; the server's `instructions` add the connecting part. */
export const GTM_INSTRUCTIONS = `Read-only Google Tag Manager tools by Tag Pilot: they never create, change, publish or delete anything.
Start with list_accounts, then list_containers (container_id is the numeric ID; the public "GTM-XXXXXXX" ID works too).
Tools read the live (published) version unless you pass workspace_id (unpublished changes, see list_workspaces) or version_id (see list_versions); say which one you read.
get_container gives a compact overview; get_tag, get_trigger and get_variable return one entity in full, and find_references shows what uses a variable, trigger, tag or template. Check it before suggesting changes or deletions.
diff shows what publishing a workspace would change; audit_container is a Tag Pilot health check.
The Tag Manager API has low rate limits. Results are cached for a minute, so one get_container plus the get_* tools is cheaper than many lists.`;

export interface RegisterGtmToolsOptions {
  /** Tool names not to register, e.g. ones the host server already has its own version of. */
  exclude?: Iterable<GtmToolName>;
  /** Tag Manager API client options (API URL, fetch, retries, cache). */
  api?: GtmApiOptions;
  /** Current time in ms for the audit (injectable for tests). */
  now?: () => number;
}

/** Registers the data tools on `server`, reading with `tokens`. Returns the names registered. */
export function registerGtmTools(server: McpServer, tokens: AccessTokenSource, options: RegisterGtmToolsOptions = {}): GtmToolName[] {
  const { exclude = [], api = {}, now = Date.now } = options;
  const skip = new Set<string>(exclude);
  for (const name of skip) {
    if (!(GTM_TOOL_NAMES as readonly string[]).includes(name)) throw new Error(`registerGtmTools: unknown tool "${name}" in exclude`);
  }
  const registered: GtmToolName[] = [];
  // The tool modules register everything; this view of the server drops the excluded ones.
  const target = new Proxy(server, {
    get(t, key, receiver) {
      if (key !== 'registerTool') return Reflect.get(t, key, receiver);
      return (name: GtmToolName, ...rest: unknown[]) => {
        if (skip.has(name)) return undefined;
        registered.push(name);
        return (t.registerTool as (...a: unknown[]) => unknown)(name, ...rest);
      };
    },
  });
  const ctx = { server: target, api: new GtmApi(tokens, api), now };
  registerContainerTools(ctx);
  registerEntityTools(ctx);
  registerAnalysisTools(ctx);
  return registered;
}
