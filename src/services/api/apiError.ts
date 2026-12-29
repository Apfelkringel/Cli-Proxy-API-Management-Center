import type { ApiError } from '@/types';
import { isRecord } from '@/utils/helpers';

export interface ParsedApiErrorResponse {
  message: string;
  apiCode?: string;
}

const readString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

/**
 * Parse the Management API's error envelope.
 *
 * Newer endpoints use `error` as a stable machine-readable code and `message`
 * as the human-readable detail. Older endpoints may put the only useful text
 * directly in `error`, so that remains a fallback.
 */
export const parseApiErrorResponse = (
  responseData: unknown,
  fallbackMessage: string
): ParsedApiErrorResponse => {
  if (!isRecord(responseData)) {
    return {
      message: readString(responseData) || readString(fallbackMessage) || 'Request failed',
    };
  }

  const errorValue = responseData.error;
  const errorRecord = isRecord(errorValue) ? errorValue : null;
  const stringError = readString(errorValue);
  const apiCode = stringError || readString(errorRecord?.code) || undefined;
  const message =
    readString(responseData.message) ||
    readString(errorRecord?.message) ||
    stringError ||
    readString(fallbackMessage) ||
    'Request failed';

  return { message, apiCode };
};

/**
 * Enrich an ApiError whose response body was requested as a Blob (or custom text reader)
 * so human-readable JSON (or opted-in non-HTML plain-text) error messages from the backend are preserved.
 */
export const enrichApiErrorFromBlob = async (
  error: unknown,
  readStream?: (stream: ReadableStream<Uint8Array>) => Promise<string>,
  options?: { allowPlainText?: boolean }
): Promise<void> => {
  if (!(error instanceof Error)) return;
  const apiError = error as ApiError;
  const body = apiError.data ?? apiError.details;
  let text: string;
  try {
    if (body instanceof Blob) {
      text = await body.text();
    } else if (readStream && body instanceof ReadableStream) {
      text = await readStream(body);
    } else {
      return;
    }
  } catch {
    return;
  }

  const trimmed = text.trim();
  if (!trimmed) return;
  try {
    const parsedJson: unknown = JSON.parse(trimmed);
    const parsed = parseApiErrorResponse(parsedJson, apiError.message);
    apiError.message = parsed.message;
    if (parsed.apiCode !== undefined) apiError.apiCode = parsed.apiCode;
  } catch {
    if (options?.allowPlainText && !/^<[!a-z]/i.test(trimmed)) {
      apiError.message = trimmed;
    }
  }
};
