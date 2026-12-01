import type { SetupPage } from "@/server/setup-page";

/**
 * What every setup section component receives from the dashboard page. Each section is its own file
 * and may be a Server Component (it can then read more data itself, for example `previewBracket`) or
 * a Client Component. To save, a section has its own Server Action that ends with
 * `revalidateSetup(slug)`; the dashboard then renders again with a fresh `setup`.
 */
export interface SetupSectionProps {
  setup: SetupPage;
}
