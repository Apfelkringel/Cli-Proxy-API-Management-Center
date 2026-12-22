import { afterEach, describe, expect, test } from 'bun:test';
import {
  buildCodexResponsesEndpoint,
  buildOpenAIChatCompletionsEndpoint,
} from '../src/components/providers/utils';
import { apiCallApi } from '../src/services/api/apiCall';
import { modelsApi } from '../src/services/api/models';

const BASE_URL = 'https://api.moonshot.ai/v1';
const originalApiCallRequest = apiCallApi.request;

afterEach(() => {
  apiCallApi.request = originalApiCallRequest;
});

describe('Kimi as an ordinary provider', () => {
  test('builds the chat and Responses endpoints from the versioned base URL', () => {
    expect(buildOpenAIChatCompletionsEndpoint(BASE_URL)).toBe(
      'https://api.moonshot.ai/v1/chat/completions'
    );
    expect(buildCodexResponsesEndpoint(BASE_URL)).toBe('https://api.moonshot.ai/v1/responses');
  });

  test('discovers models through the versioned OpenAI endpoint', async () => {
    let requestedUrl = '';
    apiCallApi.request = (async (payload) => {
      requestedUrl = payload.url;
      return { statusCode: 200, header: {}, bodyText: '', body: { data: [] } };
    }) as typeof apiCallApi.request;

    await modelsApi.fetchModelsViaApiCall(BASE_URL, 'test-key');

    expect(requestedUrl).toBe('https://api.moonshot.ai/v1/models');
  });
});
