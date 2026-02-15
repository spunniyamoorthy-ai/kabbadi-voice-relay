require('dotenv').config(); 
const WebSocket = require('ws');
const Analytics = require('analytics-node');
const OpenAI = require('openai');

// --- CONFIGURATION ---
// 1. Environment Variables (Required for Cloud)
const SEGMENT_KEY = process.env.SEGMENT_WRITE_KEY || '61caoAh65ou6q3M7xHTDgJ2fI7oHTUre'; 
const OPENAI_KEY = process.env.OPENAI_API_KEY;

if (!OPENAI_KEY) {
    console.error("❌ ERROR: OPENAI_API_KEY is missing in Environment Variables.");
    process.exit(1);
}

const analytics = new Analytics(SEGMENT_KEY, { flushAt: 1 });
const openai = new OpenAI({ apiKey: OPENAI_KEY });

// 2. Dynamic Port (Crucial for Render)
const port = process.env.PORT || 8080;
const wss = new WebSocket.Server({ port: port });

console.log(`🤖 Kabbadi AI Agent running on port ${port}`);

wss.on('connection', (ws) => {
    console.log("📞 Call Connected!");

    let conversationHistory = [];
    let turnCount = 0;
    let silenceCount = 0;
    const MAX_TURNS = 3; 

    // Context Variables
    let customerName = "Valued Customer";
    let boughtItems = "Kabbadi Gear";
    let ignoredItem = "Speedster Lite";
    let userId = "user_123";
    let systemPrompt = "";

    async function generateAIResponse(userMessage) {
        try {
            const completion = await openai.chat.completions.create({
                messages: [
                    { role: "system", content: systemPrompt },
                    ...conversationHistory, 
                    { role: "user", content: userMessage }
                ],
                model: "gpt-4o-mini", // Using faster model for low latency
                max_tokens: 100
            });
            return completion.choices[0].message.content;
        } catch (e) {
            console.error("OpenAI Error:", e);
            return "I didn't quite catch that. Could you repeat?";
        }
    }

    ws.on('message', async (message) => {
        const msg = JSON.parse(message);

        // 1. SETUP
        if (msg.type === 'setup') {
            console.log("📝 Setup Received.");
            
            const params = msg.customParameters || {};
            customerName = params.userName || "Customer";
            boughtItems = params.boughtItems || "Raider Pro";
            ignoredItem = params.ignoredItems || "Speedster Lite";
            if(params.userId) userId = params.userId;

            systemPrompt = `
                You are 'Aditi', a Support Manager for Kabbadi Kicks.
                You are talking to ${customerName} who bought ${boughtItems} but IGNORED ${ignoredItem}.
                Goal: Politely find out why they didn't buy ${ignoredItem}.
                Tone: Warm, professional, concise (max 2 sentences).
            `;

            const greeting = `Namaste ${customerName}! Thanks for buying the ${boughtItems}. Quick question: I saw you looked at the ${ignoredItem} too. Was there a reason you decided against it?`;
            
            console.log(`👩 Aditi: ${greeting}`);
            conversationHistory.push({ role: "assistant", content: greeting });

            ws.send(JSON.stringify({
                type: "reply",
                text: greeting,
                voice: "Polly.Aditi", 
                endOfTurn: true 
            }));
        }

        // 2. PROMPT (User Spoke)
        if (msg.type === 'prompt') {
            const userSpeech = msg.input; 
            
            // Check for silence
            if (!userSpeech || (typeof userSpeech === 'string' && userSpeech.trim().length === 0)) {
                console.log("⚠️ Received empty input (Silence/Noise).");
                silenceCount++;
                if (silenceCount >= 2) {
                    const nudge = "I'm sorry, I'm having trouble hearing you. Could you say that again?";
                    ws.send(JSON.stringify({ type: "reply", text: nudge, voice: "Polly.Aditi", endOfTurn: true }));
                    silenceCount = 0;
                }
                return; 
            }

            silenceCount = 0; 
            console.log(`🗣️ You said: "${userSpeech}"`);
            conversationHistory.push({ role: "user", content: userSpeech });
            turnCount++;

            if (turnCount >= MAX_TURNS || userSpeech.toLowerCase().includes('bye')) {
                const closing = "Thanks for that feedback! We'll pass it to our design team. Have a great match!";
                
                ws.send(JSON.stringify({ type: "reply", text: closing, voice: "Polly.Aditi", endOfTurn: true }));

                console.log("🔄 Logging Feedback to Segment...");
                analytics.track({
                    userId: userId,
                    event: 'Feedback Collected',
                    properties: {
                        product_ignored: ignoredItem,
                        customer_feedback: userSpeech,
                        sentiment: 'Analyzed via Voice'
                    }
                });

                setTimeout(() => { ws.send(JSON.stringify({ type: "disconnect" })); }, 3000);
            } else {
                const aiReply = await generateAIResponse(userSpeech);
                console.log(`👩 Aditi: ${aiReply}`);
                conversationHistory.push({ role: "assistant", content: aiReply });
                ws.send(JSON.stringify({ type: "reply", text: aiReply, voice: "Polly.Aditi", endOfTurn: true }));
            }
        }
    });

    ws.on('close', () => { console.log("🔌 Call Ended."); });
});