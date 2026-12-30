import { useCallback, useEffect, useState } from "react";
import type { ChatProviderId } from "../../shared/chatProviders";
import type { SyncStatus } from "../../shared/sync";
import type { SpeechModelStatus } from "../../shared/speechModel";
import { useAccessibilityTrust } from "./useAccessibilityTrust";
import { countByDay, type UsageDay } from "./usageDays";

type MicPermission = "granted" | "denied" | "undetermined" | "unsupported";

export interface UsageStats {
  conversations: number | null;
  conversationsByDay: UsageDay[] | null;
  wordsDictated: number | null;
  recordings: number | null;
  audioMs: number | null;
  notes: number | null;
  images: number | null;
}

export interface SystemStatus {
  keys: { openai: boolean; tavily: boolean; todoist: boolean; google: boolean; chatReady: boolean; chatProvider: ChatProviderId } | null;
  microphone: MicPermission | null;
  accessibilityTrusted: boolean | null;
  speechModel: SpeechModelStatus["state"] | null;
  sync: SyncStatus | null;
  usage: UsageStats;
}

const EMPTY_USAGE: UsageStats = {
  conversations: null,
  conversationsByDay: null,
  wordsDictated: null,
  recordings: null,
  audioMs: null,
  notes: null,
  images: null,
};

const EMPTY_STATUS: SystemStatus = {
  keys: null,
  microphone: null,
  accessibilityTrusted: null,
  speechModel: null,
  sync: null,
  usage: EMPTY_USAGE,
};

/** Read-only snapshot of what Harness depends on, plus usage counts, for the Status tab. */
export function useSystemStatus({ isMac }: { isMac: boolean }) {
  const [status, setStatus] = useState<SystemStatus>(EMPTY_STATUS);

  const patch = useCallback((partial: Partial<SystemStatus>) => {
    setStatus((prev) => ({ ...prev, ...partial }));
  }, []);
  const patchUsage = useCallback((partial: Partial<UsageStats>) => {
    setStatus((prev) => ({ ...prev, usage: { ...prev.usage, ...partial } }));
  }, []);

  const refreshMicrophone = useCallback(async () => {
    try {
      patch({ microphone: await window.harness.recording.microphonePermissionStatus() });
    } catch {
      patch({ microphone: null });
    }
  }, [patch]);

  useEffect(() => {
    let cancelled = false;
    const api = window.harness;
    const settle = <T,>(promise: Promise<T>, apply: (value: T) => void) => {
      promise.then((value) => {
        if (!cancelled) apply(value);
      }).catch(() => {});
    };

    settle(api.credentials.getStatus(), (s) =>
      patch({
        keys: {
          openai: s.providerKeys.openai,
          tavily: s.hasTavilyApiKey,
          todoist: s.hasTodoistApiToken,
          google: s.providerKeys.google,
          chatReady: s.chatModelReady,
          chatProvider: s.chatProvider,
        },
      }),
    );
    settle(api.recording.microphonePermissionStatus(), (microphone) => patch({ microphone }));
    settle(api.recording.speechModelStatus(), (s) => patch({ speechModel: s.state }));
    settle(api.memory.getDataStatus(), (data) => {
      patch({ sync: data.sync });
      patchUsage({ conversations: data.conversationsCount });
    });
    settle(api.memory.listConversations(), (list) => {
      patchUsage({ conversationsByDay: countByDay(list.map((c) => c.createdAt)) });
    });
    settle(api.recording.wordsDictated(), (wordsDictated) => patchUsage({ wordsDictated }));
    settle(api.recording.archiveStats(), (s) => patchUsage({ recordings: s.fileCount, audioMs: s.durationMs }));
    settle(api.notes.list(), (notes) => patchUsage({ notes: notes.length }));
    settle(api.images.list(), (images) => patchUsage({ images: images.length }));

    const unsubSync = api.sync.onChanged(() => {
      settle(api.sync.getStatus(), (sync) => patch({ sync }));
    });
    return () => {
      cancelled = true;
      unsubSync();
    };
  }, [isMac, patch, patchUsage]);

  const allowMicrophone = useCallback(async () => {
    const granted = await window.harness.recording.requestMicrophoneAccess().catch(() => false);
    if (!granted) void window.harness.system.openMicrophoneSettings();
    await refreshMicrophone();
  }, [refreshMicrophone]);

  const accessibility = useAccessibilityTrust(isMac);

  return {
    status: { ...status, accessibilityTrusted: accessibility.trusted },
    allowMicrophone,
    allowAccessibility: accessibility.requestAccess,
  };
}
