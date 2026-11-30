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

import type { AdminFitGuideItem } from "./FitGuideManager";

let queryClient: QueryClient;
let fetchMock: ReturnType<typeof vi.fn>;
let items: AdminFitGuideItem[];

function requests(method: string) {
  return fetchMock.mock.calls.filter(
    ([, init]) => (init?.method ?? "GET") === method,
  );
}

function list(name: string) {
  return within(screen.getByRole("region", { name }));
}

async function openFitGuide() {
  await userEvent.click(screen.getByRole("tab", { name: "Fit guide" }));
  await screen.findByRole("heading", { name: "Good fit" });
}

beforeEach(() => {
  items = [
    {
      id: "item-1",
      fit: "good_fit",
      text: "You want to talk something through.",
      resource_id: null,
      display_order: 0,
    },
    {
      id: "item-2",
      fit: "good_fit",
      text: "You want someone to listen.",
      resource_id: null,
      display_order: 1,
    },
    {
      id: "item-3",
      fit: "other_resource",
      text: "You need ongoing therapy.",
      resource_id: "resource-1",
      display_order: 2,
    },
  ];
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (method === "GET") {
      if (path === "/api/admin/faqs") return Response.json([]);
      if (path === "/api/admin/fit-guide") return Response.json(items);
      if (path === "/api/admin/resources") {
        return Response.json([
          { id: "resource-1", name: "Counseling center" },
          { id: "resource-2", name: "Campus health" },
        ]);
      }
    }
    if (method === "POST" && path === "/api/admin/fit-guide") {
      const item = { ...body, id: "item-4" };
      items.push(item);
      return Response.json(item, { status: 201 });
    }
    if (method === "PUT" && path === "/api/admin/fit-guide/reorder") {
      return Response.json([]);
    }
    if (method === "DELETE" && path.startsWith("/api/admin/fit-guide/")) {
      items = items.filter((item) => !path.endsWith(`/${item.id}`));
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

describe("FitGuideManager", () => {
  it("splits items into the two lists by fit", async () => {
    await openFitGuide();
    expect(
      list("Good fit").getByText("You want to talk something through."),
    ).toBeInTheDocument();
    const other = list("Another resource may fit better");
    expect(other.getByText("You need ongoing therapy.")).toBeInTheDocument();
    expect(other.getByText("Links to Counseling center")).toBeInTheDocument();
  });

  it("creates an item with the right body", async () => {
    await openFitGuide();
    await userEvent.click(
      list("Another resource may fit better").getByRole("button", {
        name: "New item",
      }),
    );
    const dialog = within(
      screen.getByRole("dialog", { name: "New fit guide item" }),
    );
    await userEvent.type(dialog.getByLabelText("Text"), " You need a doctor. ");
    await userEvent.selectOptions(
      dialog.getByLabelText("Linked resource (optional)"),
      "Campus health",
    );
    await userEvent.click(dialog.getByRole("button", { name: "Create item" }));

    await waitFor(() => expect(requests("POST")).toHaveLength(1));
    const [path, init] = requests("POST")[0];
    expect(path).toBe("/api/admin/fit-guide");
    expect(JSON.parse(String(init.body))).toEqual({
      fit: "other_resource",
      text: "You need a doctor.",
      resource_id: "resource-2",
      display_order: 3,
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("shows a 422 in the dialog", async () => {
    await openFitGuide();
    fetchMock.mockImplementationOnce(async () =>
      Response.json(
        { detail: "resource_id: Resource not found" },
        { status: 422 },
      ),
    );
    await userEvent.click(
      list("Good fit").getByRole("button", { name: "New item" }),
    );
    const dialog = within(
      screen.getByRole("dialog", { name: "New fit guide item" }),
    );
    await userEvent.type(dialog.getByLabelText("Text"), "You feel stuck.");
    await userEvent.click(dialog.getByRole("button", { name: "Create item" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "resource_id: Resource not found",
    );
  });

  it("sends the ids in the new order when reordering", async () => {
    await openFitGuide();
    await userEvent.click(
      list("Good fit").getByRole("button", {
        name: "Move 'You want to talk something through.' down",
      }),
    );

    await waitFor(() => expect(requests("PUT")).toHaveLength(1));
    const [path, init] = requests("PUT")[0];
    expect(path).toBe("/api/admin/fit-guide/reorder");
    expect(JSON.parse(String(init.body))).toEqual({
      ids: ["item-2", "item-1"],
    });
  });

  it("asks before deleting", async () => {
    await openFitGuide();
    await userEvent.click(
      screen.getByRole("button", { name: "Delete You need ongoing therapy." }),
    );
    const dialog = within(screen.getByRole("alertdialog"));
    expect(
      dialog.getByText("Delete “You need ongoing therapy.”?"),
    ).toBeInTheDocument();
    expect(requests("DELETE")).toHaveLength(0);

    await userEvent.click(dialog.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(requests("DELETE")).toHaveLength(1));
    expect(requests("DELETE")[0][0]).toBe("/api/admin/fit-guide/item-3");
  });
});
