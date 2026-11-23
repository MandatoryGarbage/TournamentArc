import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { renderWithTheme } from "@/test/render";

function Example() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Winners semifinals</CardTitle>
      </CardHeader>
      <CardContent>
        <Button>Call</Button>
      </CardContent>
    </Card>
  );
}

describe("theme", () => {
  it("renders in light when the system is light", async () => {
    renderWithTheme(<Example />, { colorScheme: "light" });

    expect(screen.getByRole("button", { name: "Call" })).toBeVisible();
    await waitFor(() => expect(document.documentElement).toHaveClass("light"));
    expect(document.documentElement).not.toHaveClass("dark");
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("renders in dark when the system is dark", async () => {
    renderWithTheme(<Example />, { colorScheme: "dark" });

    expect(screen.getByRole("button", { name: "Call" })).toBeVisible();
    await waitFor(() => expect(document.documentElement).toHaveClass("dark"));
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });
});
