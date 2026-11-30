import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConversationRecords } from "./ConversationRecords";

const summary = {
  conversation_id: "c1",
  label: "Sam · Texter 3",
  opened_at: "2026-11-20T01:00:00Z",
  closed_at: "2026-11-20T02:00:00Z",
  closed_by: "inactivity",
  message_count: 4,
  responder: "Alex",
  has_report: true,
  has_survey: true,
  debrief_requested: true,
  transcript_available: true,
};
const record = {
  ...summary,
  intake_topics: ["Family"],
  has_used_before: true,
  report: {
    responder: "Alex",
    topics: ["Family"],
    resources: ["988"],
    outcome: null,
    went_well: 4,
    wellbeing: 2,
    debrief_requested: true,
    notes: "Please check in",
    submitted_at: "2026-11-20T02:05:00Z",
  },
  survey: {
    helpfulness: 5,
    feeling: "better",
    use_again: "yes",
    comment: "Thanks!",
    submitted_at: "2026-11-20T02:01:00Z",
  },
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

let fetchMock: ReturnType<typeof vi.fn>;
let queryClient: QueryClient;

function calls(prefix: string) {
  return fetchMock.mock.calls.filter(([url]) => String(url).startsWith(prefix));
}

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  fetchMock = vi.fn(async (path: string) => {
    if (path.startsWith("/api/admin/conversation-records?"))
      return Response.json({
        items: [summary],
        page: 1,
        page_size: 50,
        total: 1,
      });
    if (path === "/api/admin/conversation-records/c1")
      return Response.json(record);
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={queryClient}>
      <ConversationRecords />
    </QueryClientProvider>,
  );
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

describe("ConversationRecords", () => {
  it("lists finished conversations with their form and survey status", async () => {
    expect(await screen.findByText("Sam · Texter 3")).toBeVisible();
    expect(screen.getByText("Inactivity")).toBeVisible();
    expect(screen.getByText("Filed · debrief requested")).toBeVisible();
    expect(calls("/api/admin/conversation-records/")).toHaveLength(0);
  });

  it("filters to debrief requests", async () => {
    const user = userEvent.setup();
    await screen.findByText("Sam · Texter 3");
    await user.click(
      screen.getByRole("checkbox", { name: "Only show debrief requests" }),
    );
    await waitFor(() =>
      expect(
        calls("/api/admin/conversation-records?").map(([url]) => url),
      ).toContain("/api/admin/conversation-records?page=1&debrief=true"),
    );
  });

  it("opens the record, with the transcript, only after confirming", async () => {
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", {
        name: "Open record for Sam · Texter 3",
      }),
    );
    expect(calls("/api/admin/conversation-records/")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Open record" }));

    expect(await screen.findByText("Please check in")).toBeVisible();
    expect(screen.getByText("Thanks!")).toBeVisible();
    expect(screen.getByText("hello")).toBeVisible();
    expect(screen.getByText("988")).toBeVisible();
    expect(screen.getByText("Requested")).toBeVisible();
  });
});
