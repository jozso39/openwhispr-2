import React from "react";

interface BrandMarkIconProps {
  size?: number;
  className?: string;
}

/**
 * JožinWispr's mark: a háček over a sound wave. Draws in `currentColor` so it
 * follows the foreground treatment of the surface that contains it. A sizing
 * class in `className` overrides `size`.
 */
export function BrandMarkIcon({ size = 24, className }: BrandMarkIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <g stroke="currentColor" strokeWidth="77" strokeLinecap="round" strokeLinejoin="round">
        <path d="M425 146 L512 211 L599 146" />
        <path d="M276 593V693" />
        <path d="M394 519V767" />
        <path d="M512 407V879" />
        <path d="M630 519V767" />
        <path d="M748 593V693" />
      </g>
    </svg>
  );
}
