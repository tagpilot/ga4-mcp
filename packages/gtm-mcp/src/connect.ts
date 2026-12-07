// '@tagpilot/gtm-mcp/connect': the GTM MCP's Tag Pilot sign-in and tools as a library, for other MCP
// servers that read Tag Manager on the user's behalf (e.g. a GTM import-file composer). It uses the
// same device connect, credential directory and environment variables as the gtm-mcp server, so a
// computer connected once is connected for both.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  connectionInstructions,
  createConnectRenderer,
  createTokenManager,
  loadConfig,
  logout as logoutCommand,
  registerConnectTools as registerCoreConnectTools,
  setLogName,
  status as statusCommand,
  type AccessTokenSource,
  type ConnectionManager,
  type ConnectionState,
} from './core.js';
import { PRODUCT } from './product.js';

export { PRODUCT } from './product.js';
export { VERSION } from './version.js';
export { GTM_INSTRUCTIONS, GTM_TOOL_NAMES, registerGtmTools, type GtmToolName, type RegisterGtmToolsOptions } from './tools/index.js';
export type { GtmApiOptions } from './google/api.js';
export {
  AuthPendingError,
  ReauthRequiredError,
  SignInFailedError,
  GoogleApiError,
  type AccessTokenSource,
  type ConnectionManager,
  type ConnectionState,
} from './core.js';

/** The connecting part of a server's `instructions` (what to show the user, when to call connect). */
export const CONNECTION_INSTRUCTIONS = connectionInstructions(PRODUCT);

export interface TagPilotConnection extends AccessTokenSource, ConnectionManager {
  /** 'device' (device connect) or 'key' (TAGPILOT_API_KEY). */
  readonly mode: 'device' | 'key';
  /** The credential file in use. */
  readonly cacheFile: string;
  /** Stops a sign-in in progress (its poll timer would otherwise keep the process alive). */
  close(): void;
}

export interface ConnectionOptions {
  /**
   * Environment to read TAGPILOT_API_KEY, TAGPILOT_API_URL and the GTM_MCP_* variables from
   * (GTM_MCP_CONFIG_DIR, GTM_MCP_NO_BROWSER, GTM_MCP_BROWSER, GTM_MCP_AUTH_WAIT_SECONDS). Default process.env.
   */
  env?: NodeJS.ProcessEnv;
  /** The MCP client's name, for the device label ("GTM MCP · <client> on <host>"). */
  clientName?: () => string | undefined;
  /** Prefix of the stderr log lines (default "gtm-mcp"). */
  logName?: string;
  /** Write connect progress (link, code, connected) to stderr. Default true. */
  logEvents?: boolean;
  /** Shown after a failed sign-in in the stderr log. */
  retryHint?: string;
}

/**
 * The token source + connection manager the gtm-mcp server uses: `getAccessToken()` returns a
 * Google access token with tagmanager.readonly, starting the device connect when needed (it then
 * throws AuthPendingError, whose message says what to show the user).
 */
export function createConnection(options: ConnectionOptions = {}): TagPilotConnection {
  if (options.logName) setLogName(options.logName);
  const config = loadConfig(PRODUCT, options.env);
  const tokens = createTokenManager(PRODUCT, config, { clientName: options.clientName });
  if (options.logEvents !== false) {
    const renderer = createConnectRenderer({
      product: PRODUCT,
      retryHint: options.retryHint ?? 'Ask your AI assistant again (or call the connect tool) to get a new link.',
    });
    tokens.onEvent((e) => renderer.handle(e));
  }
  return tokens;
}

/** Registers the `connect` and `connection_status` tools on `server`. */
export function registerConnectTools(server: McpServer, connection: ConnectionManager): void {
  registerCoreConnectTools({ server, connection });
}

/** Connects from a terminal: prints the link and code, waits for the approval. Resolves true when connected. */
export async function login(options: Pick<ConnectionOptions, 'env' | 'retryHint'> = {}): Promise<boolean> {
  const manager = createTokenManager(PRODUCT, loadConfig(PRODUCT, options.env));
  const state: ConnectionState = manager.connectionState();
  if (state.state === 'connected') {
    process.stderr.write(`Already connected (${manager.cacheFile}).\n`);
    return true;
  }
  const renderer = createConnectRenderer({ product: PRODUCT, animate: true, retryHint: options.retryHint ?? 'Run login again to try again.' });
  manager.onEvent((e) => renderer.handle(e));
  try {
    await manager.getAccessToken(Number.POSITIVE_INFINITY);
  } catch {
    renderer.stop();
    return false;
  }
  process.stderr.write(`  Saved to ${manager.cacheFile}\n`);
  return true;
}

/** Removes the saved connection (as `gtm-mcp logout`); returns the lines to print. */
export function logout(env: NodeJS.ProcessEnv = process.env): string[] {
  return logoutCommand(PRODUCT, loadConfig(PRODUCT, env));
}

/** Describes the saved connection (as `gtm-mcp status`); returns the lines to print. */
export function status(env: NodeJS.ProcessEnv = process.env): string[] {
  return statusCommand(PRODUCT, loadConfig(PRODUCT, env));
}
