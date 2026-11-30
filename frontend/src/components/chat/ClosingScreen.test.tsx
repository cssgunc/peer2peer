import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";

import type { ClosedBy } from "./chatReducer";
import ClosingScreen from "./ClosingScreen";
import type { SurveyAnswers } from "./useChat";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderScreen({
  closedBy = "responder",
  surveyDone = false,
  onSurvey = vi.fn(async () => true),
  onStartOver = vi.fn(),
}: {
  closedBy?: ClosedBy;
  surveyDone?: boolean;
  onSurvey?: Mock<(answers: SurveyAnswers | null) => Promise<boolean>>;
  onStartOver?: Mock<() => void>;
} = {}) {
  const view = render(
    <ClosingScreen
      closedBy={closedBy}
      surveyDone={surveyDone}
      closingMessage="Thanks for **reaching out**."
      resources={[]}
      onSurvey={onSurvey}
      onStartOver={onStartOver}
    />,
  );
  return { ...view, onSurvey, onStartOver };
}

describe("ClosingScreen", () => {
  it.each([
    ["inactivity", "closed after a while without a reply"],
    ["closing_time", "The line has closed for the night"],
    ["texter", "You ended the conversation."],
  ] as const)("explains a %s close", (closedBy, text) => {
    renderScreen({ closedBy });
    expect(screen.getByText(new RegExp(text))).toBeVisible();
  });

  it("submits the four answers, trimming the comment", async () => {
    const user = userEvent.setup();
    const { onSurvey } = renderScreen();
    await user.click(screen.getByRole("radio", { name: "5 — Very helpful" }));
    await user.click(screen.getByRole("radio", { name: "Better" }));
    await user.click(screen.getByRole("radio", { name: "Not sure" }));
    await user.type(
      screen.getByRole("textbox", { name: /Anything you'd like us to know/ }),
      "  Thank you ",
    );
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(onSurvey).toHaveBeenCalledWith({
      helpfulness: 5,
      feeling: "better",
      use_again: "not_sure",
      comment: "Thank you",
    });
  });

  it("can be skipped", async () => {
    const user = userEvent.setup();
    const { onSurvey } = renderScreen();
    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(onSurvey).toHaveBeenCalledWith(null);
  });

  it("keeps the answers and offers a retry when sending fails", async () => {
    const user = userEvent.setup();
    renderScreen({ onSurvey: vi.fn(async () => false) });
    await user.click(screen.getByRole("radio", { name: "Better" }));
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "couldn't send your answers",
    );
    expect(screen.getByRole("radio", { name: "Better" })).toBeChecked();
  });

  it("limits the comment to 300 characters", () => {
    renderScreen();
    expect(
      screen.getByRole("textbox", { name: /Anything you'd like us to know/ }),
    ).toHaveAttribute("maxLength", "300");
  });

  it("shows the closing message, resources, and a new-chat button after the survey", async () => {
    const user = userEvent.setup();
    const { onStartOver } = renderScreen({ surveyDone: true });
    expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
    expect(
      screen.getByText("reaching out", { selector: "strong" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Connect to 988" })).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Start a new conversation" }),
    );
    expect(onStartOver).toHaveBeenCalled();
  });

  it("passes axe", async () => {
    const { container } = renderScreen();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const options = { rules: { "color-contrast": { enabled: false } } };
    expect((await axe.run(container, options)).violations).toEqual([]);
  });
});
