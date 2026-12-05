import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const apiKey = process.env.GEMINI_API_KEY?.trim() || '';

let decisionsAi: GoogleGenAI | null = null;
let liveAi: GoogleGenAI | null = null;

if (apiKey) {
  decisionsAi = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  liveAi = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const app = express();
app.use(express.json({ limit: '1mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, aiConfigured: Boolean(apiKey) });
});

// Calibrated ERP Triage & Risk Decision Endpoint (gemini-decision-1)
app.post('/api/erp/decision', async (req, res) => {
  if (!apiKey || !decisionsAi) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  const body = req.body as {
    kind?: string;
    record?: Record<string, unknown>;
    context?: Record<string, unknown>;
  };

  if (!body || !body.record || typeof body.record !== 'object') {
    res.status(400).json({ error: 'Valid ERP record payload is required.' });
    return;
  }

  const kind = typeof body.kind === 'string' ? body.kind : 'transaction';
  const rubricLevels = [
    'Low risk: routine compliant record with full payment and adequate stock',
    'Moderate risk: partial payment balance or elevated unit cost variance',
    'Elevated risk: inventory shortage, wastage/damage event, or extended credit exposure',
    'Critical risk: severe raw material deficit, large unpaid exposure, or major loss event',
  ];

  try {
    const result = await decisionsAi.decisions.create({
      model: 'gemini-decision-1',
      input: [
        { type: 'text', text: `ERP Entity Type: ${kind}\n` },
        { type: 'text', text: `Record: ${JSON.stringify(body.record)}\n` },
        { type: 'text', text: `Context: ${JSON.stringify(body.context ?? {})}` },
      ],
      questions: {
        approval_required: {
          type: 'noul',
          instructions:
            'Should this ERP record require supervisor or finance manager approval before final posting?',
          criteria: {
            true_description:
              'High amount, unpaid balance, material shortage, damage, wastage, or unusual price variance warrants review.',
            false_description:
              'Routine, fully paid, adequately stocked, low-value operational record.',
          },
        },
        routing_priority: {
          type: 'choice',
          instructions: 'Which ERP workflow team should handle or review this record?',
          criteria: {
            auto_post: 'Routine compliant transaction or order ready for standard posting.',
            finance_review: 'Requires payment verification, credit approval, or expense audit.',
            inventory_audit: 'Stock discrepancy, damage, wastage, or material shortage check needed.',
            executive_escalation: 'High-value or high-risk anomaly requiring management sign-off.',
          },
        },
        operational_risk: {
          type: 'score',
          instructions: 'Rate the operational and financial risk level of this ERP record.',
          criteria: rubricLevels,
        },
      },
    });

    if (!result.answers) {
      res.status(400).json({
        error: 'Decision evaluation returned no answers.',
        promptFeedback: result.prompt_feedback ?? null,
      });
      return;
    }

    const { approval_required, routing_priority, operational_risk } = result.answers;

    res.json({
      model: 'gemini-decision-1',
      approvalRequired:
        approval_required?.type === 'noul'
          ? {
              probability: approval_required.noul,
              confidence: approval_required.confidence,
              recommended: approval_required.noul >= 0.5,
            }
          : null,
      routingPriority:
        routing_priority?.type === 'choice'
          ? {
              choice: routing_priority.choice,
              confidence: routing_priority.confidence,
              probabilities: routing_priority.probabilities,
            }
          : null,
      operationalRisk:
        operational_risk?.type === 'score'
          ? {
              score: operational_risk.score,
              maxScore: rubricLevels.length - 1,
              normalized: operational_risk.score / (rubricLevels.length - 1),
              confidence: operational_risk.confidence,
              legend: operational_risk.legend,
            }
          : null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Decision API request failed.';
    res.status(502).json({ error: message });
  }
});

async function startServer() {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const host = request.headers.host || 'localhost';
    const url = new URL(request.url || '/', `http://${host}`);
    if (url.pathname === '/api/live-translate') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (clientWs: WebSocket, request) => {
    const host = request.headers.host || 'localhost';
    const url = new URL(request.url || '/', `http://${host}`);
    const rawTarget = url.searchParams.get('targetLang') || 'bn';
    const targetLanguageCode = /^[a-z]{2}(-[A-Z]{2})?$/.test(rawTarget) ? rawTarget : 'bn';

    if (!apiKey || !liveAi) {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            error: 'GEMINI_API_KEY is not configured on the server.',
          })
        );
      }
      clientWs.close(1011, 'GEMINI_API_KEY not configured');
      return;
    }

    let closed = false;
    const sessionPromise = liveAi.live
      .connect({
        model: 'gemini-4-live-translate',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          translationConfig: {
            targetLanguageCode,
            echoTargetLanguage: false,
          },
        },
        callbacks: {
          onopen: () => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ ready: true, targetLanguageCode }));
            }
          },
          onmessage: (message: LiveServerMessage) => {
            if (closed || clientWs.readyState !== WebSocket.OPEN) return;
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ inputTranscript: content.inputTranscription.text })
              );
            }
            if (content?.outputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ outputTranscript: content.outputTranscription.text })
              );
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ audio: part.inlineData.data }));
              }
            }
            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ interrupted: true }));
            }
          },
          onerror: (err: unknown) => {
            if (clientWs.readyState === WebSocket.OPEN) {
              const msg = err instanceof Error ? err.message : 'Live translation session error.';
              clientWs.send(JSON.stringify({ error: msg }));
            }
          },
          onclose: () => {
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.close();
            }
          },
        },
      })
      .catch((err: unknown) => {
        if (clientWs.readyState === WebSocket.OPEN) {
          const msg = err instanceof Error ? err.message : 'Failed to connect Gemini Live Translate.';
          clientWs.send(JSON.stringify({ error: msg }));
          clientWs.close(1011, 'Live connection failed');
        }
        return null;
      });

    clientWs.on('message', (data) => {
      try {
        const parsed = JSON.parse(data.toString()) as { audio?: string };
        if (typeof parsed.audio === 'string' && parsed.audio.length > 0) {
          void sessionPromise.then((session) => {
            if (session && !closed) {
              session.sendRealtimeInput({
                audio: { data: parsed.audio!, mimeType: 'audio/pcm;rate=16000' },
              });
            }
          });
        }
      } catch {
        // ignore malformed frames
      }
    });

    clientWs.on('close', () => {
      closed = true;
      void sessionPromise.then((session) => {
        try {
          session?.close();
        } catch {
          // ignore close errors
        }
      });
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Inventory & Manufacturing ERP server listening on port ${PORT}`);
  });
}

void startServer();
