import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: null as { id: string } | null, admin: false }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/server/auth", () => ({ getCurrentUser: async () => mocks.user }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/titles", () => ({ listTitles: async () => [], isSiteAdmin: async () => mocks.admin }));
vi.mock("./actions", () => ({ createTournamentAction: vi.fn(), createTitleAction: vi.fn() }));

import NewTournamentPage from "./page";

describe("/new", () => {
  it("sends a signed-out User to sign-in and back to /new", async () => {
    mocks.user = null;
    await expect(NewTournamentPage()).rejects.toThrow("REDIRECT:/sign-in?returnTo=%2Fnew");
  });

  it("renders for a signed-in User", async () => {
    mocks.user = { id: "u1" };
    await expect(NewTournamentPage()).resolves.toBeTruthy();
  });

  it("lets a site admin add Titles, and nobody else", async () => {
    mocks.user = { id: "u1" };
    mocks.admin = true;
    const adminPage = (await NewTournamentPage()) as {
      props: { children: { props: { canCreateTitle: boolean } }[] };
    };
    mocks.admin = false;
    const plainPage = (await NewTournamentPage()) as typeof adminPage;
    const flag = (page: typeof adminPage) => page.props.children[2]!.props.canCreateTitle;
    expect(flag(adminPage)).toBe(true);
    expect(flag(plainPage)).toBe(false);
  });
});
