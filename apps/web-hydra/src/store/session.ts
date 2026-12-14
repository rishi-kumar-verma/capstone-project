// The signed-in user, their permissions, and the BFF's flags and experiments (Zustand).
// Navigation and route guards ask can(permission) instead of checking role names.
import { create } from "zustand";
import { api, type Experiments, type Flags, type Permission, type Permissions, type User } from "../api";

export type SessionStatus = "loading" | "anonymous" | "signed-in";

export interface SessionState {
  user: User | null;
  permissions: Permissions;
  flags: Flags;
  experiments: Experiments;
  status: SessionStatus;
  /** Reads GET /bff/session; anonymous when there is none. */
  load(): Promise<void>;
  login(username: string, password: string): Promise<void>;
  /** Clears the session here even if the BFF call fails. */
  logout(): Promise<void>;
  /** Forgets the session (the BFF said it expired). */
  reset(): void;
  can(permission: Permission): boolean;
}

const ANONYMOUS = { user: null, permissions: {}, flags: {}, experiments: {}, status: "anonymous" } as const;

export const useSession = create<SessionState>()((set, get) => ({
  ...ANONYMOUS,
  status: "loading",
  load: async () => {
    try {
      const { user, permissions, flags, experiments } = await api.session();
      set({ user, permissions, flags, experiments, status: "signed-in" });
    } catch {
      set(ANONYMOUS);
    }
  },
  login: async (username, password) => {
    await api.login(username, password);
    await get().load();
  },
  logout: async () => {
    try {
      await api.logout();
    } finally {
      set(ANONYMOUS);
    }
  },
  reset: () => set(ANONYMOUS),
  can: (permission) => get().permissions[permission] !== undefined,
}));
