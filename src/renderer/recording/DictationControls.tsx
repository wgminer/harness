import { Check, Loader2, Mic, X } from "lucide-react";
import type { VoiceState } from "../chat/chatHelpers";
import { DictationWave } from "./DictationWave";
import { formatVoiceTimer } from "./useVoiceCapture";

interface DictationControlsProps {
  phase: VoiceState;
  elapsedMs: number;
  /** Omit where a take cannot start (the floating pill); idle then renders nothing. */
  onStart?: () => void;
  onStop: () => void;
  onCancel: () => void;
  startDisabled?: boolean;
  /** Idle mic tooltip, naming where the words land. */
  startLabel?: string;
  /** False where the surface draws the wave itself (the chat input). */
  showWave?: boolean;
  /** Surface sizing class added to every button. */
  buttonClassName?: string;
}

/**
 * The one set of controls for a dictation take, on every surface:
 * idle shows the mic; recording shows wave, timer, cancel, finish;
 * transcribing shows the status and cancel.
 */
export function DictationControls({
  phase,
  elapsedMs,
  onStart,
  onStop,
  onCancel,
  startDisabled,
  startLabel = "Dictate",
  showWave = true,
  buttonClassName,
}: DictationControlsProps) {
  const btn = (variant: string) => `btn btn-icon ${variant}${buttonClassName ? ` ${buttonClassName}` : ""}`;

  if (phase === "idle") {
    if (!onStart) return null;
    return (
      <button
        type="button"
        className={btn("voice-btn")}
        data-testid="dictation-start"
        onClick={onStart}
        disabled={startDisabled}
        title={startLabel}
        aria-label={startLabel}
      >
        <Mic size={15} aria-hidden />
      </button>
    );
  }

  const recording = phase === "recording";
  return (
    <>
      {recording ? (
        <>
          {showWave ? <DictationWave className="dictation-controls__wave" /> : null}
          <span className="dictation-controls__timer" role="timer" aria-label="Recording">
            {formatVoiceTimer(elapsedMs)}
          </span>
        </>
      ) : (
        <span className="dictation-controls__status" role="status">
          <Loader2 size={13} className="voice-spinner" aria-hidden />
          Transcribing…
        </span>
      )}
      <button
        type="button"
        className={btn("voice-btn")}
        data-testid="dictation-cancel"
        onClick={onCancel}
        title="Cancel dictation"
        aria-label="Cancel dictation"
      >
        <X size={15} aria-hidden />
      </button>
      {recording ? (
        <button
          type="button"
          className={btn("btn-primary")}
          data-testid="dictation-stop"
          onClick={onStop}
          title="Finish dictation"
          aria-label="Finish dictation"
        >
          <Check size={15} aria-hidden />
        </button>
      ) : null}
    </>
  );
}
