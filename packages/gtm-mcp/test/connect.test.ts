// The '@tagpilot/gtm-mcp/connect' library export: the GTM MCP sign-in and tools on another server.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  AuthPendingError,
  CONNECTION_INSTRUCTIONS,
  GTM_INSTRUCTIONS,
  GTM_TOOL_NAMES,
  createConnection,
  registerConnectTools,
  registerGtmTools,
  status,
} from '../src/connect.js';
import { createServer } from '../src/server.js';
import { PRODUCT } from '../src/product.js';
import { mockFetch, startMockServer, tempDir, withConnection } from '../../mcp-core/test/helpers.js';
import { ACCOUNT, CONTAINER, gtmRoutes } from './fixtures.js';

async function link(server: McpServer) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const text = (r: unknown) => ((r as CallToolResult).content[0] as { text: string }).text;

describe('@tagpilot/gtm-mcp/connect', () => {
  test('registerGtmTools adds the data tools next to the host server\'s own, minus the excluded ones', async () => {
    const host = new McpServer({ name: 'host', version: '1' });
    host.registerTool('gtm_list_accounts', { inputSchema: {} }, async () => ({ content: [{ type: 'text', text: 'host' }] }));
    const f = mockFetch(gtmRoutes);
    const tokens = { getAccessToken: async () => 'tok', invalidateAccessToken: () => {} };
    const registered = registerGtmTools(host, tokens, {
      exclude: ['list_accounts', 'list_containers', 'list_workspaces', 'get_container', 'find_references'],
      api: { fetchImpl: f.fetch, retryBaseMs: 0 },
    });
    assert.deepEqual(registered, ['list_versions', 'get_live_version', 'get_tag', 'get_trigger', 'get_variable', 'diff', 'audit_container']);
    const client = await link(host);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name), ['gtm_list_accounts', ...registered]);

    const res = (await client.callTool({ name: 'get_tag', arguments: { account_id: ACCOUNT, container_id: CONTAINER, name: 'GA4 - purchase' } })) as CallToolResult;
    assert.equal(res.isError ?? false, false, text(res));
    assert.equal(JSON.parse(text(res)).tag.name, 'GA4 - purchase');
    assert.ok(f.calls.length > 0);
    for (const c of f.calls) assert.equal((c.init.headers as Record<string, string>).authorization, 'Bearer tok');
    await client.close();
  });

  test('registerGtmTools rejects an unknown tool name in exclude', () => {
    const host = new McpServer({ name: 'host', version: '1' });
    const tokens = { getAccessToken: async () => 'tok', invalidateAccessToken: () => {} };
    // @ts-expect-error: not a gtm-mcp tool
    assert.throws(() => registerGtmTools(host, tokens, { exclude: ['gtm_diff'] }), /unknown tool "gtm_diff"/);
  });

  test('GTM_TOOL_NAMES is exactly the server\'s data tools, in order', async () => {
    const client = await link(createServer(withConnection({ getAccessToken: async () => 'x', invalidateAccessToken: () => {} }, PRODUCT)));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name), [...GTM_TOOL_NAMES, 'connect', 'connection_status']);
    await client.close();
  });

  test('the server instructions are the data-tool instructions plus CONNECTION_INSTRUCTIONS', async () => {
    const client = await link(createServer(withConnection({ getAccessToken: async () => 'x', invalidateAccessToken: () => {} }, PRODUCT)));
    assert.equal(client.getInstructions(), `${GTM_INSTRUCTIONS}\n${CONNECTION_INSTRUCTIONS}`);
    assert.match(CONNECTION_INSTRUCTIONS, /read-only Google Tag Manager access/);
    await client.close();
  });

  test('createConnection uses GTM_MCP_CONFIG_DIR and the device connect; the connect tools work on a host server', async () => {
    let started = 0;
    const api = await startMockServer((req) => {
      if (req.path === '/v3/public/ga4/device') {
        started++;
        assert.equal(req.body.product, 'gtm');
        return {
          status: 201,
          body: { device_code: 'dev-1', user_code: 'GTMX-2345', verification_uri: 'https://app.example/connect', verification_uri_complete: 'https://app.example/connect?code=GTMX-2345', interval: 60, expires_in: 600 },
        };
      }
      return { status: 400, body: { error: 'authorization_pending' } };
    });
    const dir = tempDir();
    const env = { TAGPILOT_API_URL: api.url, GTM_MCP_CONFIG_DIR: dir, GTM_MCP_NO_BROWSER: '1', GTM_MCP_AUTH_WAIT_SECONDS: '0' };
    const connection = createConnection({ env, logEvents: false, clientName: () => 'host-client' });
    try {
      assert.equal(connection.mode, 'device');
      assert.equal(path.dirname(connection.cacheFile), dir);
      assert.deepEqual(connection.connectionState(), { state: 'not_connected' });

      const host = new McpServer({ name: 'host', version: '1' }, { instructions: CONNECTION_INSTRUCTIONS });
      registerConnectTools(host, connection);
      host.registerTool('read', { inputSchema: { x: z.string().optional() } }, async () => {
        await connection.getAccessToken();
        return { content: [{ type: 'text', text: 'read' }] };
      });
      const client = await link(host);
      assert.deepEqual((await client.listTools()).tools.map((t) => t.name), ['connect', 'connection_status', 'read']);

      // A data read before connecting starts the device connect and says what to show the user.
      await assert.rejects(connection.getAccessToken(), (e: Error) => e instanceof AuthPendingError && /GTMX-2345/.test(e.message));
      const st = (await client.callTool({ name: 'connection_status', arguments: { wait: false } })) as CallToolResult;
      assert.match(text(st), /^waiting:/);
      assert.match(text(st), /GTMX-2345/);
      const c = (await client.callTool({ name: 'connect', arguments: {} })) as CallToolResult;
      assert.match(text(c), /GTMX-2345/);
      assert.equal(started, 1, 'connect reuses the sign-in in progress');
      assert.ok(!fs.existsSync(connection.cacheFile), 'nothing saved before the approval');
      assert.ok(status(env).some((l) => l.startsWith('device: not connected')));
      await client.close();
    } finally {
      connection.close();
      await api.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('createConnection with TAGPILOT_API_KEY uses that key\'s token file', () => {
    const dir = tempDir();
    const connection = createConnection({ env: { TAGPILOT_API_KEY: 'tpk_gtm_test', GTM_MCP_CONFIG_DIR: dir }, logEvents: false });
    assert.equal(connection.mode, 'key');
    assert.match(path.basename(connection.cacheFile), /^[0-9a-f]{16}\.json$/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
