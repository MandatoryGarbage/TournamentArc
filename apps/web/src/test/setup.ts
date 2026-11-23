import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { setColorScheme } from "./color-scheme";

// Runs before every file in the `ui` Vitest project.

beforeEach(() => {
  setColorScheme("light");
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute("class");
  document.documentElement.removeAttribute("style");
});
