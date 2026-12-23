import React from "react";

interface BrandMarkIconProps {
  size?: number;
  className?: string;
}

/**
 * OpenWhispr+'s mark: sound bars in a circle with a plus set into a gap at the
 * top. Draws in `currentColor` so it follows the foreground treatment of the
 * surface that contains it; the plus is half-strength, which reads as gray. A
 * sizing class in `className` overrides `size`.
 */
export function BrandMarkIcon({ size = 24, className }: BrandMarkIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="124 119 776 776"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <g stroke="currentColor" strokeWidth="74" strokeLinecap="round" strokeLinejoin="round">
        <path d="M688 319.5A298 298 0 1 1 336 319.5" />
        <path d="M397 513V625" />
        <path d="M512 442V696" />
        <path d="M627 513V625" />
        <path d="M512 154V326M426 240H598" strokeWidth="70" strokeOpacity="0.55" />
      </g>
    </svg>
  );
}
