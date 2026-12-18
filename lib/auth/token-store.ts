import type { UserRole } from "@/types/user";

const USER_KEY = "myanflix_user";

export interface StoredUser {
  id: string;
  username: string;
  role: UserRole;
}

function isBrowser() {
  return typeof window !== "undefined";
}

// Only a non-credential cookie selector survives reload. It cannot be
// exchanged without the matching API-origin HttpOnly cookie.
const SESSION_KEY = "myanflix_browser_session";
let access: string | null = null;
let selector: string | null = null;
if (isBrowser()) {
  window.localStorage.removeItem("myanflix_access_token");
  window.localStorage.removeItem("myanflix_refresh_token");
  selector = window.localStorage.getItem(SESSION_KEY);
  window.addEventListener?.("storage", (event) => {
    if ((event.key === SESSION_KEY || !event.key) && selector !== window.localStorage.getItem(SESSION_KEY)) {
      // A different login must get its own query cache, socket and download owner.
      access = null;
      window.location.reload();
    }
  });
}

function storeSession(token: string, handle: string) {
  access = token;
  selector = handle;
  if (/^cookie\.[0-9a-f-]{36}$/.test(handle)) window.localStorage.setItem(SESSION_KEY, handle);
  else window.localStorage.removeItem(SESSION_KEY);
}

export const tokenStore = {
  getAccessToken(): string | null {
    return access;
  },
  getRefreshToken(): string | null {
    return selector;
  },

  getUser(): StoredUser | null {
    if (!isBrowser()) return null;
    const raw = window.localStorage.getItem(USER_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredUser;
    } catch {
      return null;
    }
  },
  setSession(accessToken: string, refreshToken: string, user: StoredUser): void {
    if (!isBrowser()) return;
    storeSession(accessToken, refreshToken);
    window.localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  updateTokens(accessToken: string, refreshToken: string): void {
    if (!isBrowser()) return;
    storeSession(accessToken, refreshToken);
  },
  clear(): void {
    if (!isBrowser()) return;
    access = null;
    selector = null;
    window.localStorage.removeItem(SESSION_KEY);
    window.localStorage.removeItem(USER_KEY);
  },
};

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();

/** AuthProvider subscribes so a failed token refresh can force a logout. */
export function onUnauthorized(listener: Listener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

export function notifyUnauthorized(): void {
  unauthorizedListeners.forEach((listener) => listener());
}
