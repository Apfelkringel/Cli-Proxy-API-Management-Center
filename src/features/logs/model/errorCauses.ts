/** Reads why a request failed out of its error log, and groups equal failures. */

import { programName } from '@/features/usage/usageModel';
import type { ErrorLogFile } from '@/services/api/logs';
import { isRecord } from '@/utils/helpers';

export type ErrorCause =
  | 'model'
  | 'limit'
  | 'auth'
  | 'too_long'
  | 'timeout'
  | 'provider'
  | 'cancelled'
  | 'rejected'
  | 'other';

export interface FailedRequest {
  cause: ErrorCause;
  model: string | null;
  program: string | null;
  /** What the client was told, in the words of the provider or the proxy. */
  message: string;
}

export interface FailureGroup extends FailedRequest {
  count: number;
  /** The newest log of the group. */
  latest: ErrorLogFile;
}

const BODY_MARKER = '\n=== REQUEST BODY ===\n';
const RESPONSE_MARKER = '\n=== RESPONSE ===\n';
const UPSTREAM_ERROR_MARKER = '\n=== API ERROR RESPONSE ===\n';
const MAX_MESSAGE_LENGTH = 300;

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function readModel(body: string): string | null {
  const parsed = parseJson(body);
  const model = isRecord(parsed)
    ? textOf(parsed.model)
    : (/"model"\s*:\s*"([^"]+)"/.exec(body)?.[1] ?? '');
  return model || null;
}

function readModelFromUrl(head: string): string | null {
  const url = /^URL:\s*(\S+)/m.exec(head)?.[1];
  if (!url) return null;
  const path = url.split(/[?#]/, 1)[0];
  const rawModel = /\/models\/([^/:?#\s]+)/i.exec(path)?.[1];
  if (!rawModel) return null;
  try {
    return decodeURIComponent(rawModel).trim() || null;
  } catch {
    return rawModel.trim() || null;
  }
}

function readMessage(body: string): string {
  const parsed = parseJson(body);
  let message = body;
  if (isRecord(parsed)) {
    message = isRecord(parsed.error)
      ? textOf(parsed.error.message) || textOf(parsed.error.code)
      : textOf(parsed.error) || textOf(parsed.message) || textOf(parsed.detail);
  }
  message = message.trim();
  return message.length > MAX_MESSAGE_LENGTH
    ? `${message.slice(0, MAX_MESSAGE_LENGTH).trimEnd()} …`
    : message;
}

/** A WebSocket log has neither a request nor an answer body, only this section. */
function readUpstreamError(request: string): { status: number; body: string } {
  const at = request.lastIndexOf(UPSTREAM_ERROR_MARKER);
  if (at < 0) return { status: 0, body: '' };
  const section = request.slice(at + UPSTREAM_ERROR_MARKER.length).split('\n=== ', 1)[0];
  const statusMatch = /^HTTP Status:\s*(\d{3})\b/m.exec(section);
  return {
    status: statusMatch ? Number(statusMatch[1]) : 0,
    body: section.replace(/^HTTP Status:.*\r?\n?/, '').trim(),
  };
}

/** The status alone is ambiguous: providers send 400 for a wrong model and for a long chat. */
function causeOf(status: number, body: string): ErrorCause {
  if (
    /model_not_found|unknown provider for model|model.{0,80}not (?:exist|found|supported)/i.test(
      body
    )
  )
    return 'model';
  if (
    status === 429 ||
    /usage_limit|rate_limit|quota (?:exceeded|exhausted)|cooling down/i.test(body)
  )
    return 'limit';
  if (status === 401 || status === 403) return 'auth';
  if (
    status === 413 ||
    /context_length_exceeded|context window|prompt is too long|maximum context/i.test(body)
  )
    return 'too_long';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 499) return 'cancelled';
  if (status >= 500) return 'provider';
  if (status >= 400) return 'rejected';
  return 'other';
}

export function readErrorLog(log: string): FailedRequest {
  // The request may quote other logs, so the answer is behind the last marker.
  const responseAt = log.lastIndexOf(RESPONSE_MARKER);
  const response = responseAt < 0 ? '' : log.slice(responseAt + RESPONSE_MARKER.length);
  const request = responseAt < 0 ? log : log.slice(0, responseAt);
  const bodyAt = request.indexOf(BODY_MARKER);
  const head = bodyAt < 0 ? request : request.slice(0, bodyAt);
  const requestBody =
    bodyAt < 0 ? '' : request.slice(bodyAt + BODY_MARKER.length).split('\n=== ', 1)[0];

  const upstream = readUpstreamError(request);
  const responseStatus = Number(/^Status: (\d{3})/m.exec(response)?.[1] ?? 0);
  const status = responseStatus || upstream.status;
  const answerAt = response.search(/^Body:/m);
  const answer =
    (answerAt < 0 ? '' : response.slice(answerAt + 'Body:'.length).trim()) || upstream.body;
  const client = /^User-Agent: *([^/\r\n]+)/im.exec(head)?.[1].trim() ?? '';

  return {
    cause: causeOf(status, answer),
    model:
      readModel(requestBody) ??
      readModelFromUrl(head) ??
      /unknown provider for model ([^\s"]+)/.exec(answer)?.[1] ??
      null,
    program: programName(client),
    message: readMessage(answer),
  };
}

/** One entry per cause, model and program, the most recent first. */
export function groupFailures(
  failures: { file: ErrorLogFile; request: FailedRequest }[]
): FailureGroup[] {
  const groups = new Map<string, FailureGroup>();
  const newestFirst = [...failures].sort((a, b) => (b.file.modified ?? 0) - (a.file.modified ?? 0));
  for (const { file, request } of newestFirst) {
    const key = JSON.stringify([request.cause, request.model, request.program]);
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { ...request, count: 1, latest: file });
  }
  return [...groups.values()];
}

const MAX_ALTERNATIVES = 4;

/** Newest models of the same make that an account offers: gpt-6-luna for gpt-6.1-terra. */
export function alternativeModels(model: string, offered: string[]): string[] {
  // Up to the version, which keeps gpt-image-2 out of the list for gpt-6.
  const makeOf = (name: string) => name.split(/\d/, 1)[0].toLowerCase();
  const make = makeOf(model);
  return offered
    .filter((name) => name !== model && makeOf(name) === make)
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .slice(0, MAX_ALTERNATIVES);
}
