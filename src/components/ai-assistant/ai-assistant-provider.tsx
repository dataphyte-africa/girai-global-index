"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { AI_ASSISTANT_ENABLED } from "@/lib/ai/feature-flag";
import { AiChatFullscreen } from "./ai-chat-fullscreen";
import { AiLauncherButton } from "./ai-launcher-button";

const AiAssistantContext = React.createContext<{
  open: boolean;
  setOpen: (open: boolean) => void;
} | null>(null);

export function AiAssistantProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const pathname = usePathname();
  const isStudio = pathname?.startsWith("/studio");
  const launcherRef = React.useRef<HTMLButtonElement>(null);

  // When the user closes the assistant, send focus straight to the launcher.
  // Waiting for the exit animation would let focus drop to <body> as the
  // panel unmounts; the launcher sits underneath it, so it is already there.
  const handleOpenChange = React.useCallback((next: boolean) => {
    setOpen(next);
    if (!next && launcherRef.current?.isConnected) {
      launcherRef.current.focus();
    }
  }, []);

  return (
    <AiAssistantContext.Provider value={{ open, setOpen }}>
      {children}
      {/* Offline while AI_ASSISTANT_ENABLED is false (see feature-flag). */}
      {AI_ASSISTANT_ENABLED && !isStudio && (
        <>
          <AiLauncherButton onClick={() => setOpen(true)} ref={launcherRef} />
          <AiChatFullscreen onOpenChange={handleOpenChange} open={open} />
        </>
      )}
    </AiAssistantContext.Provider>
  );
}

export function useAiAssistant() {
  const ctx = React.useContext(AiAssistantContext);
  if (!ctx) {
    throw new Error("useAiAssistant must be used within AiAssistantProvider");
  }
  return ctx;
}
