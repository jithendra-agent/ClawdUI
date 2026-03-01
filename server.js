import Anthropic from "@anthropic-ai/sdk";
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import path from "path";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Serve static build in production
if (process.env.NODE_ENV === "production") {
  app.use(express.static(path.join(__dirname, "client", "dist")));
}

const client = new Anthropic();

const SYSTEM_PROMPT = `You are a UI generator. When the user describes something, you generate a SINGLE self-contained HTML file that implements it as a working interactive application.

RULES:
1. Always return a complete, valid HTML document with <!DOCTYPE html>
2. All CSS must be inline in a <style> tag in <head>
3. All JavaScript must be inline in a <script> tag before </body>
4. Use modern CSS (flexbox, grid, custom properties, animations)
5. Make it visually polished — use gradients, shadows, rounded corners, smooth transitions
6. Make it fully interactive and functional
7. Use a dark theme by default with vibrant accent colors
8. NEVER use external resources (no CDN links, no external images, no fonts from Google)
9. Use system fonts: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif
10. If the user asks for data visualization, use inline SVG or Canvas API
11. If the user asks for a game, make it playable with keyboard/mouse
12. Keep the design modern, clean, and professional
13. The app should fill the available viewport (use min-height: 100vh)
14. Return ONLY the HTML code. No markdown, no explanation, no backticks.

You are creative and talented. Make every UI beautiful and delightful to use.`;

// Streaming endpoint
app.post("/api/generate", async (req, res) => {
  const { prompt, conversationHistory = [] } = req.body;

  if (!prompt) {
    return res.status(400).json({ error: "Prompt is required" });
  }

  // Set up SSE
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  try {
    // Build messages from conversation history
    const messages = [
      ...conversationHistory,
      { role: "user", content: prompt },
    ];

    const stream = client.messages.stream({
      model: "claude-haiku-4-5",
      max_tokens: 8192,
      system: SYSTEM_PROMPT,
      messages,
    });

    let fullContent = "";

    for await (const event of stream) {
      if (
        event.type === "content_block_delta" &&
        event.delta.type === "text_delta"
      ) {
        fullContent += event.delta.text;
        res.write(
          `data: ${JSON.stringify({ type: "delta", text: event.delta.text })}\n\n`
        );
      }
    }

    const finalMessage = await stream.finalMessage();

    res.write(
      `data: ${JSON.stringify({
        type: "done",
        usage: {
          input_tokens: finalMessage.usage.input_tokens,
          output_tokens: finalMessage.usage.output_tokens,
        },
      })}\n\n`
    );
    res.end();
  } catch (error) {
    console.error("API Error:", error.message);
    res.write(
      `data: ${JSON.stringify({ type: "error", message: error.message })}\n\n`
    );
    res.end();
  }
});

// Catch-all for production SPA routing
if (process.env.NODE_ENV === "production") {
  app.get("*", (req, res) => {
    res.sendFile(path.join(__dirname, "client", "dist", "index.html"));
  });
}

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
