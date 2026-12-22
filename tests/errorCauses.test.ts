import { describe, expect, test } from 'bun:test';
import {
  alternativeModels,
  groupFailures,
  readErrorLog,
  type ErrorCause,
} from '@/features/logs/model/errorCauses';

const log = ({
  status = 400,
  answer = '{"error":{"message":"bad request"}}',
  request = '{"model":"gpt-6.1-terra","input":"hi"}',
  agent = 'T3 Code/0.179.0 (darwin)',
} = {}) =>
  [
    '=== REQUEST INFO ===',
    'URL: /v1/responses',
    '',
    '=== HEADERS ===',
    'Content-Type: application/json',
    `User-Agent: ${agent}`,
    '',
    '=== REQUEST BODY ===',
    request,
    '',
    '=== API RESPONSE ===',
    'Status: 200',
    '',
    '=== RESPONSE ===',
    `Status: ${status}`,
    'Content-Type: application/json',
    '',
    'Body:',
    answer,
    '',
  ].join('\n');

describe('readErrorLog', () => {
  test('names the model, the program and what the client was told', () => {
    const answer =
      '{"error":{"code":"model_not_found","message":"unknown provider for model gpt-6.1-terra"}}';
    expect(readErrorLog(log({ answer }))).toEqual({
      cause: 'model',
      model: 'gpt-6.1-terra',
      program: 'T3 Code',
      message: 'unknown provider for model gpt-6.1-terra',
    });
  });

  test('reads a WebSocket log, which has no request and no answer body', () => {
    const error =
      '{"error":{"message":"unknown provider for model gpt-6.1-terra","code":"model_not_found"}}';
    const webSocketLog = log({ request: '', answer: '' }).replace(
      '=== API RESPONSE ===\nStatus: 200',
      `=== API ERROR RESPONSE ===\nHTTP Status: 400\n${error}\n`
    );
    expect(readErrorLog(webSocketLog)).toEqual({
      cause: 'model',
      model: 'gpt-6.1-terra',
      program: 'T3 Code',
      message: 'unknown provider for model gpt-6.1-terra',
    });
  });

  const causes: [ErrorCause, number, string][] = [
    ['limit', 429, '{"error":{"message":"slow down"}}'],
    ['limit', 400, '{"error":{"type":"usage_limit_reached"}}'],
    ['auth', 401, '{"error":"invalid api key"}'],
    ['auth', 403, 'forbidden'],
    ['too_long', 400, '{"error":{"message":"prompt is too long: 210000 tokens"}}'],
    ['too_long', 413, ''],
    ['timeout', 504, ''],
    ['cancelled', 499, ''],
    ['provider', 529, '{"error":{"message":"Overloaded"}}'],
    ['rejected', 400, '{"error":{"message":"invalid tool"}}'],
  ];
  for (const [cause, status, answer] of causes) {
    test(`${status} ${answer || 'without an answer'} is ${cause}`, () => {
      expect(readErrorLog(log({ status, answer })).cause).toBe(cause);
    });
  }

  test('ignores logs and error words quoted in the request', () => {
    const quoted = JSON.stringify({ model: 'claude-opus-5-6', input: 'usage_limit\n' + log() });
    const read = readErrorLog(log({ status: 500, answer: 'broken', request: quoted }));
    expect(read).toMatchObject({ cause: 'provider', model: 'claude-opus-5-6', message: 'broken' });
  });

  test('finds the model in a cut-off request', () => {
    expect(readErrorLog(log({ request: '{"model": "gpt-6-luna","input":"cut' })).model).toBe(
      'gpt-6-luna'
    );
  });

  test('survives a file that is no request log', () => {
    expect(readErrorLog('')).toEqual({ cause: 'other', model: null, program: null, message: '' });
  });
});

describe('groupFailures', () => {
  test('counts equal failures and keeps the newest log on top', () => {
    const terra = readErrorLog(log());
    const claude = readErrorLog(log({ agent: 'claude-cli/3.0' }));
    const groups = groupFailures([
      { file: { name: 'old', modified: 1 }, request: terra },
      { file: { name: 'other', modified: 2 }, request: claude },
      { file: { name: 'new', modified: 3 }, request: terra },
    ]);
    expect(groups.map(({ program, count, latest }) => [program, count, latest.name])).toEqual([
      ['T3 Code', 2, 'new'],
      ['Claude Code', 1, 'other'],
    ]);
  });
});

test('alternatives are models of the same make', () => {
  const offered = [
    'claude-opus-5-6',
    'gpt-5.6-sol',
    'gpt-6-luna',
    'gpt-6-sol',
    'gpt-6.1-terra',
    'gpt-image-2.6',
  ];
  expect(alternativeModels('gpt-6.1-terra', offered)).toEqual([
    'gpt-6-sol',
    'gpt-6-luna',
    'gpt-5.6-sol',
  ]);
  expect(alternativeModels('unheard-of', offered)).toEqual([]);
});
