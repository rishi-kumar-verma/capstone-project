import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, setUnauthorizedHandler, type Flags, type User } from "./api";

export interface SessionValue {
  user: User | null;
  flags: Flags;
  loading: boolean;
  login(username: string, password: string): Promise<void>;
  logout(): Promise<void>;
}

export const SessionContext = createContext<SessionValue | null>(null);

interface State {
  user: User | null;
  flags: Flags;
  loading: boolean;
}

const SIGNED_OUT: State = { user: null, flags: {}, loading: false };

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ ...SIGNED_OUT, loading: true });

  const refresh = useCallback(async () => {
    try {
      const { user, flags } = await api.session();
      setState({ user, flags, loading: false });
    } catch {
      setState(SIGNED_OUT);
    }
  }, []);

  useEffect(() => {
    void refresh();
    setUnauthorizedHandler(() => setState(SIGNED_OUT));
    return () => setUnauthorizedHandler(undefined);
  }, [refresh]);

  const value = useMemo<SessionValue>(
    () => ({
      ...state,
      login: async (username, password) => {
        await api.login(username, password);
        await refresh();
      },
      logout: async () => {
        try {
          await api.logout();
        } finally {
          setState(SIGNED_OUT);
        }
      },
    }),
    [state, refresh],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside <SessionProvider>");
  return value;
}
