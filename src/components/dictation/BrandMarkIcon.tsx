import React from "react";

interface BrandMarkIconProps {
  size?: number;
  className?: string;
}

/**
 * OpenWhispr+'s mark: sound bars in a circle whose line dips into a háček at the
 * top. Draws in `currentColor` so it follows the foreground treatment of the
 * surface that contains it. A sizing class in `className` overrides `size`.
 */
export function BrandMarkIcon({ size = 24, className }: BrandMarkIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="129 129 766 766"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <g stroke="currentColor" strokeWidth="74" strokeLinecap="round" strokeLinejoin="round">
        <path d="M599 210A314 314 0 1 1 425 210L512 275Z" />
        <path d="M397 457V568" />
        <path d="M512 383V641" />
        <path d="M627 457V568" />
      </g>
    </svg>
  );
}
