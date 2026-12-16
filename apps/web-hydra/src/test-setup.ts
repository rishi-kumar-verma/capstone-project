import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { useSession } from "./store/session";

// findBy* waits up to 1 s by default. Under a full turbo run (every package testing at once), or on the
// first, uncached load of a lazy page, rendering can take longer than that.
configure({ asyncUtilTimeout: 5000 });

// jsdom has no layout; Recharts' responsive charts only need the observer to exist.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

Element.prototype.scrollIntoView ??= () => undefined;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.setState(useSession.getInitialState(), true);
  localStorage.clear();
});
