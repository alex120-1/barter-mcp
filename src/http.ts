import { ServiceConfig } from './config.js';

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  headers?: Record<string, string | undefined>;
  timeoutMs?: number;
}

export interface ApiResponse {
  url: string;
  status: number;
  headers: Record<string, string>;
  contentType: string;
  data: unknown;
  rawText: string;
}

export class HttpRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly url: string,
    public readonly responseText: string,
  ) {
    super(message);
  }
}

function joinUrl(baseUrl: string, path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${baseUrl}${normalizedPath}`;
}

function buildQueryString(query?: Record<string, string | number | boolean | null | undefined>): string {
  if (!query) {
    return '';
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined) {
      continue;
    }

    params.set(key, String(value));
  }

  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

function normalizeHeaders(headers: Headers): Record<string, string> {
  const normalized: Record<string, string> = {};
  headers.forEach((value, key) => {
    normalized[key] = value;
  });
  return normalized;
}

function parseResponseBody(rawText: string, contentType: string): unknown {
  if (!rawText) {
    return null;
  }

  if (contentType.includes('application/json')) {
    return JSON.parse(rawText);
  }

  if (rawText.startsWith('{') || rawText.startsWith('[')) {
    try {
      return JSON.parse(rawText);
    } catch {
      return rawText;
    }
  }

  return rawText;
}

export async function requestApi(
  service: ServiceConfig,
  options: RequestOptions,
): Promise<ApiResponse> {
  if (!service.baseUrl) {
    throw new Error('Base URL is not configured for this service.');
  }

  const method = options.method ?? 'GET';
  const url = `${joinUrl(service.baseUrl, options.path)}${buildQueryString(options.query)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 30000);

  try {
    const headers: Record<string, string> = {
      accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
      'user-agent': 'barterswap-mcp/0.1.0',
      ...service.defaultHeaders,
    };

    for (const [key, value] of Object.entries(options.headers ?? {})) {
      if (value !== undefined) {
        headers[key] = value;
      }
    }

    let body: string | undefined;
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(options.body);
    }

    const response = await fetch(url, {
      method,
      headers,
      body,
      signal: controller.signal,
    });

    const rawText = await response.text();
    const contentType = response.headers.get('content-type') ?? '';

    if (!response.ok) {
      throw new HttpRequestError(
        `HTTP ${response.status} when calling ${url}`,
        response.status,
        url,
        rawText,
      );
    }

    return {
      url,
      status: response.status,
      headers: normalizeHeaders(response.headers),
      contentType,
      data: parseResponseBody(rawText, contentType),
      rawText,
    };
  } catch (error) {
    if (error instanceof HttpRequestError) {
      throw error;
    }

    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Request timed out after ${options.timeoutMs ?? 30000}ms: ${url}`);
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
