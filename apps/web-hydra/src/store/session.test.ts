import { describe, expect, it } from "vitest";
import { coordinator, finance, mockFetch, sessionView } from "../test-utils";
import { useSession } from "./session";

describe("session store", () => {
  it("starts loading, then signs in from GET /bff/session", async () => {
    mockFetch({ "GET /bff/session": { body: sessionView(coordinator, { experiments: { "timeline-layout": "compact" } }) } });
    expect(useSession.getState().status).toBe("loading");
    await useSession.getState().load();
    const state = useSession.getState();
    expect(state.status).toBe("signed-in");
    expect(state.user?.name).toBe("Casey Coordinator");
    expect(state.experiments).toEqual({ "timeline-layout": "compact" });
  });

  it("is anonymous when there is no session", async () => {
    mockFetch({ "GET /bff/session": { status: 401, body: { error: { code: "unauthorized", message: "Please sign in" } } } });
    await useSession.getState().load();
    expect(useSession.getState()).toMatchObject({ status: "anonymous", user: null, permissions: {} });
  });

  it("can() follows the permissions", async () => {
    mockFetch({ "GET /bff/session": { body: sessionView(finance) } });
    await useSession.getState().load();
    const { can } = useSession.getState();
    expect(can("transaction:read")).toBe(true);
    expect(can("transaction:create")).toBe(false);
    expect(can("system:health")).toBe(false);
  });

  it("logs in, then loads the session", async () => {
    const fetch = mockFetch({
      "POST /bff/login": { body: { user: coordinator, permissions: sessionView(coordinator).permissions } },
      "GET /bff/session": { body: sessionView(coordinator) },
    });
    await useSession.getState().login("coordinator", "secret");
    expect(useSession.getState().can("milestone:complete")).toBe(true);
    expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body))).toEqual({ username: "coordinator", password: "secret" });
  });

  it("logout clears the user and permissions, even if the call fails", async () => {
    mockFetch({ "GET /bff/session": { body: sessionView(coordinator) }, "POST /bff/logout": { status: 502, body: {} } });
    await useSession.getState().load();
    await expect(useSession.getState().logout()).rejects.toThrow();
    expect(useSession.getState()).toMatchObject({ status: "anonymous", user: null, permissions: {}, flags: {} });
    expect(useSession.getState().can("transaction:read")).toBe(false);
  });
});
