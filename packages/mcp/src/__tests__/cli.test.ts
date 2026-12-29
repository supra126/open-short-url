import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

it('starts when run through a symlink, as npm installs the command', () => {
  const dir = mkdtempSync(join(tmpdir(), 'osu-mcp-'));
  try {
    const bin = join(dir, 'open-short-url-mcp.ts');
    symlinkSync(resolve('src/index.ts'), bin);
    const result = spawnSync(process.execPath, ['--import', 'tsx', bin], {
      env: {
        PATH: process.env.PATH,
        API_URL: 'http://127.0.0.1:1',
        API_KEY: 'k',
      },
      input: '',
      encoding: 'utf8',
      timeout: 15_000,
    });
    expect(result.stderr).toContain('MCP Server running on stdio');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20_000);
