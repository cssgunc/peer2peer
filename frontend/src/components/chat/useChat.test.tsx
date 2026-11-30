import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeWebSocket } from "@/lib/fake-websocket";

import type { ChatMessageDTO } from "./chatReducer";
import { TOKEN_KEY, useChat } from "./useChat";

const TOKEN = "secret-token";
const at = "2026-11-17T16:00:00Z";

const fetchMock = vi.fn<typeof fetch>();
const latest = () => FakeWebSocket.instances.at(-1)!;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function message(
  id: string,
  body: string,
  sender: ChatMessageDTO["sender"] = "texter",
): ChatMessageDTO {
  return { id, sender, body, created_at: at };
}

function created(m: ChatMessageDTO) {
  return JSON.stringify({
    type: "message.created",
    data: { conversation_id: "c1", message: m },
  });
}

function calls(path: string) {
  return fetchMock.mock.calls.filter(([url]) => String(url).startsWith(path));
}

/** Renders the hook and waits for the stored-token check to finish. */
async function setup() {
  const view = renderHook(() => useChat());
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  return view;
}

const INTAKE = { topic_ids: ["t1"], nickname: "Sam", has_used_before: false };

/** Starts a fresh chat through the pre-chat form and opens its socket. */
async function started(status: "active" | "queued" = "active") {
  fetchMock.mockResolvedValueOnce(json({ token: TOKEN }, 201));
  fetchMock.mockResolvedValueOnce(
    json({ id: "c1", status, messages: [] }, 201),
  );
  const view = await setup();
  await act(() => view.result.current.start(INTAKE));
  act(() => latest().open());
  return view;
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  vi.stubGlobal("fetch", fetchMock);
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useChat", () => {
  it("shows the notice when there is no stored token", async () => {
    const { result } = await setup();
    expect(result.current.state.phase).toBe("notice");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("start stores the token in sessionStorage and sends the auth frame", async () => {
    const { result } = await started();

    const [url, init] = calls("/api/chat/sessions")[0];
    expect(url).toBe("/api/chat/sessions");
    expect(init?.method).toBe("POST");
    const [, openInit] = calls("/api/chat/conversation")[0];
    expect(openInit?.method).toBe("POST");
    expect(JSON.parse(String(openInit?.body))).toEqual({
      is_unc_student: true,
      ...INTAKE,
    });
    expect(new Headers(openInit?.headers).get("Authorization")).toBe(
      `Bearer ${TOKEN}`,
    );
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBe(TOKEN);
    expect(window.localStorage.length).toBe(0);

    expect(latest().url).toBe(`ws://${window.location.host}/ws/chat`);
    expect(latest().url).not.toContain(TOKEN);
    expect(latest().sent).toEqual([{ type: "auth", token: TOKEN }]);
    expect(result.current.state.phase).toBe("active");
    expect(result.current.state.assigned).toBe(true);
  });

  it("waits until a responder joins", async () => {
    const { result } = await started("queued");
    expect(result.current.state.assigned).toBe(false);

    act(() =>
      latest().emit(
        JSON.stringify({
          type: "status.changed",
          data: { conversation_id: "c1", status: "active" },
        }),
      ),
    );
    expect(result.current.state.assigned).toBe(true);
  });

  it("shows the after-hours reply and skips the survey when the line is closed", async () => {
    fetchMock.mockResolvedValueOnce(json({ token: TOKEN }, 201));
    fetchMock.mockResolvedValueOnce(
      json(
        {
          id: "c1",
          status: "closed",
          closed_by: "system",
          messages: [message("m1", "We're closed right now.", "system")],
        },
        201,
      ),
    );
    const { result } = await setup();
    await act(() => result.current.start(INTAKE));

    expect(result.current.state.phase).toBe("ended");
    expect(result.current.state.closedBy).toBe("system");
    expect(result.current.state.surveyDone).toBe(true);
    expect(result.current.state.messages).toHaveLength(1);
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("returns to the form and forgets the token when opening fails", async () => {
    fetchMock.mockResolvedValueOnce(json({ token: TOKEN }, 201));
    fetchMock.mockResolvedValueOnce(json({ code: "server_error" }, 500));
    const { result } = await setup();

    let started = true;
    await act(async () => {
      started = await result.current.start(INTAKE);
    });

    expect(started).toBe(false);
    expect(result.current.state.phase).toBe("notice");
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("sends a message as pending and confirms it with the server's echo", async () => {
    const { result } = await started();
    act(() => result.current.send("hello"));

    expect(latest().sent.at(-1)).toEqual({ type: "message", body: "hello" });
    expect(result.current.state.messages).toEqual([
      expect.objectContaining({ body: "hello", status: "pending" }),
    ]);

    const real = message("m1", "hello");
    act(() => latest().emit(created(real)));
    expect(result.current.state.messages).toEqual([real]);
  });

  it("matches an echo to the oldest pending message with the same body", async () => {
    const { result } = await started();
    act(() => {
      result.current.send("same");
      result.current.send("other");
      result.current.send("same");
    });
    const [first, , third] = result.current.state.messages;

    act(() => latest().emit(created(message("m1", "same"))));
    const ids = result.current.state.messages.map((m) => m.id);
    expect(ids).toEqual(["m1", expect.any(String), third.id]);
    expect(ids).not.toContain(first.id);
    expect(result.current.state.messages[2].status).toBe("pending");
  });

  it("adds a texter message from another tab without touching pending ones", async () => {
    const { result } = await started();
    act(() => result.current.send("mine"));
    act(() => latest().emit(created(message("m9", "from another tab"))));

    expect(result.current.state.messages.map((m) => m.body)).toEqual([
      "mine",
      "from another tab",
    ]);
    expect(result.current.state.messages[0].status).toBe("pending");
  });

  it("marks the pending message failed on an error frame, and retries it", async () => {
    const { result } = await started();
    act(() => result.current.send("hello"));
    act(() =>
      latest().emit(
        JSON.stringify({
          type: "error",
          code: "rate_limited",
          detail: "Slow down.",
        }),
      ),
    );

    const tempId = result.current.state.messages[0].id;
    expect(result.current.state.messages[0].status).toBe("failed");
    expect(result.current.state.error).toBe("A message didn't send.");

    act(() => result.current.retry(tempId));
    expect(result.current.state.messages[0].status).toBe("pending");
    expect(latest().sent.at(-1)).toEqual({ type: "message", body: "hello" });
  });

  it("marks a message failed when the socket is down", async () => {
    const { result } = await started();
    act(() => latest().serverClose(1006));
    act(() => result.current.send("hello"));

    expect(result.current.state.messages[0].status).toBe("failed");
  });

  it("fetches with after=<last id> on reconnect and adds what was missed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const { result } = await started();
    act(() => latest().emit(created(message("m1", "Hi there", "responder"))));

    act(() => latest().serverClose(1006));
    fetchMock.mockResolvedValueOnce(
      json({
        id: "c1",
        status: "active",
        messages: [message("m2", "You still there?", "responder")],
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    act(() => latest().open());

    await waitFor(() =>
      expect(result.current.state.messages.map((m) => m.id)).toEqual([
        "m1",
        "m2",
      ]),
    );
    // The first call opened the conversation; the catch-up comes after it.
    const [url, init] = calls("/api/chat/conversation?")[0];
    expect(url).toBe("/api/chat/conversation?after=m1");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      `Bearer ${TOKEN}`,
    );
    expect(latest().sent[0]).toEqual({ type: "auth", token: TOKEN });
  });

  it("ends the chat on conversation.closed and keeps the token for the survey", async () => {
    const { result } = await started();
    act(() => latest().emit(created(message("m1", "Take care", "responder"))));
    act(() =>
      latest().emit(
        JSON.stringify({
          type: "conversation.closed",
          data: { conversation_id: "c1", closed_by: "responder" },
        }),
      ),
    );

    expect(result.current.state.phase).toBe("ended");
    expect(result.current.state.closedBy).toBe("responder");
    expect(result.current.state.surveyDone).toBe(false);
    // A responder close keeps the transcript until the student starts over.
    expect(result.current.state.messages).toHaveLength(1);
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBe(TOKEN);
    expect(latest().readyState).toBe(FakeWebSocket.CLOSED);

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const answers = {
      helpfulness: 4,
      feeling: "better" as const,
      use_again: null,
      comment: "Thanks",
    };
    await act(() => result.current.finishSurvey(answers));

    const [url, init] = calls("/api/chat/survey")[0];
    expect(url).toBe("/api/chat/survey");
    expect(JSON.parse(String(init?.body))).toEqual(answers);
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      `Bearer ${TOKEN}`,
    );
    expect(result.current.state.surveyDone).toBe(true);
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("keeps the survey open when submitting fails", async () => {
    const { result } = await started();
    act(() =>
      latest().emit(
        JSON.stringify({
          type: "conversation.closed",
          data: { conversation_id: "c1", closed_by: "inactivity" },
        }),
      ),
    );
    fetchMock.mockResolvedValueOnce(json({ code: "server_error" }, 500));

    let done = true;
    await act(async () => {
      done = await result.current.finishSurvey({
        helpfulness: 3,
        feeling: null,
        use_again: null,
        comment: null,
      });
    });

    expect(done).toBe(false);
    expect(result.current.state.surveyDone).toBe(false);
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBe(TOKEN);
  });

  it("ends the chat and clears the token on a 4401 close", async () => {
    const { result } = await started();
    act(() => latest().serverClose(4401));

    expect(result.current.state.phase).toBe("ended");
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("ends the conversation over REST, then clears the token and transcript", async () => {
    const { result } = await started();
    act(() => latest().emit(created(message("m1", "Hi", "responder"))));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await act(() => result.current.end());

    const [url, init] = calls("/api/chat/conversation/end")[0];
    expect(url).toBe("/api/chat/conversation/end");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      `Bearer ${TOKEN}`,
    );
    expect(result.current.state).toEqual({
      phase: "ended",
      messages: [],
      error: null,
      assigned: true,
      closedBy: "texter",
      surveyDone: false,
    });

    // Skipping the survey sends nothing and forgets the token.
    await act(() => result.current.finishSurvey(null));
    expect(calls("/api/chat/survey")).toHaveLength(0);
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();

    act(() => result.current.startOver());
    expect(result.current.state.phase).toBe("notice");
  });

  it("resumes the conversation on a refresh with a stored token", async () => {
    window.sessionStorage.setItem(TOKEN_KEY, TOKEN);
    const history = [
      message("m1", "hello"),
      message("m2", "Hi, I'm here", "responder"),
    ];
    fetchMock.mockResolvedValueOnce(
      json({ id: "c1", status: "active", messages: history }),
    );

    const { result } = await setup();

    const [url, init] = calls("/api/chat/conversation")[0];
    expect(url).toBe("/api/chat/conversation");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      `Bearer ${TOKEN}`,
    );
    expect(result.current.state).toEqual({
      phase: "active",
      messages: history,
      error: null,
      assigned: true,
      closedBy: null,
      surveyDone: false,
    });
    expect(calls("/api/chat/sessions")).toHaveLength(0);

    act(() => latest().open());
    expect(latest().sent).toEqual([{ type: "auth", token: TOKEN }]);
  });

  it("starts fresh when the pre-chat form never finished", async () => {
    window.sessionStorage.setItem(TOKEN_KEY, TOKEN);
    fetchMock.mockResolvedValueOnce(
      json({ code: "no_conversation", detail: "No conversation yet." }, 404),
    );

    const { result } = await setup();
    expect(result.current.state.phase).toBe("notice");
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("drops a stored token the server no longer accepts", async () => {
    window.sessionStorage.setItem(TOKEN_KEY, TOKEN);
    fetchMock.mockResolvedValueOnce(
      json({ code: "invalid_token", detail: "Invalid chat token." }, 401),
    );

    const { result } = await setup();
    expect(result.current.state.phase).toBe("notice");
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("shows the closing screen and survey when the student comes back", async () => {
    window.sessionStorage.setItem(TOKEN_KEY, TOKEN);
    fetchMock.mockResolvedValueOnce(
      json({
        id: "c1",
        status: "closed",
        closed_by: "inactivity",
        survey_submitted: false,
        messages: [message("m1", "Take care", "responder")],
      }),
    );

    const { result } = await setup();
    expect(result.current.state.phase).toBe("ended");
    expect(result.current.state.closedBy).toBe("inactivity");
    expect(result.current.state.surveyDone).toBe(false);
    expect(result.current.state.messages).toHaveLength(1);
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBe(TOKEN);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("skips the survey on return when it was already filed", async () => {
    window.sessionStorage.setItem(TOKEN_KEY, TOKEN);
    fetchMock.mockResolvedValueOnce(
      json({
        id: "c1",
        status: "closed",
        closed_by: "responder",
        survey_submitted: true,
        messages: [],
      }),
    );

    const { result } = await setup();
    expect(result.current.state.surveyDone).toBe(true);
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("never logs message bodies or the token", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map(
      (level) => vi.spyOn(console, level).mockImplementation(() => {}),
    );
    const { result } = await started();
    act(() => result.current.send("a private message"));
    act(() => latest().emit(created(message("m1", "a private message"))));

    for (const spy of spies) {
      const logged = JSON.stringify(spy.mock.calls);
      expect(logged).not.toContain("a private message");
      expect(logged).not.toContain(TOKEN);
      spy.mockRestore();
    }
  });
});
