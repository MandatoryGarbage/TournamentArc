import type { SVGProps } from "react";

/** A 4-to-1 bracket in lucide's style (lucide has no bracket icon). Sizes like a lucide icon inside `Button`. */
export function BracketIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={24}
      height={24}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M3 4h6v6H3" />
      <path d="M3 14h6v6H3" />
      <path d="M9 7h6v10H9" />
      <path d="M15 12h6" />
    </svg>
  );
}
