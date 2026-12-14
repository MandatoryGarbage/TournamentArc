import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Schedule } from "@tournamentarc/shared";

const viewer = vi.hoisted(() => ({ zone: null as string | null }));
vi.mock("@/lib/schedule/browser-time-zone", () => ({ useBrowserTimeZone: () => viewer.zone }));

import { StartTime } from "./start-time";

const schedule: Schedule = { startsAt: "2027-03-14T00:00:00.000Z", timeZone: "America/New_York" };

describe("StartTime", () => {
  it("renders the venue's time only on the server, so hydration has nothing to differ on", () => {
    viewer.zone = null;
    const html = renderToString(<StartTime schedule={schedule} />);

    expect(html).toContain("Sat, Mar 13 · 7:00 PM EST");
    expect(html).not.toContain("your time");
  });

  it("adds the viewer's own time once the browser's zone is known and differs", () => {
    viewer.zone = "America/Los_Angeles";
    render(<StartTime schedule={schedule} />);

    expect(screen.getByText(/Sat, Mar 13 · 7:00 PM EST/)).toBeVisible();
    expect(screen.getByText("4:00 PM your time")).toBeVisible();
  });

  it("adds nothing when the viewer is in the venue's zone", () => {
    viewer.zone = "America/New_York";
    render(<StartTime schedule={schedule} />);

    expect(screen.queryByText(/your time/)).toBeNull();
  });
});
