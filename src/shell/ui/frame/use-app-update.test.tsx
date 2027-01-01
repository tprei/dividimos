import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { splitAttempts } from "@/conversations/application/quick-expense-attempts";
import { rpcVoid } from "@/shared/backend/rpc";
import { createUnansweredWrites } from "@/shared/backend/unanswered-writes";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { snapshot } from "@/test/store-fixtures";
import { useAppUpdate } from "./use-app-update";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), fetch: vi.fn<typeof fetch>() }));

vi.mock("@supabase/ssr", () => ({ createBrowserClient: () => ({ rpc: mocks.rpc }) }));

const reload = vi.fn();
const MINUTE = 60_000;
const SECOND = 1_000;

function App({ opening = false, children }: { opening?: boolean; children?: React.ReactNode }) {
  useAppUpdate(opening);
  return <main>{children}</main>;
}

const live = (version: string | null) => mocks.fetch.mockImplementation(async () => Response.json({ version }));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function show(state: DocumentVisibilityState) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
}

async function comeBack() {
  await show("hidden");
  await show("visible");
  await wait(0);
}

async function groupChanges() {
  await act(async () => useAppStore.setState({ groups: { g1: snapshot("g1") } }));
  await wait(0);
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(window.location, "reload").mockImplementation(reload);
  vi.useFakeTimers();
  vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "dpl_mine");
  vi.stubGlobal("fetch", mocks.fetch);
  window.history.replaceState(null, "", "/app/groups");
  sessionStorage.clear();
  reload.mockReset();
  mocks.fetch.mockReset();
  mocks.rpc.mockReset();
  live("dpl_new");
});

describe("an app left open during a deploy", () => {
  it("reloads when the person comes back to it, and not while it is the live version", async () => {
    live("dpl_mine");
    render(<App />);
    await comeBack();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();

    live("dpl_new");
    await comeBack();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("looks when a group changes, at most once a minute, even when the phone's clock is set back", async () => {
    live("dpl_mine");
    render(<App />);
    await groupChanges();
    expect(mocks.fetch).not.toHaveBeenCalled();

    await wait(MINUTE);
    await groupChanges();
    await groupChanges();
    expect(mocks.fetch).toHaveBeenCalledOnce();

    live("dpl_new");
    await wait(MINUTE);
    vi.setSystemTime(Date.now() - 10 * SECOND);
    await groupChanges();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("asks nothing when a group changes while nobody is looking", async () => {
    render(<App />);
    await wait(MINUTE);
    await show("hidden");
    await groupChanges();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("reloads twice for one version at most, and again for the next one", async () => {
    render(<App />);
    for (let times = 0; times < 4; times += 1) await comeBack();
    expect(reload).toHaveBeenCalledTimes(2);

    live("dpl_newer");
    await comeBack();
    expect(reload).toHaveBeenCalledTimes(3);
  });

  it("asks nothing where a build has no version", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "");
    render(<App />);
    await comeBack();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

describe("in the middle of something", () => {
  it.each([
    ["a field has text", <input key="x" aria-label="Buscar" defaultValue="Bia" />],
    ["a dialog is open", <div key="x" role="dialog" />],
    ["a confirmation is open", <div key="x" role="alertdialog" />],
    ["a menu is open", <div key="x" role="menu" />],
    ["a button is working", <button key="x" type="button" aria-busy="true" />],
  ])("stays while %s, and reloads the next time", async (_name, children) => {
    const { rerender } = render(<App>{children}</App>);
    await comeBack();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();

    rerender(<App />);
    await comeBack();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("stays while the keyboard is on an empty field", async () => {
    const { getByRole } = render(
      <App>
        <input aria-label="Buscar" />
      </App>,
    );
    const field = getByRole("textbox");
    field.focus();
    await comeBack();
    expect(reload).not.toHaveBeenCalled();

    field.blur();
    await comeBack();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("stays while another screen is opening", async () => {
    const { rerender } = render(<App opening />);
    await comeBack();
    expect(reload).not.toHaveBeenCalled();

    rerender(<App />);
    await comeBack();
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each(["/app/bill/new", "/app/bill/b1", "/app/conversations/c1", "/app/groups/g1", "/app/settings"])(
    "stays on %s",
    async (path) => {
      window.history.replaceState(null, "", path);
      render(<App />);
      await comeBack();
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(reload).not.toHaveBeenCalled();
    },
  );

  it("stays while something is being sent", async () => {
    const answer = Promise.withResolvers<{ data: null; error: null; status: number }>();
    mocks.rpc.mockReturnValueOnce(answer.promise);
    const sending = rpcVoid("archive_group", { p_group_id: "g1" });
    render(<App />);
    await comeBack();
    expect(reload).not.toHaveBeenCalled();

    answer.resolve({ data: null, error: null, status: 204 });
    await sending;
    await comeBack();
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each(["get_ledger_portfolio_since", "list_device_approval_requests"] as const)(
    "reloads while the app reads %s, as it does whenever the person comes back",
    async (name) => {
      const unanswered = new Promise(() => undefined);
      mocks.rpc.mockReturnValueOnce(Object.assign(unanswered, { abortSignal: () => unanswered }));
      void rpcVoid(name, {} as never);
      render(<App />);
      await comeBack();
      expect(reload).toHaveBeenCalledOnce();
    },
  );

  it("stays while a payment was sent and never answered, because only this page can send it again", async () => {
    const payments = createUnansweredWrites<{ id: string }>();
    const lost = payments.send({ id: "p1" }, () => Promise.reject(new RequestError("network")));
    await expect(lost).rejects.toMatchObject({ code: "network" });
    render(<App />);
    await comeBack();
    expect(reload).not.toHaveBeenCalled();

    payments.forget("p1");
    await comeBack();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("stays while a bill from a private chat was sent and never answered", async () => {
    splitAttempts.setState({ entries: { dm: { state: "unknown" } as never } });
    render(<App />);
    await comeBack();
    expect(reload).not.toHaveBeenCalled();

    splitAttempts.setState({ entries: { dm: { state: "saved" } } });
    await comeBack();
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe("an answer that doesn't count", () => {
  it.each([
    ["there is no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a page comes instead", () => Promise.resolve(new Response("<html>"))],
    ["the server has no version", () => Promise.resolve(Response.json({ version: null }))],
    ["the answer has another shape", () => Promise.resolve(Response.json({ version: 7 }))],
  ])("changes nothing when %s, and the next one does", async (_name, answer) => {
    mocks.fetch.mockImplementation(answer);
    render(<App />);
    await comeBack();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();

    live("dpl_new");
    await comeBack();
    expect(reload).toHaveBeenCalledOnce();
  });

  const answerAfter = (ms: number) =>
    mocks.fetch.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(Response.json({ version: "dpl_new" })), ms)),
    );

  it("changes nothing after five seconds", async () => {
    answerAfter(5 * SECOND + 1);
    render(<App />);
    await comeBack();
    await wait(6 * SECOND);
    expect(reload).not.toHaveBeenCalled();

    answerAfter(5 * SECOND - 1);
    await comeBack();
    await wait(6 * SECOND);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("changes nothing once the person left the app again", async () => {
    answerAfter(SECOND);
    render(<App />);
    await comeBack();
    await show("hidden");
    await wait(2 * SECOND);
    expect(reload).not.toHaveBeenCalled();
  });
});
