// An agent's script, run with the MCP tool `run` (src/mcp/run.ts), for the browser tests.

import type { Client } from '@modelcontextprotocol/client';
import { expect } from '@playwright/test';

/** What `run` gives back. */
export type RunAnswer = {
  result?: unknown;
  logs?: string[];
  workbooks?: {
    name: string;
    link: string;
    change: { placed: true; version: number } | { refused: string } | null;
  }[];
  error?: { message: string; line?: number };
};

/** Runs a script: its answer, and whether it failed. */
export async function run(
  client: Client,
  script: string,
): Promise<RunAnswer & { isError: boolean }> {
  const result = await client.callTool({ name: 'run', arguments: { script } });
  const text = (result.content as { text: string }[]).map((part) => part.text).join('');
  return { ...(JSON.parse(text) as RunAnswer), isError: result.isError === true };
}

/** A script's answer; the test fails if the script did. */
export async function runOk(client: Client, script: string): Promise<RunAnswer> {
  const { isError, ...answer } = await run(client, script);
  expect(isError, JSON.stringify(answer)).toBe(false);
  return answer;
}

/** A script that opens `file` (as `wb`) and does `then` in it. */
export function inFile(file: string, then: string): string {
  return `const wb = await workbooks.open(${JSON.stringify(file)});\n${then}`;
}
