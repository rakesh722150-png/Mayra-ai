const { GoogleGenAI, Modality } = require("@google/genai");

async function run() {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const session = await ai.live.connect({
    model: "gemini-2.0-flash-exp",
    config: { responseModalities: [Modality.AUDIO] },
    callbacks: {
      onmessage: () => console.log("onmessage"),
      onerror: (err) => console.log("onerror", err),
      onclose: () => console.log("onclose")
    }
  });

  try {
    session.sendRealtimeInput([
      { mimeType: "audio/pcm;rate=16000", data: Buffer.alloc(100).toString('base64') }
    ]);
    console.log("Sent with array");
  } catch (e) {
    console.log("Error array:", e.message);
  }

  try {
    session.sendRealtimeInput({
      audio: { mimeType: "audio/pcm;rate=16000", data: Buffer.alloc(100).toString('base64') }
    });
    console.log("Sent with LiveSendRealtimeInputParameters");
  } catch (e) {
    console.log("Error param:", e.message);
  }
}
run();
