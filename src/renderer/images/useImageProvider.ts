import { useCallback, useEffect, useState } from "react";
import type { ImageProvider } from "../../shared/images";
import { resolveImageProvider, type ImageProviderAvailability } from "../../shared/imageOptions";
import { DEFAULT_SETTINGS, type Settings } from "../../shared/types";

function isImageProvider(value: unknown): value is ImageProvider {
  return value === "google" || value === "openai";
}

/**
 * The image provider: the Images task in Settings > Model, which the canvas toggle
 * also sets. Falls back to whichever provider has a key.
 */
export function useImageProvider(stubImages: boolean) {
  const [keys, setKeys] = useState<ImageProviderAvailability | null>(null);
  const [choice, setChoice] = useState<ImageProvider | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      window.harness.credentials.getStatus(),
      window.harness.settings.get() as Promise<Settings>,
    ]).then(([status, settings]) => {
      if (cancelled) return;
      setKeys({ google: status.providerKeys.google, openai: status.providerKeys.openai });
      const saved = settings.model?.tasks?.images?.provider;
      setChoice(isImageProvider(saved) ? saved : null);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const choose = useCallback(async (next: ImageProvider) => {
    setChoice(next);
    const settings = (await window.harness.settings.get()) as Settings;
    const model = settings.model ?? DEFAULT_SETTINGS.model;
    if (!model) return;
    const tasks = { ...model.tasks };
    // A model named for the other provider doesn't carry over.
    tasks.images = tasks.images?.provider === next ? tasks.images : { provider: next };
    await window.harness.settings.set({ model: { ...model, tasks } });
  }, []);

  return {
    keys,
    provider: stubImages || !keys ? null : resolveImageProvider(choice, keys),
    choose,
  };
}
