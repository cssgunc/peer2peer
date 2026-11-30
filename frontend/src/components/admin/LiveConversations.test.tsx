import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LiveConversations } from "./LiveConversations";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const conversation = {
  conversation_id: "c1",
  label: "Sam · Texter 3",
  status: "active",
  assigned_to: "Alex",
  assigned_to_me: false,
  opened_at: "2026-11-20T01:00:00Z",
  last_message_at: null,
};
const detail = {
  conversation_id: "c1",
  label: "Sam · Texter 3",
  nickname: "Sam",
  intake_topics: ["Family"],
  has_used_before: null,
  channel: "web",
  status: "active",
  opened_at: "2026-11-20T01:00:00Z",
  closed_at: null,
  messages: [
    {
      id: "m1",
      sender: "texter",
      body: "hello",
      created_at: "2026-11-20T01:01:00Z",
      delivery_status: null,
    },
  ],
};

let onShift = true;
let fetchMock: ReturnType<typeof vi.fn>;
let queryClient: QueryClient;

function calls(path: string) {
  return fetchMock.mock.calls.filter(([url]) => url === path);
}

beforeEach(() => {
  onShift = true;
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  fetchMock = vi.fn(async (path: string) => {
    if (path === "/api/auth/me")
      return Response.json({
        id: "me",
        email: "lead@unc.edu",
        display_name: "Lead",
        role: "coordinator",
        must_change_password: false,
        shift: onShift
          ? { id: "s1", started_at: "2026-11-20T00:00:00Z" }
          : null,
      });
    if (path === "/api/admin/live-conversations")
      return Response.json([conversation]);
    if (path === "/api/admin/live-conversations/c1")
      return Response.json(detail);
    if (path === "/api/portal/conversations/c1/take-over")
      return new Response(null, { status: 204 });
    if (path === "/api/portal/inbox") return Response.json([]);
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderList() {
  render(
    <QueryClientProvider client={queryClient}>
      <LiveConversations />
    </QueryClientProvider>,
  );
}

describe("LiveConversations", () => {
  it("lists open conversations without reading any of them", async () => {
    renderList();
    expect(await screen.findByText("Sam · Texter 3")).toBeVisible();
    expect(screen.getByText("Alex")).toBeVisible();
    expect(calls("/api/admin/live-conversations/c1")).toHaveLength(0);
  });

  it("reads a conversation only after confirming", async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(
      await screen.findByRole("button", { name: "Read Sam · Texter 3" }),
    );
    expect(screen.getByText("Reading a conversation is logged.")).toBeVisible();
    expect(calls("/api/admin/live-conversations/c1")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Read conversation" }));
    expect(await screen.findByText("hello")).toBeVisible();
    expect(screen.getByText("Hopes to talk about: Family")).toBeVisible();
    expect(calls("/api/admin/live-conversations/c1")).toHaveLength(1);
  });

  it("takes over and opens the conversation in the inbox", async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText("Sam · Texter 3");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Take over Sam · Texter 3" }),
      ).toBeEnabled(),
    );
    await user.click(
      screen.getByRole("button", { name: "Take over Sam · Texter 3" }),
    );

    await waitFor(() => expect(push).toHaveBeenCalledWith("/portal?c=c1"));
    const [, init] = calls("/api/portal/conversations/c1/take-over")[0];
    expect(init?.method).toBe("POST");
  });

  it("needs a shift to take over", async () => {
    onShift = false;
    renderList();
    expect(
      await screen.findByText("Start a shift to take over a conversation."),
    ).toBeVisible();
    expect(
      await screen.findByRole("button", { name: "Take over Sam · Texter 3" }),
    ).toBeDisabled();
  });
});
