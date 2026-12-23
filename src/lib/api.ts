// Unified API adapter powered by Supabase Auth, PostgREST Database, and Storage.
import {
  handleSupabaseBlobUrl,
  handleSupabaseDownload,
  handleSupabaseRequest,
  ServiceError,
} from './supabaseService.ts';

let memoryToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  try {
    return await handleSupabaseRequest<T>(url, init);
  } catch (err) {
    if (err instanceof ServiceError) {
      if (err.status === 401 && memoryToken && !url.includes('/api/auth/login')) {
        onUnauthorized?.();
      }
      throw new ApiError(err.message, err.status, err.data);
    }
    throw new ApiError(err instanceof Error ? err.message : 'Request failed.', 500);
  }
}

export async function apiDownload(url: string, fallbackFileName: string): Promise<void> {
  try {
    await handleSupabaseDownload(url, fallbackFileName);
  } catch (err) {
    if (err instanceof ServiceError) {
      throw new ApiError(err.message, err.status, err.data);
    }
    throw new ApiError(err instanceof Error ? err.message : 'Download failed.', 500);
  }
}

export async function apiFetchBlobUrl(url: string): Promise<string> {
  try {
    return await handleSupabaseBlobUrl(url);
  } catch (err) {
    if (err instanceof ServiceError) {
      throw new ApiError(err.message, err.status, err.data);
    }
    throw new ApiError(err instanceof Error ? err.message : 'Unable to load receipt.', 500);
  }
}

export function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v));
    }
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}
