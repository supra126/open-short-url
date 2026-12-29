import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const TOKEN = 'test-token';
const backendAuth: (string | undefined)[] = [];
let backend: Server;
let mcp: ChildProcess;
let baseUrl: string;

function listen(server: Server) {
  return new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve((server.address() as AddressInfo).port)
    )
  );
}

function startMcp(env: Record<string, string>) {
  return spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    env: {
      PATH: process.env.PATH,
      API_KEY: 'operator-key',
      MCP_TRANSPORT: 'http',
      ...env,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

function post(body: object, headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const initialize = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  },
};

const listUsers = {
  jsonrpc: '2.0',
  id: 2,
  method: 'tools/call',
  params: { name: 'list_users', arguments: {} },
};

describe('HTTP transport authentication', () => {
  beforeAll(async () => {
    backend = createServer((req, res) => {
      backendAuth.push(req.headers.authorization);
      res.setHeader('Content-Type', 'application/json');
      res.end('{"data":[]}');
    });
    const backendPort = await listen(backend);

    const probe = createServer();
    const port = await listen(probe);
    await new Promise((resolve) => probe.close(resolve));

    baseUrl = `http://127.0.0.1:${port}`;
    mcp = startMcp({
      API_URL: `http://127.0.0.1:${backendPort}`,
      MCP_PORT: String(port),
      MCP_AUTH_TOKEN: TOKEN,
    });
    await new Promise<void>((resolve, reject) => {
      mcp.stderr!.on('data', (chunk) => {
        if (String(chunk).includes('running on')) resolve();
      });
      mcp.once('exit', (code) => reject(new Error(`MCP exited: ${code}`)));
    });
  }, 20_000);

  afterAll(() => {
    mcp?.kill();
    backend?.close();
  });

  it('rejects missing and invalid credentials', async () => {
    for (const authorization of [
      undefined,
      'Bearer wrong',
      `Bearer ${TOKEN}x`,
      `Basic ${TOKEN}`,
      TOKEN,
    ]) {
      const res = await post(
        initialize,
        authorization ? { Authorization: authorization } : {}
      );
      expect(res.status).toBe(401);
      expect(res.headers.get('mcp-session-id')).toBeNull();
    }
  });

  it('allows tool calls with the token and checks it on every request', async () => {
    const auth = { Authorization: `Bearer ${TOKEN}` };
    const init = await post(initialize, auth);
    expect(init.status).toBe(200);
    const session = { 'mcp-session-id': init.headers.get('mcp-session-id')! };

    expect((await post(listUsers, session)).status).toBe(401);
    for (const method of ['GET', 'DELETE']) {
      const res = await fetch(`${baseUrl}/mcp`, { method, headers: session });
      expect(res.status).toBe(401);
    }
    expect(backendAuth).toEqual([]);

    const call = await post(listUsers, { ...session, ...auth });
    expect(call.status).toBe(200);
    await call.text();
    expect(backendAuth).toEqual(['Bearer operator-key']);
  });

  it('does not start without MCP_AUTH_TOKEN', async () => {
    const child = startMcp({ API_URL: 'http://127.0.0.1:1', MCP_PORT: '0' });
    let stderr = '';
    child.stderr!.on('data', (chunk) => (stderr += chunk));
    const code = await new Promise((resolve) => child.once('close', resolve));
    expect(code).toBe(1);
    expect(stderr).toContain('MCP_AUTH_TOKEN is required');
  }, 20_000);
});
