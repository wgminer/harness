import { useEffect, useState } from "react";
import {
  homeHeaderQuoteAttribution,
  homeHeaderQuoteNote,
  nextHomeHeaderQuote,
  type HomeHeaderQuote,
} from "../../shared/headerQuote";
import { bindQuoteWords } from "./quoteWrap";

/**
 * Quote under the New prompt screen's chat input. Mounts only on an empty New prompt screen and
 * draws once per visit from the shuffle bag. Clicking it reveals the attribution
 * and note in place.
 */
export function NewPromptHeaderQuote() {
  const [quote] = useState<HomeHeaderQuote>(() => nextHomeHeaderQuote());
  const [noteOpen, setNoteOpen] = useState(false);
  const attribution = homeHeaderQuoteAttribution(quote);
  const note = homeHeaderQuoteNote(quote);
  const hasDetail = Boolean(attribution || note);
  return (
    <button
      type="button"
      className="new-chat-quote"
      aria-expanded={hasDetail ? noteOpen : undefined}
      disabled={!hasDetail}
      onClick={() => setNoteOpen((open) => !open)}
    >
      <span className="new-chat-quote__text">{bindQuoteWords(quote.full)}</span>
      {noteOpen && hasDetail ? (
        <span className="new-chat-quote__detail">
          {attribution ? <span className="new-chat-quote__attr">{attribution}</span> : null}
          {note ? <span className="new-chat-quote__note">{note}</span> : null}
        </span>
      ) : null}
    </button>
  );
}

const WEB_VERSION_SUFFIX = "-web";
const HARNESS_GITHUB_URL = "https://github.com/wgminer/harness";

/** `v0.10.1 · dev` under the Vite dev server, `v0.10.1 · web` in the browser shell, bare when installed. */
function formatNewPromptVersion(version: string | null): string {
  if (!version) return "";
  if (version.endsWith(WEB_VERSION_SUFFIX)) {
    return `v${version.slice(0, -WEB_VERSION_SUFFIX.length)} · web`;
  }
  const isDev = (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true;
  return isDev ? `v${version} · dev` : `v${version}`;
}

/** App version in the bottom-right corner of the New prompt screen; links to the repo. */
export function NewPromptCornerMeta() {
  const [appVersion, setAppVersion] = useState<string | null>(null);

  useEffect(() => {
    window.harness.app.getVersion().then(setAppVersion).catch(() => setAppVersion(null));
  }, []);

  return (
    <a
      className="new-chat-corner new-chat-corner--bottom-right new-chat-corner--link"
      href={HARNESS_GITHUB_URL}
      target="_blank"
      rel="noreferrer noopener"
      title="Harness on GitHub"
    >
      {formatNewPromptVersion(appVersion)}
    </a>
  );
}

/** Total words dictated, bare, in the bottom-left corner of the New prompt screen. */
export function NewPromptWordsDictated() {
  const [words, setWords] = useState<number | null>(null);

  useEffect(() => {
    window.harness.recording.wordsDictated().then(setWords).catch(() => setWords(null));
  }, []);

  if (words === null) return null;
  return (
    <p className="new-chat-corner new-chat-corner--bottom-left" title="Words dictated">
      {words.toLocaleString()}
    </p>
  );
}
