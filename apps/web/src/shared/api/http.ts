import type { ValidationResult } from "./contracts";
import { localizeApiErrorMessage } from "./errorMessages";

export const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:8000";

const DEV_PERSONA_STORAGE_KEY = "docfill.dev_persona_uid";

let devPersonaRevision = 0;
const devPersonaListeners = new Set<() => void>();

export type AuthTokenProvider = () => Promise<string | null>;
export type UnauthorizedHandler = () => void;

let authTokenProvider: AuthTokenProvider | null = null;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setAuthTokenProvider(provider: AuthTokenProvider | null): void {
  authTokenProvider = provider;
}

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

export function getDevPersonaUid(): string | null {
  try {
    return typeof window !== "undefined" ? window.localStorage.getItem(DEV_PERSONA_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

export function setDevPersonaUid(uid: string | null): void {
  try {
    if (typeof window === "undefined") return;
    const previous = window.localStorage.getItem(DEV_PERSONA_STORAGE_KEY);
    if (!uid) {
      window.localStorage.removeItem(DEV_PERSONA_STORAGE_KEY);
    } else {
      window.localStorage.setItem(DEV_PERSONA_STORAGE_KEY, uid);
    }
    if (previous === uid || (!previous && !uid)) return;
  } catch {
    // Ignore storage errors in restricted contexts.
  }
  devPersonaRevision += 1;
  devPersonaListeners.forEach((listener) => listener());
}

export function getDevPersonaRevision(): number {
  return devPersonaRevision;
}

export function subscribeDevPersona(listener: () => void): () => void {
  devPersonaListeners.add(listener);
  return () => {
    devPersonaListeners.delete(listener);
  };
}

export async function withAuthHeaders(init?: RequestInit): Promise<RequestInit | undefined> {
  const headers = new Headers(init?.headers);
  if (headers.has("Authorization")) {
    return init;
  }

  if (authTokenProvider) {
    const token = await authTokenProvider();
    if (!token) return init;
    headers.set("Authorization", `Bearer ${token}`);
    return { ...init, headers };
  }

  const personaUid = getDevPersonaUid();
  if (!personaUid) return init;

  headers.set("Authorization", `Bearer dev:${personaUid}`);
  return { ...init, headers };
}

interface ErrorBody {
  detail?: unknown;
}

export interface ApiFieldError {
  field: string;
  code: string;
  message: string;
}

export class ApiError extends Error {
  readonly code?: string;
  readonly fieldErrors?: ApiFieldError[];
  readonly validation?: ValidationResult;

  constructor(
    message: string,
    readonly status: number,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    if (typeof detail === "object" && detail !== null && !Array.isArray(detail)) {
      const structured = detail as Record<string, unknown>;
      if (typeof structured.code === "string") {
        this.code = structured.code;
      }
      if (Array.isArray(structured.field_errors)) {
        this.fieldErrors = structured.field_errors as ApiFieldError[];
      }
      if (
        typeof structured.validation === "object" &&
        structured.validation !== null &&
        "findings" in structured.validation
      ) {
        this.validation = structured.validation as ValidationResult;
      }
    }
  }
}

async function errorFrom(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => ({}))) as ErrorBody;
  return new ApiError(errorMessage(body.detail), response.status, body.detail);
}

function errorMessage(detail: unknown): string {
  if (typeof detail === "string") return localizeApiErrorMessage(detail);
  if (Array.isArray(detail)) {
    // FastAPI request-validation errors.
    const messages = detail
      .map((item) => (item as { msg?: unknown }).msg)
      .filter((message): message is string => typeof message === "string");
    if (messages.length) return messages.join(" ");
  }
  if (typeof detail === "object" && detail !== null) {
    const obj = detail as { code?: unknown; message?: unknown; findings?: unknown };
    const code = typeof obj.code === "string" ? obj.code : undefined;
    if (typeof obj.message === "string" && obj.message.trim().length > 0) {
      return localizeApiErrorMessage(obj.message, code);
    }
    if ("findings" in obj && Array.isArray(obj.findings)) {
      const firstFailed = obj.findings.find(
        (finding): finding is { status?: unknown; message?: unknown } =>
          typeof finding === "object" && finding !== null && (finding as { status?: unknown }).status === "failed",
      );
      if (typeof firstFailed?.message === "string") return firstFailed.message;
    }
  }
  return "Yêu cầu thất bại.";
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, await withAuthHeaders(init));
  } catch (error) {
    // Keep non-ApiError so callers still treat network loss as retryable.
    if (error instanceof TypeError) {
      throw new Error("Không thể kết nối tới máy chủ. Vui lòng kiểm tra kết nối mạng.", {
        cause: error,
      });
    }
    throw error;
  }
  if (!response.ok) {
    if (response.status === 401 && unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw await errorFrom(response);
  }
  return response;
}

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function apiVoid(path: string, init?: RequestInit): Promise<void> {
  await apiFetch(path, init);
}

export async function apiText(path: string, init?: RequestInit): Promise<string> {
  const response = await apiFetch(path, init);
  return response.text();
}

export interface ApiDownload {
  blob: Blob;
  filename: string | null;
  headers: Headers;
}

function filenameFrom(contentDisposition: string | null): string | null {
  if (!contentDisposition) return null;
  const utf8 = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8?.[1]) return decodeURIComponent(utf8[1]);
  const fallback = contentDisposition.match(/filename="?([^";]+)"?/i);
  return fallback?.[1] ?? null;
}

export async function apiDownload(path: string, init?: RequestInit): Promise<ApiDownload> {
  const response = await apiFetch(path, init);
  return {
    blob: await response.blob(),
    filename: filenameFrom(response.headers.get("Content-Disposition")),
    headers: response.headers,
  };
}

export function apiUrl(path: string): string {
  return path.startsWith("http://") || path.startsWith("https://") ? path : `${API_BASE}${path}`;
}
