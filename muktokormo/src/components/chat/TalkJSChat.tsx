"use client";

import { useEffect, useRef, useState } from "react";
import type TalkType from "talkjs";
import { getTalkJS } from "@/lib/talkjs";
import { AlertCircle } from "lucide-react";

interface TalkJSChatProps {
  mode?: "inbox" | "chatbox";
  contractId?: string;
  height?: string;
  className?: string;
}

async function chatRequest(path: string, signal: AbortSignal) {
  const response = await fetch(path, { method: "POST", cache: "no-store", signal });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    const reason = typeof payload?.error === "string" ? payload.error : "Unable to connect to chat. Try again.";
    throw new Error(reason);
  }
  return payload;
}

export default function TalkJSChat({
  mode = "chatbox",
  contractId,
  height = "640px",
  className = "",
}: TalkJSChatProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let session: TalkType.Session | undefined;
    let ui: TalkType.Inbox | TalkType.Chatbox | undefined;

    function dispose() {
      try { ui?.destroy(); } catch {}
      try { session?.destroy(); } catch {}
      ui = undefined;
      session = undefined;
    }

    const timeout = window.setTimeout(() => {
      controller.abort();
      dispose();
      setError("Chat took too long to load. Try again.");
      setLoading(false);
    }, 25_000);

    async function loadSession() {
      const data = await chatRequest("/api/account/chat-token", signal);
      if (typeof data.userId !== "string" || typeof data.appId !== "string" || typeof data.token !== "string" || !data.token) {
        throw new Error("Chat session details could not be loaded. Try again.");
      }
      return { appId: data.appId, userId: data.userId, token: data.token };
    }

    async function connect() {
      setLoading(true);
      setError(null);
      try {
        if (mode === "chatbox" && !contractId) throw new Error("Select a contract to open chat.");
        const credentials = await loadSession();
        let conversationId: string | undefined;
        if (contractId) {
          const data = await chatRequest(`/api/contracts/${encodeURIComponent(contractId)}/chat`, signal);
          if (typeof data.conversationId !== "string" || !data.conversationId) {
            throw new Error("The contract conversation could not be opened.");
          }
          conversationId = data.conversationId;
        }

        const Talk = await getTalkJS();
        if (signal.aborted || !containerRef.current) return;
        if (!Talk) throw new Error("The chat service could not be loaded. Try again.");

        session = new Talk.Session({
          appId: credentials.appId,
          me: new Talk.User(credentials.userId),
          token: credentials.token,
          tokenFetcher: async () => {
            const refreshed = await loadSession();
            if (refreshed.userId !== credentials.userId || refreshed.appId !== credentials.appId) {
              throw new Error("Your chat session changed. Reopen chat to continue.");
            }
            return refreshed.token;
          },
        });
        ui = mode === "inbox" ? session.createInbox({ showFeedHeader: true })
          : session.createChatbox({ showChatHeader: false });
        await ui.mount(containerRef.current);
        if (signal.aborted) return;
        if (conversationId) await ui?.select(conversationId);
        if (!signal.aborted) setLoading(false);
      } catch (failure) {
        if (signal.aborted) return;
        dispose();
        setError(failure instanceof Error ? failure.message : "Unable to connect to chat. Try again.");
        setLoading(false);
      } finally {
        window.clearTimeout(timeout);
      }
    }

    void connect();
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
      dispose();
    };
  }, [attempt, contractId, mode]);

  return (
    <div className={`relative flex flex-col flex-1 w-full h-full min-h-[520px] bg-white overflow-hidden talkjs-chat-wrapper ${className}`}>
      {/* Dynamic CSS override to guarantee TalkJS iframe always stretches 100% */}
      <style>{`
        .talkjs-chat-wrapper,
        .talkjs-chat-wrapper > div,
        .talkjs-chat-wrapper iframe,
        iframe[name="____talkjs__chat__ui_internal"] {
          width: 100% !important;
          height: 100% !important;
          min-height: 520px !important;
          display: block !important;
          border: none !important;
          box-sizing: border-box !important;
        }
      `}</style>

      {/* Minimalist Pine-Ivory Loading Overlay */}
      {loading && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-canvas p-6 text-center">
          <div className="w-8 h-8 border-2 border-brand border-t-transparent rounded-full animate-spin mb-3" />
          <p className="text-xs font-medium text-ink-3">Loading conversation...</p>
        </div>
      )}

      {/* Error State */}
      {error && !loading && (
        <div role="alert" className="absolute inset-x-4 top-4 z-20 rounded-xl border border-danger/20 bg-danger-soft p-8 text-center">
          <AlertCircle className="w-8 h-8 text-danger mx-auto mb-2" />
          <h4 className="text-sm font-semibold text-ink mb-1">Chat could not connect</h4>
          <p className="text-xs text-danger mb-4">{error}</p>
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            className="px-4 py-2 bg-navy hover:bg-brand text-white rounded-lg text-xs font-semibold transition-all shadow-xs cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      )}

      {/* TalkJS Mounted Container */}
      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: height || "100%",
          minHeight: "520px",
          display: "flex",
          flexDirection: "column",
          flex: "1 1 0%",
        }}
        className="w-full flex-1 h-full min-h-[520px] overflow-hidden talkjs-chat-wrapper"
      />
    </div>
  );
}
