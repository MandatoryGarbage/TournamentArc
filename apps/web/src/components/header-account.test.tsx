import { screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { AccountActions, HeaderAccount, signOutReturnPath } from "./header-account";

vi.mock("next/navigation", () => ({ usePathname: () => "/t/weekly/manage/queue" }));

afterEach(() => {
  vi.unstubAllGlobals();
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

describe("signOutReturnPath", () => {
  it("leaves the staff area for the public Tournament page, and stays put elsewhere", () => {
    expect(signOutReturnPath("/t/weekly/manage")).toBe("/t/weekly");
    expect(signOutReturnPath("/t/weekly/manage/queue")).toBe("/t/weekly");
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
