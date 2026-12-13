import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { brandingStyle, readableOn } from "@/lib/events/branding";
import { EventBranding } from "./event-branding";

describe("EventBranding", () => {
  it("sets the color variables, and draws the band, when the Event has colors", () => {
    const { container } = render(
      <EventBranding branding={{ mainColor: "#6d28d9", accentColor: "#f59e0b" }}>
        <p>Page</p>
      </EventBranding>,
    );

    const wrapper = container.querySelector<HTMLElement>("[data-event-branding]")!;
    expect(wrapper).not.toBeNull();
    expect(wrapper.style.getPropertyValue("--event-main")).toBe("#6d28d9");
    expect(wrapper.style.getPropertyValue("--event-accent")).toBe("#f59e0b");
    expect(wrapper.style.getPropertyValue("--primary")).toBe("#6d28d9");
    expect(wrapper.style.getPropertyValue("--ring")).toBe("#f59e0b");
    expect(wrapper.style.getPropertyValue("--event-main-foreground")).toBe("#ffffff");
    expect(wrapper.textContent).toBe("Page");
    expect(wrapper.querySelector("[aria-hidden]")).not.toBeNull();
  });

  it("sets only the color that's chosen", () => {
    const { container } = render(
      <EventBranding branding={{ mainColor: null, accentColor: "#f59e0b" }}>
        <p>Page</p>
      </EventBranding>,
    );

    const wrapper = container.querySelector<HTMLElement>("[data-event-branding]")!;
    expect(wrapper.style.getPropertyValue("--event-accent")).toBe("#f59e0b");
    expect(wrapper.style.getPropertyValue("--event-main")).toBe("");
    expect(wrapper.style.getPropertyValue("--primary")).toBe("");
  });

  it.each([null, undefined, { mainColor: null, accentColor: null }])("leaves the page alone for %j", (b) => {
    const { container } = render(
      <EventBranding branding={b}>
        <p>Page</p>
      </EventBranding>,
    );

    expect(container.querySelector("[data-event-branding]")).toBeNull();
    expect(container.querySelector("[style]")).toBeNull();
    expect(container.textContent).toBe("Page");
  });

  it("marks a preview differently, with the variables but no band", () => {
    const { container } = render(
      <EventBranding preview branding={{ mainColor: "#6d28d9", accentColor: null }}>
        <p>Sample</p>
      </EventBranding>,
    );

    expect(container.querySelector("[data-event-branding]")).toBeNull();
    const preview = container.querySelector<HTMLElement>("[data-event-branding-preview]")!;
    expect(preview.style.getPropertyValue("--event-main")).toBe("#6d28d9");
    expect(preview.querySelector("[aria-hidden]")).toBeNull();
  });

  it("draws the banner under the band (no band without colors), but not in a preview", () => {
    const withColors = render(
      <EventBranding branding={{ mainColor: "#6d28d9", accentColor: null, bannerImageId: "ban1" }}>
        <p>Page</p>
      </EventBranding>,
    );
    expect(withColors.container.querySelector("img[data-event-banner]")).toHaveAttribute(
      "src",
      "/img/ban1/lg",
    );
    withColors.unmount();

    const bannerOnly = render(
      <EventBranding branding={{ mainColor: null, accentColor: null, bannerImageId: "ban1" }}>
        <p>Page</p>
      </EventBranding>,
    );
    expect(bannerOnly.container.querySelector("img[data-event-banner]")).not.toBeNull();
    expect(bannerOnly.container.textContent).toBe("Page");
    expect(bannerOnly.container.querySelector("[aria-hidden]")).toBeNull();
    bannerOnly.unmount();

    const preview = render(
      <EventBranding preview branding={{ mainColor: "#6d28d9", accentColor: null, bannerImageId: "ban1" }}>
        <p>Sample</p>
      </EventBranding>,
    );
    expect(preview.container.querySelector("img")).toBeNull();
  });

  it("picks black or white text for a color, and ignores a malformed one", () => {
    expect(readableOn("#ffffff")).toBe("#000000");
    expect(readableOn("#000000")).toBe("#ffffff");
    expect(readableOn("#f59e0b")).toBe("#000000");
    expect(brandingStyle({ mainColor: "nope", accentColor: null })).toEqual({});
  });
});

// Staff screens are never branded (events spec §2.2). Only the Branding section's preview may use it.
describe("staff screens", () => {
  it("never use EventBranding outside the Branding section's preview", () => {
    const app = path.resolve(__dirname, "../app");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) walk(file);
        else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) {
          const inManage = file.split(path.sep).includes("manage");
          if (
            inManage &&
            /components\/(tournament-)?event-(branding|images)/.test(readFileSync(file, "utf8"))
          ) {
            offenders.push(path.relative(app, file));
          }
        }
      }
    };
    walk(app);

    expect(offenders).toEqual([path.join("e", "[event]", "manage", "branding-section.tsx")]);
  });
});
