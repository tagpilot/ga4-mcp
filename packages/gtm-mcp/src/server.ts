import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { connectionInstructions, registerConnectTools, type AccessTokenSource, type ConnectionManager } from './core.js';
import { PRODUCT } from './product.js';
import type { GtmApiOptions } from './google/api.js';
import { GTM_INSTRUCTIONS, registerGtmTools } from './tools/index.js';
import { VERSION } from './version.js';

const INSTRUCTIONS = `${GTM_INSTRUCTIONS}
${connectionInstructions(PRODUCT)}`;

export function createServer(tokens: AccessTokenSource & ConnectionManager, apiOptions: GtmApiOptions = {}, now: () => number = Date.now): McpServer {
  const server = new McpServer({ name: 'tagpilot-gtm', version: VERSION }, { instructions: INSTRUCTIONS });
  registerGtmTools(server, tokens, { api: apiOptions, now });
  registerConnectTools({ server, connection: tokens });
  return server;
}
