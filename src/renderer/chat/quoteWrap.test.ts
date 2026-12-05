import { describe, expect, it } from "vitest";
import { bindQuoteWords } from "./quoteWrap";
import { HOME_HEADER_QUOTES } from "../../shared/headerQuote";

const NBSP = " ";

describe("bindQuoteWords", () => {
  it("binds the last two words so the final line has no orphan", () => {
    expect(bindQuoteWords("Write drunk, edit sober.")).toBe(`Write drunk, edit${NBSP}sober.`);
  });

  it("binds one- and two-letter words to the next word", () => {
    expect(bindQuoteWords("How can I tell what I think till I see what I say?")).toBe(
      `How can I${NBSP}tell what I${NBSP}think till I${NBSP}see what I${NBSP}say?`,
    );
  });

  it("counts letters, not punctuation, when judging short words", () => {
    expect(bindQuoteWords("Yes — go on then")).toBe(`Yes — go${NBSP}on${NBSP}then`);
  });

  it("leaves a long final pair breakable", () => {
    const out = bindQuoteWords("This ends on extraordinarily unbreakable");
    expect(out.endsWith(`extraordinarily unbreakable`)).toBe(true);
  });

  it("leaves very short text alone and normalizes whitespace", () => {
    expect(bindQuoteWords("  Begin   here ")).toBe("Begin here");
  });

  it("keeps every quote's words intact", () => {
    for (const quote of HOME_HEADER_QUOTES) {
      const bound = bindQuoteWords(quote.full).replaceAll(NBSP, " ");
      expect(bound).toBe(quote.full.trim().split(/\s+/).join(" "));
    }
  });
});
