import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AVATAR_CHANGED_EVENT } from "@/lib/avatar-changed";
import { setUnsent } from "@/lib/offline/unsent";
import { renderWithTheme } from "@/test/render";
import { AccountActions, HeaderAccount, signOutReturnPath } from "./header-account";

vi.mock("next/navigation", () => ({ usePathname: () => "/t/weekly/manage/queue" }));

afterEach(() => {
  vi.unstubAllGlobals();
  act(() => setUnsent(null));
});

describe("AccountActions", () => {
  it("offers Sign in, returning to the page being viewed", () => {
    renderWithTheme(<AccountActions user={null} pathname="/t/weekly/manage/bracket" />);

    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/sign-in?returnTo=%2Ft%2Fweekly%2Fmanage%2Fbracket",
    );
  });

  it("shows who's signed in and a Sign out form that posts to /sign-out", () => {
    renderWithTheme(<AccountActions user={{ name: "Alice", image: null }} pathname="/t/weekly" />, {
      colorScheme: "dark",
    });

    expect(screen.getByText("Alice")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Sign out" });
    const form = button.closest("form")!;
    expect(form).toHaveAttribute("method", "post");
    expect(form).toHaveAttribute("action", "/sign-out");
    expect(form.querySelector('input[name="returnTo"]')).toHaveValue("/t/weekly");
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
  });
});

describe("Sign out with reports not sent", () => {
  const signOut = () => screen.getByRole("button", { name: "Sign out" });

  /** Submits the header's form, returning whether the page let it through (jsdom can't post it). */
  function submitSignOut(act2: () => void): boolean[] {
    const outcomes: boolean[] = [];
    // The document listener runs after React's handler: a prevented submit didn't go through.
    const listener = (event: Event) => {
      outcomes.push(!event.defaultPrevented);
      event.preventDefault();
    };
    document.addEventListener("submit", listener);
    act2();
    document.removeEventListener("submit", listener);
    return outcomes;
  }

  it("asks first, naming whose device keeps the reports, and signs out only on confirm", () => {
    renderWithTheme(<AccountActions user={{ name: "Alice", image: null }} pathname="/t/weekly/manage" />);
    act(() => setUnsent({ count: 2, ownerName: "Alice" }));

    // The first press only asks.
    expect(submitSignOut(() => fireEvent.click(signOut()))).toEqual([false]);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("2 reports not sent. They'll be kept on this device for Alice.");

    // Staying signed in closes it without posting.
    expect(
      submitSignOut(() => fireEvent.click(screen.getByRole("button", { name: "Stay signed in" }))),
    ).toEqual([]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Confirming posts the form.
    fireEvent.click(signOut());
    const confirm = within(screen.getByRole("dialog")).getByRole("button", { name: "Sign out" });
    expect(submitSignOut(() => fireEvent.click(confirm))).toEqual([true]);
  });

  it("signs out at once when nothing is waiting", () => {
    renderWithTheme(<AccountActions user={{ name: "Alice", image: null }} pathname="/t/weekly/manage" />);
    expect(submitSignOut(() => fireEvent.click(signOut()))).toEqual([true]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("signOutReturnPath", () => {
  it("leaves the staff area for the public Tournament page, and stays put elsewhere", () => {
    expect(signOutReturnPath("/t/weekly/manage")).toBe("/t/weekly");
    expect(signOutReturnPath("/t/weekly/manage/queue")).toBe("/t/weekly");
    expect(signOutReturnPath("/e/fgc/sf6/manage/queue")).toBe("/e/fgc/sf6");
    expect(signOutReturnPath("/e/fgc/manage")).toBe("/e/fgc");
    expect(signOutReturnPath("/t/weekly/top-8")).toBe("/t/weekly/top-8");
    expect(signOutReturnPath("/")).toBe("/");
  });
});

describe("HeaderAccount", () => {
  it("puts a working Sign in link in the server HTML, for when the page's JavaScript never runs", () => {
    const html = renderToString(<HeaderAccount />);

    expect(html).toContain('href="/sign-in?returnTo=%2Ft%2Fweekly%2Fmanage%2Fqueue"');
    expect(html).toContain("Sign in");
  });

  it("shows Sign in while the session lookup hangs", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );

    renderWithTheme(<HeaderAccount />);

    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });

  it("asks Better Auth who's signed in and shows Sign out", async () => {
    const fetch = vi.fn(async () => Response.json({ user: { name: "Bob", image: null }, session: {} }));
    vi.stubGlobal("fetch", fetch);

    renderWithTheme(<HeaderAccount />);

    expect(await screen.findByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/auth/get-session", expect.anything());
  });

  it("shows the custom avatar over the Discord one, links to the account page, and looks again when it changes", async () => {
    let user: object = { name: "Bob", image: "https://cdn.discordapp.com/a.png", avatarImageId: "img1" };
    const fetch = vi.fn(async () => Response.json({ user, session: {} }));
    vi.stubGlobal("fetch", fetch);
    const { container } = renderWithTheme(<HeaderAccount />);

    await screen.findByRole("button", { name: "Sign out" });
    expect(container.querySelector("img")).toHaveAttribute("src", "/img/img1/sm");
    expect(screen.getByRole("link", { name: /Your account/ })).toHaveAttribute("href", "/account");

    user = { name: "Bob", image: "https://cdn.discordapp.com/a.png", avatarImageId: null };
    act(() => {
      window.dispatchEvent(new Event(AVATAR_CHANGED_EVENT));
    });
    await waitFor(() =>
      expect(container.querySelector("img")).toHaveAttribute("src", "https://cdn.discordapp.com/a.png"),
    );
  });

  it("shows Sign in when nobody is signed in, or the lookup fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(null)),
    );
    const { unmount } = renderWithTheme(<HeaderAccount />);
    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/sign-in?returnTo=%2Ft%2Fweekly%2Fmanage%2Fqueue",
    );
    unmount();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    renderWithTheme(<HeaderAccount />);
    await waitFor(() => expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument());
  });
});
