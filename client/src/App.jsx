import React, { useState, useRef, useEffect, useCallback } from "react";

// ── Styles ──────────────────────────────────────────────────────────
const styles = {
  app: {
    display: "flex",
    height: "100vh",
    background: "#0a0a0f",
    color: "#e0e0e0",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
  sidebar: {
    width: 300,
    minWidth: 300,
    background: "#111118",
    borderRight: "1px solid #1e1e2e",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  sidebarHeader: {
    padding: "20px 16px 12px",
    borderBottom: "1px solid #1e1e2e",
  },
  logo: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    marginBottom: 16,
  },
  logoIcon: {
    width: 32,
    height: 32,
    borderRadius: 8,
    background: "linear-gradient(135deg, #6366f1, #a855f7)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: 16,
    fontWeight: 700,
    color: "#fff",
  },
  logoText: {
    fontSize: 18,
    fontWeight: 700,
    background: "linear-gradient(135deg, #6366f1, #a855f7)",
    WebkitBackgroundClip: "text",
    WebkitTextFillColor: "transparent",
  },
  newChatBtn: {
    width: "100%",
    padding: "10px 14px",
    background: "linear-gradient(135deg, #6366f1, #7c3aed)",
    color: "#fff",
    border: "none",
    borderRadius: 8,
    fontSize: 14,
    fontWeight: 600,
    cursor: "pointer",
    transition: "all 0.2s",
  },
  chatList: {
    flex: 1,
    overflowY: "auto",
    padding: "8px",
  },
  chatItem: (active) => ({
    padding: "10px 12px",
    borderRadius: 8,
    cursor: "pointer",
    fontSize: 13,
    color: active ? "#fff" : "#888",
    background: active ? "#1e1e2e" : "transparent",
    marginBottom: 2,
    transition: "all 0.15s",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  }),
  main: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  messagesArea: {
    flex: 1,
    overflowY: "auto",
    padding: "20px 0",
  },
  messageRow: (isUser) => ({
    display: "flex",
    justifyContent: isUser ? "flex-end" : "flex-start",
    padding: "6px 24px",
    maxWidth: "100%",
  }),
  userBubble: {
    maxWidth: 600,
    padding: "12px 18px",
    background: "#6366f1",
    borderRadius: "18px 18px 4px 18px",
    color: "#fff",
    fontSize: 14,
    lineHeight: 1.5,
    wordBreak: "break-word",
  },
  aiResponse: {
    width: "100%",
    maxWidth: "calc(100% - 48px)",
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  previewContainer: {
    width: "100%",
    borderRadius: 12,
    overflow: "hidden",
    border: "1px solid #1e1e2e",
    background: "#111118",
    position: "relative",
  },
  previewToolbar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "8px 12px",
    background: "#161622",
    borderBottom: "1px solid #1e1e2e",
    fontSize: 12,
    color: "#666",
  },
  previewActions: {
    display: "flex",
    gap: 6,
  },
  toolbarBtn: {
    padding: "4px 10px",
    background: "#1e1e2e",
    border: "1px solid #2a2a3e",
    borderRadius: 6,
    color: "#aaa",
    fontSize: 11,
    cursor: "pointer",
    transition: "all 0.15s",
  },
  iframe: {
    width: "100%",
    height: 500,
    border: "none",
    background: "#fff",
  },
  inputArea: {
    padding: "16px 24px 20px",
    borderTop: "1px solid #1e1e2e",
    background: "#0d0d14",
  },
  inputWrapper: {
    display: "flex",
    alignItems: "flex-end",
    gap: 10,
    maxWidth: 900,
    margin: "0 auto",
    background: "#161622",
    borderRadius: 14,
    border: "1px solid #2a2a3e",
    padding: "4px 4px 4px 16px",
    transition: "border-color 0.2s",
  },
  textarea: {
    flex: 1,
    background: "transparent",
    border: "none",
    outline: "none",
    color: "#e0e0e0",
    fontSize: 14,
    lineHeight: 1.5,
    resize: "none",
    padding: "10px 0",
    fontFamily: "inherit",
    maxHeight: 150,
  },
  sendBtn: (active) => ({
    width: 40,
    height: 40,
    borderRadius: 10,
    border: "none",
    background: active
      ? "linear-gradient(135deg, #6366f1, #7c3aed)"
      : "#1e1e2e",
    color: active ? "#fff" : "#444",
    cursor: active ? "pointer" : "default",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    transition: "all 0.2s",
    flexShrink: 0,
  }),
  tokenBadge: {
    fontSize: 11,
    color: "#555",
    textAlign: "center",
    padding: "6px 0 0",
  },
  emptyState: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    padding: 40,
  },
  emptyTitle: {
    fontSize: 28,
    fontWeight: 700,
    background: "linear-gradient(135deg, #6366f1, #a855f7, #ec4899)",
    WebkitBackgroundClip: "text",
    WebkitTextFillColor: "transparent",
  },
  emptySubtitle: {
    fontSize: 15,
    color: "#666",
    textAlign: "center",
    maxWidth: 500,
    lineHeight: 1.6,
  },
  suggestions: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: 10,
    marginTop: 8,
    maxWidth: 600,
  },
  suggestionCard: {
    padding: "14px 16px",
    background: "#111118",
    border: "1px solid #1e1e2e",
    borderRadius: 12,
    cursor: "pointer",
    fontSize: 13,
    color: "#aaa",
    transition: "all 0.2s",
    lineHeight: 1.4,
  },
  loadingDots: {
    display: "flex",
    gap: 4,
    padding: "12px 16px",
  },
  dot: (i) => ({
    width: 8,
    height: 8,
    borderRadius: "50%",
    background: "#6366f1",
    animation: `pulse 1.4s ease-in-out ${i * 0.2}s infinite`,
  }),
};

