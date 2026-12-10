import axios, { AxiosError, AxiosResponse } from 'axios';
import {
  appEvents,
} from '../config/defaults';
import { detectLocale, translate, type Translator } from '../i18n/runtime';

const translateError: Translator = (key, params) => translate(detectLocale(), key, params);

interface ApiEnvelope<T = unknown> {
  ok: boolean;
  data?: T | null;
  error?: {
    code?: string;
    message?: string;
  } | string;
}

interface HandleRequestOptions<R> {
  map?: (data: unknown) => R;
  quiet?: boolean;
  fallbackOnError?: boolean;
}

const fallbackDelayMs = 120;
const sameOriginApiBaseUrl = '/api';

export const currentApiBaseUrl = () => sameOriginApiBaseUrl;

export class ApiError extends Error {
  status?: number;
  code?: string;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export const apiClient = axios.create({
  baseURL: currentApiBaseUrl(),
  withCredentials: true,
  timeout: 8000,
  headers: {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  },
});

apiClient.interceptors.request.use((config) => {
  config.baseURL = currentApiBaseUrl();
  return config;
});

const isAxiosResponse = (value: unknown): value is AxiosResponse => {
  return Boolean(value && typeof value === 'object' && 'data' in value && 'status' in value);
};

const isApiEnvelope = (value: unknown): value is ApiEnvelope => {
  return Boolean(value && typeof value === 'object' && 'ok' in value);
};

const fallbackFor = <T>(fallback: T): T => {
  return (Array.isArray(fallback) ? [] : fallback) as T;
};

export const demoDataEnabled = () => {
  return Boolean(import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_DATA === 'true');
};

export const unwrapApiData = <T>(response: unknown, fallback: T): T => {
  const body = isAxiosResponse(response) ? response.data : response;

  if (isApiEnvelope(body)) {
    if (!body.ok) {
      return fallbackFor(fallback);
    }
    return body.data == null ? fallbackFor(fallback) : (body.data as T);
  }

  return body == null ? fallbackFor(fallback) : (body as T);
};

const apiErrorFrom = (error: unknown): ApiError => {
  if (error instanceof ApiError) return error;

  const locale = detectLocale();
  const t: Translator = (key, params) => translate(locale, key, params);
  const axiosError = error as AxiosError<ApiEnvelope> | undefined;
  const status = axiosError?.response?.status;
  const payload = axiosError?.response?.data;
  const backendError = payload?.error;
  const code = typeof backendError === 'object' ? backendError?.code : undefined;
  const message = typeof backendError === 'object' ? backendError?.message : backendError;
  if (!status && axiosError?.code === 'ERR_NETWORK') {
    return new ApiError(t('api.network'));
  }
  if (!status && (axiosError?.code === 'ECONNABORTED' || axiosError?.code === 'ETIMEDOUT')) {
    return new ApiError(t('api.timeout'));
  }
  if (status === 401 && ['steam_login_required', 'invalid_steam_credentials'].includes(code || '')) {
    return new ApiError(message || t('api.steamUnauthorized'), status, code);
  }
  if (status === 401) {
    return new ApiError(t('api.unauthorized'), status, 'unauthorized');
  }
  // Keep backend diagnostics in the Chinese UI, where the server's existing text is expected.
  const localizeStatus = !message || locale === 'en-US';
  if (status === 403 && localizeStatus) {
    return new ApiError(t('api.forbidden'), status, code);
  }
  if ((status === 502 || status === 503 || status === 504) && localizeStatus) {
    return new ApiError(
      t('api.temporarilyUnavailable', { status }),
      status,
      code || 'backend_temporarily_unavailable',
    );
  }
  if (status && status >= 500 && status < 600 && localizeStatus) {
    return new ApiError(t('api.serverError', { status }), status, code);
  }
  if (backendError) {
    return new ApiError(message || code || t('api.failed'), status, code);
  }
  if (error instanceof Error) {
    return new ApiError(error.message, status);
  }
  return new ApiError(t('api.failed'), status);
};

const getStatusCode = (error: unknown) => {
  const axiosError = error as AxiosError | undefined;
  return axiosError?.response?.status;
};

const shouldSuppressLog = (error: unknown, quiet?: boolean) => {
  if (quiet) return true;
  const statusCode = getStatusCode(error);
  if (!statusCode) return false;
  return [400, 401, 403, 404, 409, 422, 500, 502, 503, 504].includes(statusCode);
};

const logFallback = (error: unknown, quiet?: boolean) => {
  if (!import.meta.env.DEV) return;
  if (shouldSuppressLog(error, quiet)) {
    const statusCode = getStatusCode(error);
    console.debug('API request used fallback', statusCode ? `HTTP ${statusCode}` : error);
    return;
  }

  console.warn('API request failed, falling back to local data:', error);
};

const notifyAuthError = (error: unknown) => {
  const axiosError = error as AxiosError<ApiEnvelope> | undefined;
  const payloadError = axiosError?.response?.data?.error;
  const errorCode = typeof payloadError === 'object' ? payloadError?.code : undefined;
  if (getStatusCode(error) === 401 && !['steam_login_required', 'invalid_steam_credentials'].includes(errorCode || '') && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(appEvents.authError));
  }
};

export const handleRequest = async <T, R = T>(
  requestFn: () => Promise<unknown>,
  fallback: R,
  options: HandleRequestOptions<R> = {},
): Promise<R> => {
  const fallbackOnError = options.fallbackOnError ?? demoDataEnabled();
  try {
    const response = await requestFn();
    const body = isAxiosResponse(response) ? response.data : response;
    if (!fallbackOnError && isApiEnvelope(body) && !body.ok) {
      const error = body.error;
      if (typeof error === 'string') {
        throw new ApiError(error);
      }
      throw new ApiError(error?.message || error?.code || translateError('api.failed'), undefined, error?.code);
    }
    const data = unwrapApiData<unknown>(response, fallback);
    const mapped = options.map ? options.map(data) : (data as R);
    return mapped == null ? fallbackFor(fallback) : mapped;
  } catch (error) {
    notifyAuthError(error);
    if (!fallbackOnError) {
      throw apiErrorFrom(error);
    }
    logFallback(error, options.quiet);
    await new Promise((resolve) => setTimeout(resolve, fallbackDelayMs));
    return fallbackFor(fallback);
  }
};

export const getErrorMessage = (error: unknown) => {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return translateError('api.operationFailed');
};
