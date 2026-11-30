import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";

import PreChatForm from "./PreChatForm";
import type { Intake } from "./useChat";

const topics = [
  { id: "t1", label: "Academics" },
  { id: "t2", label: "Stress or anxiety" },
];

let onStart: Mock<(intake: Intake) => Promise<boolean>>;

beforeEach(() => {
  onStart = vi.fn(async () => true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (path === "/api/chat/topics") return Response.json(topics);
      throw new Error(`Unexpected request: ${path}`);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderForm() {
  return render(
    <PreChatForm
      notice="**About** the line"
      resources={[]}
      onStart={onStart}
    />,
  );
}

describe("PreChatForm", () => {
  it("shows the notice and emergency resources with a one-tap 988 link", () => {
    renderForm();
    expect(screen.getByText("About", { selector: "strong" })).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Connect to 988" }),
    ).toHaveAttribute("href", "sms:988");
    expect(
      screen.getByRole("link", { name: "Call 919-966-3658" }),
    ).toHaveAttribute("href", "tel:919-966-3658".replace(/-/g, ""));
    expect(screen.getByRole("link", { name: "Text 741741" })).toHaveAttribute(
      "href",
      "sms:741741",
    );
    expect(screen.getByRole("link", { name: "Call 911" })).toBeVisible();
  });

  it("needs a yes to the student question before starting", async () => {
    const user = userEvent.setup();
    renderForm();
    const start = screen.getByRole("button", { name: "Start a conversation" });
    expect(start).toBeDisabled();

    await user.click(screen.getAllByRole("radio", { name: "No" })[0]);
    expect(start).toBeDisabled();
    expect(screen.getByText(/only for UNC-Chapel Hill students/)).toBeVisible();
    expect(onStart).not.toHaveBeenCalled();
  });

  it("sends the optional answers", async () => {
    const user = userEvent.setup();
    renderForm();
    const [studentYes] = screen.getAllByRole("radio", { name: "Yes" });
    await user.click(studentYes);
    await user.click(
      await screen.findByRole("checkbox", { name: "Stress or anxiety" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: /What should we call you/ }),
      "  Sam ",
    );
    await user.click(screen.getAllByRole("radio", { name: "No" })[1]);
    await user.click(
      screen.getByRole("button", { name: "Start a conversation" }),
    );

    expect(onStart).toHaveBeenCalledWith({
      topic_ids: ["t2"],
      nickname: "Sam",
      has_used_before: false,
    });
  });

  it("sends nulls when the optional questions are skipped", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getAllByRole("radio", { name: "Yes" })[0]);
    await user.click(
      screen.getByRole("button", { name: "Start a conversation" }),
    );

    expect(onStart).toHaveBeenCalledWith({
      topic_ids: [],
      nickname: null,
      has_used_before: null,
    });
  });

  it("works without the topic question when topics can't load", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(null, { status: 500 })),
    );
    renderForm();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByText(/What would you like to talk about/)).toBeNull();
  });

  it("says so when the chat can't start", async () => {
    onStart = vi.fn(async () => false);
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getAllByRole("radio", { name: "Yes" })[0]);
    await user.click(
      screen.getByRole("button", { name: "Start a conversation" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "couldn't start the chat",
    );
  });

  it("passes axe", async () => {
    const { container } = renderForm();
    await screen.findByRole("checkbox", { name: "Academics" });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const options = { rules: { "color-contrast": { enabled: false } } };
    expect((await axe.run(container, options)).violations).toEqual([]);
  });
});