// ── Keyframes (injected once) ───────────────────────────────────────
const injectKeyframes = () => {
  if (document.getElementById("app-keyframes")) return;
  const style = document.createElement("style");
  style.id = "app-keyframes";
  style.textContent = `
    @keyframes pulse {
      0%, 80%, 100% { opacity: 0.3; transform: scale(0.8); }
      40% { opacity: 1; transform: scale(1); }
    }
    textarea::placeholder { color: #555; }
    *::-webkit-scrollbar { width: 6px; }
    *::-webkit-scrollbar-track { background: transparent; }
    *::-webkit-scrollbar-thumb { background: #2a2a3e; border-radius: 3px; }
  `;
  document.head.appendChild(style);
};

// ── Sandboxed Preview Component ─────────────────────────────────────
function AppPreview({ html, onExpand }) {
  const iframeRef = useRef(null);
  const [iframeHeight, setIframeHeight] = useState(500);

  useEffect(() => {
    if (!iframeRef.current || !html) return;
    const doc = iframeRef.current.contentDocument;
    doc.open();
    doc.write(html);
    doc.close();

    // Auto-resize iframe to content
    const resize = () => {
      try {
        const h = doc.documentElement.scrollHeight;
        if (h > 100) setIframeHeight(Math.min(Math.max(h, 300), 700));
      } catch (e) {}
    };
    setTimeout(resize, 300);
    setTimeout(resize, 1000);
  }, [html]);

  return (
    <div style={styles.previewContainer}>
      <div style={styles.previewToolbar}>
        <span>Live Preview</span>
        <div style={styles.previewActions}>
          <button
            style={styles.toolbarBtn}
            onClick={onExpand}
            title="Open in new tab"
          >
            Expand
          </button>
          <button
            style={styles.toolbarBtn}
            onClick={() => {
              navigator.clipboard.writeText(html);
            }}
            title="Copy HTML"
          >
            Copy HTML
          </button>
        </div>
      </div>
      <iframe
        ref={iframeRef}
        style={{ ...styles.iframe, height: iframeHeight }}
        sandbox="allow-scripts allow-modals"
        title="Generated UI"
      />
    </div>
  );
}

// ── Loading Indicator ───────────────────────────────────────────────
function LoadingDots() {
  return (
    <div style={styles.loadingDots}>
      {[0, 1, 2].map((i) => (
        <div key={i} style={styles.dot(i)} />
      ))}
    </div>
  );
}

