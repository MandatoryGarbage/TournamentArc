import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { Bracket } from "./bracket";
import { DRAG_THRESHOLD } from "./drag-pan";
import { bracketData, layoutFor, oneStage } from "./fixtures";

/** A tree whose drawing area is 400×300 over a drawing this big, and a Match in it. jsdom lays nothing out. */
function drawing({ width = 1000, height = 800 } = {}) {
  const onMatchSelect = vi.fn();
  renderWithTheme(
    <Bracket {...bracketData(layoutFor("singleElimination", 8, oneStage()))} onMatchSelect={onMatchSelect} />,
  );
  const area = screen.getByRole("group", { name: "Drawing area" });
  const size = { clientWidth: 400, clientHeight: 300, scrollWidth: width, scrollHeight: height };
  for (const [key, value] of Object.entries(size)) Object.defineProperty(area, key, { value });
  Object.defineProperty(area, "scrollLeft", { value: 100, writable: true });
  Object.defineProperty(area, "scrollTop", { value: 50, writable: true });
  area.setPointerCapture = vi.fn();
  const match = screen.getAllByRole("button", { name: /^Winners Bracket/ })[0]!;
  return { area, match, onMatchSelect };
}

const mouse = { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: 200, clientY: 100 };

/** Press on `el`, move by `dx` and `dy`, and release, followed by the click the browser would send. */
function drag(el: HTMLElement, dx: number, dy: number, pointer: Partial<typeof mouse> = {}) {
  const start = { ...mouse, ...pointer };
  const end = { ...start, clientX: start.clientX + dx, clientY: start.clientY + dy };
  fireEvent.pointerDown(el, start);
  fireEvent.pointerMove(el, end);
  fireEvent.pointerUp(el, { ...end, buttons: 0 });
  fireEvent.click(el, { detail: 1 });
}

describe("dragging the tree with a mouse", () => {
  it("pans both ways, and doesn't open the Match it started on", () => {
    const { area, match, onMatchSelect } = drawing();
    drag(match, -60, -20);
    expect([area.scrollLeft, area.scrollTop]).toEqual([160, 70]);
    expect(onMatchSelect).not.toHaveBeenCalled();
    expect(area).not.toHaveAttribute("data-panning");
  });

  it("is a plain click below the threshold, also right after a drag", () => {
    const { area, match, onMatchSelect } = drawing();
    drag(match, -60, 0);
    drag(match, DRAG_THRESHOLD - 1, 0);
    expect(area.scrollLeft).toBe(160);
    expect(onMatchSelect).toHaveBeenCalledOnce();
  });

  it("lets a Match be opened from the keyboard after a drag that ended elsewhere", () => {
    const { area, match, onMatchSelect } = drawing();
    fireEvent.pointerDown(area, mouse);
    fireEvent.pointerMove(area, { ...mouse, clientX: 100 });
    fireEvent.pointerUp(area, { ...mouse, buttons: 0, clientX: 100 });
    fireEvent.click(match, { detail: 0 });
    expect(onMatchSelect).toHaveBeenCalledOnce();
  });

  it("stops when the button came up unseen", () => {
    const { area } = drawing();
    fireEvent.pointerDown(area, mouse);
    fireEvent.pointerMove(area, { ...mouse, clientX: 100 });
    fireEvent.pointerMove(area, { ...mouse, buttons: 0, clientX: 0 });
    expect(area).not.toHaveAttribute("data-panning");
    expect(area.scrollLeft).toBe(200);
  });

  it.each([
    ["a touch", { pointerType: "touch" }],
    ["a pen", { pointerType: "pen" }],
    ["the right button", { button: 2, buttons: 2 }],
  ])("leaves %s alone", (_, pointer) => {
    const { area } = drawing();
    drag(area, -60, -20, pointer);
    expect([area.scrollLeft, area.scrollTop]).toEqual([100, 50]);
  });

  it("does nothing when the whole drawing is in view", () => {
    const { area, match, onMatchSelect } = drawing({ width: 400, height: 300 });
    fireEvent.pointerEnter(area, mouse);
    expect(area).not.toHaveAttribute("data-pannable");
    drag(match, -60, 0);
    expect(area.scrollLeft).toBe(100);
    expect(onMatchSelect).toHaveBeenCalledOnce();
  });

  it("marks a drawing that can be panned, for the cursor", () => {
    const { area } = drawing();
    fireEvent.pointerEnter(area, mouse);
    expect(area).toHaveAttribute("data-pannable");
  });
});
