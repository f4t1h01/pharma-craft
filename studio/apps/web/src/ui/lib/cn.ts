import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { shadowNames, spacingNames } from "../tokens/tokens.values";

/** Matches our named type styles (text-title-03, text-button-small-medium, ...). */
const typography = /^(display|heading|title|body|caption|label|button)-[a-z0-9-]+$/;

/**
 * tailwind-merge that knows our tokens. Without this `cn('text-title-03', 'text-fg-secondary')` would
 * treat the type style as a colour and drop one of them, and `cn('p-card-padding', 'p-0')` would keep both.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: { spacing: [...spacingNames] },
    classGroups: {
      "font-size": [{ text: [(value: string) => typography.test(value)] }],
      shadow: [{ shadow: [...shadowNames] }],
    },
  },
});

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
