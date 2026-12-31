import type { AdminOverview, UserOverview } from "../../shared/types";

export type Session = UserOverview | AdminOverview;
export type RefreshState = "idle" | "refreshing" | "updated" | "error";

/** A failed request. Not `explained` when the reply had no message from the app, as when a proxy gives up on it. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly explained: boolean
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {})
    }
  });
  const json = response.headers.get("content-type")?.includes("application/json") ? await response.json() : undefined;
  if (!response.ok) {
    throw new ApiError(json?.error ?? response.statusText, Boolean(json?.error));
  }
  return json as T;
}
