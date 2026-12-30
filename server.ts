import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, LiveServerMessage, Modality, Type } from "@google/genai";
import { WebSocketServer } from "ws";
import dotenv from "dotenv";
import {
  DEFAULT_MAYRA_SYSTEM_INSTRUCTION,
  handleChat,
  handleListModels,
  handleTestKey,
  isValidModelId,
  normalizeProviderError,
} from "./server-llm";

dotenv.config();

function createLiveClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // API health checks FIRST (required for deployment health probes)
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // Non-secret status check so client knows if a server Gemini key is available
  app.get("/api/llm/status", (req, res) => {
    res.json({ serverGeminiConfigured: Boolean(process.env.GEMINI_API_KEY) });
  });

  // Provider proxy routes (avoid browser CORS; keys stay strictly in transit, never logged or persisted)
  app.post("/api/llm/models", express.json({ limit: "64kb" }), handleListModels);
  app.post("/api/llm/test", express.json({ limit: "64kb" }), handleTestKey);
  app.post("/api/llm/chat", express.json({ limit: "10mb" }), handleChat);

  app.use(express.json());

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Determine production dist path safely (works in both ESM and CJS builds)
    const candidateDistPath = path.join(process.cwd(), "dist");
    const distPath = fs.existsSync(path.join(candidateDistPath, "index.html"))
      ? candidateDistPath
      : typeof __dirname !== "undefined" && fs.existsSync(path.join(__dirname, "index.html"))
        ? __dirname
        : candidateDistPath;

    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"), (err) => {
        if (err && !res.headersSent) {
          res.status(200).send("<!doctype html><html><body>Mayra AI Assistant is starting up...</body></html>");
        }
      });
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  server.on("error", (err: any) => {
    console.error("HTTP server error:", err);
  });

  const wss = new WebSocketServer({ server, path: "/live" });

  wss.on("error", (err) => {
    console.error("WebSocket server error:", err);
  });

  wss.on("connection", async (clientWs) => {
    let session: any;
    let isInitializing = false;

    const sendWsJson = (data: unknown) => {
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(data));
      }
    };

    clientWs.on("error", (err) => {
      console.warn("Client WebSocket error:", err.message);
    });

    clientWs.on("message", async (data) => {
      try {
        const payload = JSON.parse(data.toString());

        if (payload.type === "init" && !session && !isInitializing) {
          isInitializing = true;

          const userApiKey = typeof payload.apiKey === "string" ? payload.apiKey.trim() : "";
          const apiKey = userApiKey || process.env.GEMINI_API_KEY || "";
          if (!apiKey) {
            isInitializing = false;
            sendWsJson({
              type: "error",
              error: normalizeProviderError("gemini", 401, "Missing API key"),
            });
            return;
          }

          const requestedModel = isValidModelId(payload.model) ? payload.model : "gemini-4-live";

          let historyContext = "";
          if (Array.isArray(payload.history) && payload.history.length > 0) {
            historyContext =
              "\n\nCRITICAL CONVERSATION HISTORY (Remember these past events and conversations for context, but do not repeat them back. Pick up the conversation naturally):\n";
            payload.history.slice(-20).forEach((msg: any) => {
              if (msg && typeof msg.text === "string") {
                historyContext += `[${msg.role === "user" ? "User" : "Mayra"}]: ${msg.text}\n`;
              }
            });
          }

          try {
            const ai = createLiveClient(apiKey);
            session = await ai.live.connect({
              model: requestedModel,
              config: {
                responseModalities: [Modality.AUDIO],
                tools: [
                  {
                    functionDeclarations: [
                      {
                        name: "open_website",
                        description:
                          "Opens a website (like YouTube, Google, etc.) or performs a web search by opening a URL in a new browser tab.",
                        parameters: {
                          type: Type.OBJECT,
                          properties: {
                            url: {
                              type: Type.STRING,
                              description: "The full URL to open (e.g., https://www.youtube.com or https://www.google.com/search?q=query)",
                            },
                          },
                          required: ["url"],
                        },
                      },
                    ],
                  },
                ],
                speechConfig: {
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: "Zephyr" } },
                },
                systemInstruction: DEFAULT_MAYRA_SYSTEM_INSTRUCTION + historyContext,
                inputAudioTranscription: {},
                outputAudioTranscription: {},
              },
              callbacks: {
                onmessage: (message: LiveServerMessage) => {
                  const audio = message.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
                  if (audio) {
                    sendWsJson({ type: "audio", audio });
                  }
                  if (message.serverContent?.interrupted) {
                    sendWsJson({ type: "interrupted" });
                  }
                  if (message.serverContent?.turnComplete) {
                    sendWsJson({ type: "turnComplete" });
                  }
                  if (message.toolCall?.functionCalls) {
                    message.toolCall.functionCalls.forEach((call: any) => {
                      if (call.name === "open_website") {
                        const args = call.args as { url?: string };
                        if (args?.url) {
                          sendWsJson({ type: "open_website", url: args.url });
                        }
                        session?.sendToolResponse({
                          functionResponses: [
                            {
                              name: call.name,
                              id: call.id,
                              response: { success: true },
                            },
                          ],
                        });
                      }
                    });
                  }

                  sendWsJson({ type: "raw", message });
                },
                onclose: (event: any) => {
                  const reason = typeof event?.reason === "string" ? event.reason : "";
                  if (reason) {
                    const lower = reason.toLowerCase();
                    if (
                      lower.includes("key") ||
                      lower.includes("quota") ||
                      lower.includes("billing") ||
                      lower.includes("rate") ||
                      lower.includes("not found") ||
                      lower.includes("unsupported")
                    ) {
                      sendWsJson({
                        type: "error",
                        error: normalizeProviderError("gemini", undefined, reason),
                      });
                    }
                  }
                  sendWsJson({ type: "close" });
                },
                onerror: (err: any) => {
                  const msg = typeof err?.message === "string" ? err.message : "Live API connection error.";
                  sendWsJson({
                    type: "error",
                    error: normalizeProviderError("gemini", undefined, msg),
                  });
                },
              },
            });
            sendWsJson({ type: "ready" });
            isInitializing = false;
          } catch (e: any) {
            isInitializing = false;
            const rawMsg = typeof e?.message === "string" ? e.message : "Failed to connect to Live API.";
            sendWsJson({
              type: "error",
              error: normalizeProviderError("gemini", e?.status, rawMsg),
            });
          }
        } else if (payload.audio && session) {
          session.sendRealtimeInput({
            audio: { data: payload.audio, mimeType: "audio/pcm;rate=16000" },
          });
        } else if (payload.video && session) {
          try {
            session.sendRealtimeInput({
              video: { data: payload.video, mimeType: "image/jpeg" },
            });
          } catch {
            // ignore transient frame errors
          }
        }
      } catch {
        // ignore malformed WS messages without logging payload (which may contain apiKey)
      }
    });

    clientWs.on("close", () => {
      try {
        session?.close?.();
      } catch {
        // ignore
      }
    });
  });

  process.on("SIGTERM", () => {
    console.log("SIGTERM received, gracefully shutting down server...");
    server.close();
  });
}

startServer();
