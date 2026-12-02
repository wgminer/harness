/** Parakeet model readiness reported by `recording:speechModelStatus`. */
export interface SpeechModelStatus {
  state: "ready" | "missing" | "downloading" | "failed";
  error?: string;
}
