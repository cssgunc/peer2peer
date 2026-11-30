import { cleanup, render, screen, within } from "@testing-library/react";
import { createContext, useContext } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PublicLayout from "./layout";
import Home from "./page";

const PathnameContext = createContext("/");

vi.mock("next/navigation", () => ({
  usePathname: () => useContext(PathnameContext),
}));
vi.mock("@/components/content/ContactDetails", () => ({
  default: () => <p>Contact details from settings</p>,
}));
vi.mock("@/components/layout/CrisisResources", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/components/layout/CrisisResources")
    >();
  return { ...actual, default: actual.CrisisResourcesFallback };
});

beforeEach(() => {
  vi.stubEnv("WEBSITE_ANALYTICS_ENABLED", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Public layout", () => {
  it("puts the skip link first and points it at the single main landmark", () => {
    const { container } = render(
      <PublicLayout>
        <Home />
      </PublicLayout>,
    );

    const skip = screen.getByRole("link", { name: "Skip to content" });
    expect(container.querySelector("a, button, input, select, textarea")).toBe(
      skip,
    );
    const main = screen.getByRole("main");
    expect(skip).toHaveAttribute("href", `#${main.id}`);
    expect(main).toHaveAttribute("tabindex", "-1");
    expect(within(main).getByRole("heading", { level: 1 })).toHaveTextContent(
      "Peer2Peer",
    );
    const header = screen.getByRole("banner");
    const status = screen.getByRole("status");
    expect(
      status.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(status).toHaveTextContent("988");
  });

  it("includes shared contact details in the footer", () => {
    render(
      <PublicLayout>
        <h1>FAQ</h1>
      </PublicLayout>,
    );
    const footer = within(screen.getByRole("contentinfo"));

    expect(
      footer.getByText("Contact details from settings"),
    ).toBeInTheDocument();
  });
});

describe("Website analytics", () => {
  const layout = (
    <PublicLayout>
      <h1>Public page</h1>
    </PublicLayout>
  );

  function renderAt(path: string) {
    return render(
      <PathnameContext.Provider value={path}>
        {layout}
      </PathnameContext.Provider>,
    );
  }

  // Only the page view beacon posts here; other fetches (status, settings) never resolve.
  const pageViews = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => url === "/api/pageviews")
      .map(([, init]) => JSON.parse(String(init?.body)));

  beforeEach(() => {
    vi.stubEnv("WEBSITE_ANALYTICS_ENABLED", "true");
  });

  it("reports the path and only the external referrer's host, on landing only", () => {
    vi.spyOn(document, "referrer", "get").mockReturnValue(
      "https://search.example.com/private/path?token=secret#fragment",
    );

    const { rerender } = renderAt("/");
    expect(pageViews()).toEqual([
      { path: "/", referrer_host: "search.example.com" },
    ]);

    const at = (path: string) => (
      <PathnameContext.Provider value={path}>{layout}</PathnameContext.Provider>
    );
    rerender(at("/text-us"));
    rerender(at("/faq"));
    rerender(at("/faq"));
    expect(pageViews()).toEqual([
      { path: "/", referrer_host: "search.example.com" },
      { path: "/faq", referrer_host: null },
    ]);
  });

  it("ignores a referrer from our own site", () => {
    vi.spyOn(document, "referrer", "get").mockReturnValue(
      `${window.location.origin}/about`,
    );
    renderAt("/faq");
    expect(pageViews()).toEqual([{ path: "/faq", referrer_host: null }]);
  });

  it.each([
    "/text-us",
    "/portal",
    "/portal/admin/analytics",
    "/dev/chat",
    "/private-token",
  ])("sends nothing on %s", (path) => {
    renderAt(path);
    expect(pageViews()).toEqual([]);
  });

  it("sends nothing when Global Privacy Control is on", () => {
    vi.stubGlobal("navigator", { ...navigator, globalPrivacyControl: true });
    renderAt("/");
    expect(pageViews()).toEqual([]);
  });

  it.each(["", "false", "1"])(
    "sends nothing when WEBSITE_ANALYTICS_ENABLED is %j",
    (value) => {
      vi.stubEnv("WEBSITE_ANALYTICS_ENABLED", value);
      renderAt("/");
      expect(pageViews()).toEqual([]);
    },
  );
});
