// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0

/**
 * Ready-made requests that start an agent from an empty chat. The editor's Agent panel suggestions
 * and the `screenshots mcp` prompts send the same words, so both surfaces ask for the same work.
 */
export interface StarterRequest {
  readonly label: string;
  readonly request: string;
}

export const MAKE_IT_SELL: StarterRequest = {
  label: "Make it sell",
  request: "Redesign this screenshot set for its destination. Follow the art-direction guide and draw the style from my product. For Web, show one benefit at the intended page width. For a store listing, lead with the strongest reason to install. Keep my captures and product facts. Write short headlines the captures prove. Build only supported slides and tell me which captures to add.",
};

export const WRITE_STORE_COPY: StarterRequest = {
  label: "Write store copy",
  request: "Rewrite the headlines and sublines as short, outcome-first store copy that uses the words people search for. Change only the text.",
};

/** Its rules live in the skill's `references/critic.md`. */
export const CRITIQUE: StarterRequest = {
  label: "Critique my set",
  request: "Review this screenshot set as the critic and report what to fix.",
};

export const TRANSLATE = {
  label: "Translate",
  request: (locale: string) =>
    `Translate this screenshot set into ${locale}, following the translation guide: captions that read naturally and still fit their text boxes.`,
} as const;
