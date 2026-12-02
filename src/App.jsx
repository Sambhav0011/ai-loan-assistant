import { useState, useEffect, useCallback } from "react";
import Login from "./Login";
import Register from "./Register";
import Documents from "./Documents";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "./App.css";

function App() {
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [token, setToken] = useState(localStorage.getItem("token"));
  const [showRegister, setShowRegister] = useState(false);
  const [activeView, setActiveView] = useState("chat");
  const [documentSource, setDocumentSource] = useState("shared");
  const handleLogin = (newToken) => {
    setToken(newToken);
  };

  const [sessionId, setSessionId] = useState(() => {
    let id = localStorage.getItem("loan-session-id");

    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("loan-session-id", id);
    }

    return id;
  });

  const handleLogout = useCallback(() => {
    localStorage.removeItem("token");
    const newSessionId = crypto.randomUUID();
    localStorage.setItem("loan-session-id", newSessionId);
    setSessionId(newSessionId);
    setMessages([]);
    setToken(null);
    setActiveView("chat");
  }, []);

  useEffect(() => {
    const loadChatHistory = async () => {
      try {
        const response = await fetch(
          `http://localhost:5000/api/chat/session/${sessionId}`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        );

        if (response.status === 404) {
          // New session — no database history yet
          return;
        }

        if (!response.ok) {
          console.error("Failed to load chat history");
          return;
        }

        const data = await response.json();

        setMessages(
          data.messages.map((message) => ({
            role: message.role,
            content: message.content,
          })),
        );
      } catch (error) {
        console.error("Load chat history error:", error);
      }
    };

    if (token && sessionId) {
      loadChatHistory();
    }
  }, [token, sessionId]);

  const sendMessage = async () => {
    if (!message.trim() || loading) {
      return;
    }

    const userMessage = {
      role: "user",
      content: message,
    };

    // Create updated conversation
    const updatedMessages = [...messages, userMessage];

    // Update UI immediately
    setMessages(updatedMessages);

    setMessage("");
    setLoading(true);

    try {
      const token = localStorage.getItem("token");
      const response = await fetch("http://localhost:5000/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sessionId: sessionId,
          messages: updatedMessages,
          source: documentSource,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Something went wrong");
      }

      setMessages([
        ...updatedMessages,
        {
          role: "assistant",
          content: data.reply,
        },
      ]);
    } catch (error) {
      console.error(error);

      setMessages([
        ...updatedMessages,
        {
          role: "assistant",
          content: "Sorry, something went wrong.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  };
  const clearChat = async () => {
    try {
      const token = localStorage.getItem("token");

      const response = await fetch(
        `http://localhost:5000/api/chat/session/${sessionId}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      if (!response.ok && response.status !== 404) {
        throw new Error("Failed to clear chat");
      }

      // Clear messages from UI
      setMessages([]);

      // Create a completely new chat session ID
      const newSessionId = crypto.randomUUID();

      // Save it in localStorage
      localStorage.setItem("loan-session-id", newSessionId);

      // Update React state
      setSessionId(newSessionId);
    } catch (error) {
      console.error("Failed to clear chat:", error);
    }
  };
  if (!token) {
    if (showRegister) {
      return <Register onSwitchToLogin={() => setShowRegister(false)} />;
    }

    return (
      <Login
        onLogin={handleLogin}
        onSwitchToRegister={() => setShowRegister(true)}
      />
    );
  }

  return (
    <div className="app">
      <div className="chat-container">
        <header className="header">
          <div className="header-info">
            <h1>AI Loan Assistant</h1>

            <p>Ask questions about loans, eligibility and documentation.</p>
          </div>

          <div className="header-actions">
            <button className="logout-btn" onClick={handleLogout}>
              Logout
            </button>

            <button
              className="clear-btn"
              onClick={clearChat}
              title="Clear Chat"
            >
              🧹
            </button>
          </div>
        </header>

        <nav className="app-nav" aria-label="Assistant views">
          <button
            id="chat-tab"
            className={
              activeView === "chat" ? "app-nav-tab active" : "app-nav-tab"
            }
            type="button"
            aria-pressed={activeView === "chat"}
            onClick={() => setActiveView("chat")}
          >
            Chat
          </button>
          <button
            id="documents-tab"
            className={
              activeView === "documents" ? "app-nav-tab active" : "app-nav-tab"
            }
            type="button"
            aria-pressed={activeView === "documents"}
            onClick={() => setActiveView("documents")}
          >
            My Documents
          </button>
        </nav>

        <main
          className={
            activeView === "chat" ? "messages" : "messages chat-panel-hidden"
          }
          id="chat-panel"
        >
          {messages.length === 0 && (
            <div className="welcome">
              <h2>How can I help you?</h2>

              <p>Try asking:</p>

              <div className="suggestions">
                <button
                  onClick={() =>
                    setMessage("What documents are required for a home loan?")
                  }
                >
                  Home loan documents
                </button>

                <button
                  onClick={() =>
                    setMessage("What is EMI and how does it work?")
                  }
                >
                  Explain EMI
                </button>

                <button
                  onClick={() =>
                    setMessage(
                      "What is the difference between secured and unsecured loans?",
                    )
                  }
                >
                  Loan types
                </button>
              </div>
            </div>
          )}

          {messages.map((msg, index) => (
            <div className={`message ${msg.role}`} key={index}>
              <div className="message-label">
                {msg.role === "user" ? "You" : "AI Loan Assistant"}
              </div>

              <div className="message-content">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {msg.content}
                </ReactMarkdown>
              </div>
            </div>
          ))}

          {loading && (
            <div className="message assistant">
              <div className="message-label">AI Loan Assistant</div>

              <div className="message-content typing">
                <span></span>
                <span></span>
                <span></span>
              </div>
            </div>
          )}
        </main>

        <div
          className={
            activeView === "chat"
              ? "chat-composer"
              : "chat-composer chat-panel-hidden"
          }
        >
          <div className="chat-source-control">
            <label htmlFor="document-source">Search sources</label>
            <select
              id="document-source"
              value={documentSource}
              onChange={(event) => setDocumentSource(event.target.value)}
            >
              <option value="shared">Shared Demo Policy</option>
              <option value="private">My Uploaded Documents</option>
              <option value="all">All Available Documents</option>
            </select>
          </div>

          <div className="input-area">
            <textarea
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask something about loans..."
              rows="2"
            />

            <button onClick={sendMessage} disabled={loading || !message.trim()}>
              {loading ? "Thinking..." : "Send"}
            </button>
          </div>
        </div>

        <Documents
          active={activeView === "documents"}
          token={token}
          onUnauthorized={handleLogout}
        />
      </div>
    </div>
  );
}

export default App;
