import { useCallback, useState } from "react";

const FILES_MIN = 160;
const FILES_MAX = 400;
const SHARE_MIN = 0.25;
const SHARE_MAX = 0.75;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** Column sizes for the Code view, shared by every session. */
export function useCodeLayout() {
  const [filesOpen, setFilesOpen] = useState(true);
  const [previewOpen, setPreviewOpen] = useState(true);
  const [filesWidth, setFilesWidth] = useState(232);
  /** The preview's part of the space left after the files column. */
  const [previewShare, setPreviewShare] = useState(0.58);

  return {
    filesOpen,
    previewOpen,
    filesWidth,
    previewShare,
    toggleFiles: useCallback(() => setFilesOpen((open) => !open), []),
    togglePreview: useCallback(() => setPreviewOpen((open) => !open), []),
    resizeFiles: useCallback((deltaPx: number) => setFilesWidth((w) => clamp(w + deltaPx, FILES_MIN, FILES_MAX)), []),
    resizePreview: useCallback(
      (deltaShare: number) => setPreviewShare((s) => clamp(s + deltaShare, SHARE_MIN, SHARE_MAX)),
      [],
    ),
  };
}

export type CodeLayout = ReturnType<typeof useCodeLayout>;
