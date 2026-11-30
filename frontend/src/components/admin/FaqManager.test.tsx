import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Page from "@/app/portal/admin/faqs/page";

import type { AdminFaq } from "./FaqManager";

let queryClient: QueryClient;
let fetchMock: ReturnType<typeof vi.fn>;
let faqs: AdminFaq[];

function requests(method: string) {
  return fetchMock.mock.calls.filter(
    ([, init]) => (init?.method ?? "GET") === method,
  );
}

function category(name: string) {
  return within(screen.getByRole("region", { name }));
}

beforeEach(() => {
  faqs = [
    {
      id: "faq-1",
      category: "About",
      question: "Who are the responders?",
      answer_md: "Trained UNC students.",
      display_order: 0,
      is_published: true,
    },
    {
      id: "faq-2",
      category: "About",
      question: "When are you open?",
      answer_md: "See the hours page.",
      display_order: 1,
      is_published: false,
    },
    {
      id: "faq-3",
      category: "Getting started",
      question: "How do I start?",
      answer_md: "Open Text Us.",
      display_order: 2,
      is_published: true,
    },
  ];
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (method === "GET" && path === "/api/admin/faqs") {
      return Response.json(faqs);
    }
    if (method === "POST" && path === "/api/admin/faqs") {
      const faq = { ...body, id: "faq-4", display_order: 3 };
      faqs.push(faq);
      return Response.json(faq, { status: 201 });
    }
    if (method === "PATCH" && path.startsWith("/api/admin/faqs/")) {
      const faq = faqs.find((faq) => path.endsWith(`/${faq.id}`))!;
      Object.assign(faq, body);
      return Response.json(faq);
    }
    if (method === "PUT" && path === "/api/admin/faqs/reorder") {
      return Response.json([]);
    }
    if (method === "DELETE" && path.startsWith("/api/admin/faqs/")) {
      faqs = faqs.filter((faq) => !path.endsWith(`/${faq.id}`));
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>,
  );
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

describe("FaqManager", () => {
  it("groups FAQs by category and badges drafts", async () => {
    await screen.findByRole("heading", { name: "About" });
    expect(
      screen.getByRole("heading", { name: "Getting started" }),
    ).toBeInTheDocument();
    const draft = category("About")
      .getByText("When are you open?")
      .closest("li")!;
    expect(within(draft).getByText("Draft")).toBeInTheDocument();
    const published = category("About")
      .getByText("Who are the responders?")
      .closest("li")!;
    expect(within(published).getByText("Published")).toBeInTheDocument();
  });

  it("creates an FAQ with the right body and previews the answer", async () => {
    await userEvent.click(
      await screen.findByRole("button", { name: "New FAQ" }),
    );
    const dialog = within(screen.getByRole("dialog", { name: "New FAQ" }));
    await userEvent.type(dialog.getByLabelText("Category"), "  Privacy ");
    await userEvent.type(dialog.getByLabelText("Question"), "Is it private?");
    await userEvent.type(
      dialog.getByLabelText("Answer (Markdown)"),
      "**Yes**, it is.",
    );
    const preview = within(
      dialog.getByRole("region", { name: "Answer preview" }),
    );
    expect(preview.getByText("Yes").tagName).toBe("STRONG");
    await userEvent.click(dialog.getByLabelText("Published"));
    await userEvent.click(dialog.getByRole("button", { name: "Create FAQ" }));

    await waitFor(() => expect(requests("POST")).toHaveLength(1));
    const [path, init] = requests("POST")[0];
    expect(path).toBe("/api/admin/faqs");
    expect(JSON.parse(String(init.body))).toEqual({
      category: "Privacy",
      question: "Is it private?",
      answer_md: "**Yes**, it is.",
      is_published: true,
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      await screen.findByRole("heading", { name: "Privacy" }),
    ).toBeInTheDocument();
  });

  it("shows a 422 in the dialog", async () => {
    const edit = await screen.findByRole("button", {
      name: "Edit Who are the responders?",
    });
    fetchMock.mockImplementationOnce(async () =>
      Response.json(
        { detail: "question: String should have at most 300 characters" },
        { status: 422 },
      ),
    );
    await userEvent.click(edit);
    const dialog = within(screen.getByRole("dialog", { name: "Edit FAQ" }));
    await userEvent.click(dialog.getByRole("button", { name: "Save changes" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "question: String should have at most 300 characters",
    );
    expect(
      screen.getByRole("dialog", { name: "Edit FAQ" }),
    ).toBeInTheDocument();
  });

  it("sends the ids in the new order when reordering", async () => {
    await screen.findByRole("heading", { name: "About" });
    await userEvent.click(
      category("About").getByRole("button", {
        name: "Move 'When are you open?' up",
      }),
    );

    await waitFor(() => expect(requests("PUT")).toHaveLength(1));
    const [path, init] = requests("PUT")[0];
    expect(path).toBe("/api/admin/faqs/reorder");
    expect(JSON.parse(String(init.body))).toEqual({
      ids: ["faq-2", "faq-1"],
    });
  });

  it("asks before deleting", async () => {
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete How do I start?" }),
    );
    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByText("Delete “How do I start?”?")).toBeInTheDocument();
    expect(requests("DELETE")).toHaveLength(0);

    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(requests("DELETE")).toHaveLength(0);

    await userEvent.click(
      screen.getByRole("button", { name: "Delete How do I start?" }),
    );
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() => expect(requests("DELETE")).toHaveLength(1));
    expect(requests("DELETE")[0][0]).toBe("/api/admin/faqs/faq-3");
    await waitFor(() =>
      expect(screen.queryByText("How do I start?")).not.toBeInTheDocument(),
    );
  });
});
