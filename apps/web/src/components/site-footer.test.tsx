import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";
import { renderWithTheme } from "@/test/render";
import { SignInAgreement, SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";

// #145: the privacy and terms pages, linked from the footer and sign-in prompts, a feedback contact
// and a Beta badge.

describe("SiteFooter", () => {
  it("links the privacy and terms pages and says where Beta feedback goes", () => {
    renderWithTheme(<SiteFooter />);
    expect(screen.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("contentinfo")).toHaveTextContent("Beta feedback: message AshRaoFGC on Discord");
  });
});

describe("SignInAgreement", () => {
  it("links the terms and privacy policy", () => {
    renderWithTheme(<SignInAgreement />);
    expect(screen.getByText(/By signing in, you agree to the/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
  });
});

describe("SiteHeader", () => {
  it("shows a Beta badge next to the name", () => {
    renderWithTheme(<SiteHeader />);
    expect(screen.getByRole("link", { name: "TournamentArc" })).toBeInTheDocument();
    expect(screen.getByText("Beta")).toBeInTheDocument();
  });
});

describe("legal pages", () => {
  it("the privacy policy says how to get an account deleted and links the terms", () => {
    renderWithTheme(<PrivacyPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Deleting your account and your other rights" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/To delete your account, message/)).toHaveTextContent("AshRaoFGC");
    expect(screen.getByRole("link", { name: "terms" })).toHaveAttribute("href", "/terms");
  });

  it("the terms say data may be reset and link the privacy policy", () => {
    renderWithTheme(<TermsPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Terms of use" })).toBeInTheDocument();
    expect(screen.getByText("Data may be reset.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", "/privacy");
  });
});