// ── Suggestions ─────────────────────────────────────────────────────
const SUGGESTIONS = [
  "Build a Pomodoro timer with sound effects and session tracking",
  "Create an interactive periodic table of elements",
  "Make a Kanban board with drag-and-drop columns",
  "Design a real-time crypto portfolio dashboard with charts",
];

// ── Main App ────────────────────────────────────────────────────────
export default function App() {
  const [chats, setChats] = useState([
    { id: 1, title: "New Chat", messages: [] },
  ]);
  const [activeChatId, setActiveChatId] = useState(1);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [totalTokens, setTotalTokens] = useState({ input: 0, output: 0 });
  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(injectKeyframes, []);

  const activeChat = chats.find((c) => c.id === activeChatId);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(scrollToBottom, [activeChat?.messages?.length, scrollToBottom]);

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height =
        Math.min(textareaRef.current.scrollHeight, 150) + "px";
    }
  }, [input]);

  const newChat = () => {
    const id = Date.now();
    setChats((prev) => [...prev, { id, title: "New Chat", messages: [] }]);
    setActiveChatId(id);
    setInput("");
  };

  const sendMessage = async (text) => {
    const prompt = text || input.trim();
    if (!prompt || isLoading) return;
    setInput("");

    // Add user message
    setChats((prev) =>
      prev.map((c) =>
        c.id === activeChatId
          ? {
              ...c,
              title:
                c.messages.length === 0
                  ? prompt.slice(0, 40) + (prompt.length > 40 ? "..." : "")
                  : c.title,
              messages: [...c.messages, { role: "user", content: prompt }],
            }
          : c
      )
    );

    setIsLoading(true);

    // Build conversation history for API (just user/assistant text pairs)
    const currentChat = chats.find((c) => c.id === activeChatId);
    const conversationHistory = (currentChat?.messages || []).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, conversationHistory }),
      });

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let htmlContent = "";

      // Add placeholder AI message
      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChatId
            ? {
                ...c,
                messages: [
                  ...c.messages,
                  { role: "assistant", content: "", loading: true },
                ],
              }
            : c
        )
      );

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value);
        const lines = chunk.split("\n");

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const data = JSON.parse(line.slice(6));

            if (data.type === "delta") {
              htmlContent += data.text;
              // Update the last AI message with streaming content
              setChats((prev) =>
                prev.map((c) =>
                  c.id === activeChatId
                    ? {
                        ...c,
                        messages: c.messages.map((m, i) =>
                          i === c.messages.length - 1
                            ? { ...m, content: htmlContent, loading: true }
                            : m
                        ),
                      }
                    : c
                )
              );
            } else if (data.type === "done") {
              setTotalTokens((prev) => ({
                input: prev.input + (data.usage?.input_tokens || 0),
                output: prev.output + (data.usage?.output_tokens || 0),
              }));
              // Mark loading complete
              setChats((prev) =>
                prev.map((c) =>
                  c.id === activeChatId
                    ? {
                        ...c,
                        messages: c.messages.map((m, i) =>
                          i === c.messages.length - 1
                            ? { ...m, loading: false }
                            : m
                        ),
                      }
                    : c
                )
              );
            } else if (data.type === "error") {
              setChats((prev) =>
                prev.map((c) =>
                  c.id === activeChatId
                    ? {
                        ...c,
                        messages: c.messages.map((m, i) =>
                          i === c.messages.length - 1
                            ? {
                                ...m,
                                content: `Error: ${data.message}`,
                                isError: true,
                                loading: false,
                              }
                            : m
                        ),
                      }
                    : c
                )
              );
            }
          } catch (e) {
            // Skip malformed JSON
          }
        }
      }
    } catch (err) {
      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChatId
            ? {
                ...c,
                messages: [
                  ...c.messages.slice(0, -1),
                  {
                    role: "assistant",
                    content: `Connection error: ${err.message}`,
                    isError: true,
                    loading: false,
                  },
                ],
              }
            : c
        )
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const expandPreview = (html) => {
    const win = window.open("", "_blank");
    win.document.write(html);
    win.document.close();
  };

  return (
    <div style={styles.app}>
      {/* Sidebar */}
      <div style={styles.sidebar}>
        <div style={styles.sidebarHeader}>
          <div style={styles.logo}>
            <div style={styles.logoIcon}>UI</div>
            <span style={styles.logoText}>Claude UI Studio</span>
          </div>
          <button
            style={styles.newChatBtn}
            onClick={newChat}
            onMouseOver={(e) => (e.target.style.opacity = 0.9)}
            onMouseOut={(e) => (e.target.style.opacity = 1)}
          >
            + New Generation
          </button>
        </div>
        <div style={styles.chatList}>
          {chats.map((chat) => (
            <div
              key={chat.id}
              style={styles.chatItem(chat.id === activeChatId)}
              onClick={() => setActiveChatId(chat.id)}
              onMouseOver={(e) => {
                if (chat.id !== activeChatId)
                  e.currentTarget.style.background = "#161622";
              }}
              onMouseOut={(e) => {
                if (chat.id !== activeChatId)
                  e.currentTarget.style.background = "transparent";
              }}
            >
              {chat.title}
            </div>
          ))}
        </div>
        <div style={{ padding: 12, borderTop: "1px solid #1e1e2e", fontSize: 11, color: "#444" }}>
          Tokens: {totalTokens.input.toLocaleString()} in / {totalTokens.output.toLocaleString()} out
        </div>
      </div>

      {/* Main Content */}
      <div style={styles.main}>
        {activeChat?.messages?.length === 0 ? (
          <div style={styles.emptyState}>
            <div style={styles.emptyTitle}>What would you like to build?</div>
            <div style={styles.emptySubtitle}>
              Describe any UI, app, game, or visualization and watch it come to
              life. Powered by Claude Haiku.
            </div>
            <div style={styles.suggestions}>
              {SUGGESTIONS.map((s, i) => (
                <div
                  key={i}
                  style={styles.suggestionCard}
                  onClick={() => sendMessage(s)}
                  onMouseOver={(e) => {
                    e.currentTarget.style.borderColor = "#6366f1";
                    e.currentTarget.style.color = "#ddd";
                  }}
                  onMouseOut={(e) => {
                    e.currentTarget.style.borderColor = "#1e1e2e";
                    e.currentTarget.style.color = "#aaa";
                  }}
                >
                  {s}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div style={styles.messagesArea}>
            {activeChat.messages.map((msg, i) => (
              <div key={i} style={styles.messageRow(msg.role === "user")}>
                {msg.role === "user" ? (
                  <div style={styles.userBubble}>{msg.content}</div>
                ) : (
                  <div style={styles.aiResponse}>
                    {msg.loading && !msg.content ? (
                      <LoadingDots />
                    ) : msg.isError ? (
                      <div
                        style={{
                          padding: "12px 16px",
                          background: "#2d1515",
                          border: "1px solid #5c2020",
                          borderRadius: 12,
                          color: "#f87171",
                          fontSize: 14,
                        }}
                      >
                        {msg.content}
                      </div>
                    ) : (
                      <AppPreview
                        html={msg.content}
                        onExpand={() => expandPreview(msg.content)}
                      />
                    )}
                  </div>
                )}
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>
        )}

        {/* Input */}
        <div style={styles.inputArea}>
          <div style={styles.inputWrapper}>
            <textarea
              ref={textareaRef}
              style={styles.textarea}
              placeholder="Describe the UI you want to build..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              disabled={isLoading}
            />
            <button
              style={styles.sendBtn(input.trim() && !isLoading)}
              onClick={() => sendMessage()}
              disabled={!input.trim() || isLoading}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="22" y1="2" x2="11" y2="13" />
                <polygon points="22 2 15 22 11 13 2 9 22 2" />
              </svg>
            </button>
          </div>
          <div style={styles.tokenBadge}>
            Claude Haiku 4.5 &middot; Responses render as live applications
          </div>
        </div>
      </div>
    </div>
  );
}
