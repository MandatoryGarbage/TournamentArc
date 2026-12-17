import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Input } from "./input";
import { Label } from "./label";
import { RequiredNote, SubmitReason } from "./required";

describe("Label required", () => {
  it("marks a required field with an asterisk that screen readers skip", () => {
    const { container } = render(
      <>
        <Label htmlFor="a" required>
          Name
        </Label>
        <Input id="a" required />
      </>,
    );

    const mark = container.querySelector("[data-slot=required-mark]");
    expect(mark).toHaveAttribute("aria-hidden", "true");
    // The name stays "Name": the input's own `required` is what gets announced.
    expect(screen.getByRole("textbox", { name: "Name" })).toBeRequired();
  });

  it("adds no marker, and no '(optional)', to an optional field", () => {
    const { container } = render(
      <>
        <Label htmlFor="b">End date</Label>
        <Input id="b" />
      </>,
    );

    expect(container.querySelector("[data-slot=required-mark]")).toBeNull();
    expect(screen.getByLabelText("End date")).not.toBeRequired();
    expect(screen.queryByText(/optional/)).toBeNull();
  });
});

describe("RequiredNote and SubmitReason", () => {
  it("says what the asterisk means", () => {
    render(<RequiredNote />);
    expect(screen.getByText("Required")).toBeVisible();
  });

  it("shows the reason in text, and nothing when there is none", () => {
    const { rerender } = render(<SubmitReason id="why" reason="Add a name to continue" />);
    expect(screen.getByText("Add a name to continue")).toHaveAttribute("id", "why");
    expect(screen.getByText("Add a name to continue")).not.toHaveAttribute("title");

    rerender(<SubmitReason id="why" reason={null} />);
    expect(screen.queryByText(/continue/)).toBeNull();
  });
});
