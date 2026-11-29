import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Modality, ThinkingLevel, Type } from '@google/genai';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

try {
  process.loadEnvFile('.env');
} catch {
  // Optional .env file when variables are already provided by the host environment.
}

const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'iamapet';
if (!getApps().length) {
  initializeApp({ projectId });
}

interface AuthedRequest extends Request {
  user?: DecodedIdToken;
}

const app = express();
app.use(express.json({ limit: '12mb' }));

/**
 * Verifies the Firebase ID token from Authorization: Bearer <token> when present.
 * Allows unauthenticated requests only if `required` is false.
 */
function verifyFirebaseToken(required: boolean) {
  return async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      if (required) {
        res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
        return;
      }
      next();
      return;
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      if (required) {
        res.status(401).json({ error: 'Empty authentication token.' });
        return;
      }
      next();
      return;
    }

    try {
      req.user = await getAuth().verifyIdToken(token);
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired Firebase session. Please sign in again.' });
    }
  };
}

function getGeminiKey(): string {
  return (process.env.GEMINI_API_KEY || process.env.Gemini_api || '').trim();
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    firebaseProjectId: projectId,
    geminiConfigured: Boolean(getGeminiKey()),
    geminiModel: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
    mapsConfigured: Boolean(process.env.GOOGLE_MAPS_API_KEY),
  });
});

app.get('/api/bootstrap', verifyFirebaseToken(false), async (_req: AuthedRequest, res: Response) => {
  try {
    const db = getFirestore();
    const fetchCol = async (name: string, max = 30): Promise<Array<Record<string, unknown>>> => {
      const snap = await db.collection(name).limit(max).get();
      return snap.docs
        .map((d): Record<string, unknown> => ({ id: d.id, ...(d.data() as Record<string, unknown>) }))
        .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
    };

    const [cases, posts, stories, notifications, adoptions, careEvents] = await Promise.all([
      fetchCol('cases', 40),
      fetchCol('posts', 30),
      fetchCol('stories', 20),
      fetchCol('notifications', 30),
      fetchCol('adoptions', 30),
      fetchCol('careEvents', 30),
    ]);

    res.json({ cases, posts, stories, notifications, adoptions, careEvents });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to load server data',
    });
  }
});

app.post('/api/cases', verifyFirebaseToken(false), async (req: AuthedRequest, res: Response) => {
  try {
    const db = getFirestore();
    const { species, description, area, lat, lng, photo, assessment, reporterName } = req.body as {
      species?: string;
      description?: string;
      area?: string;
      lat?: number;
      lng?: number;
      photo?: string;
      assessment?: Record<string, unknown>;
      reporterName?: string;
    };
    if (!area?.trim()) {
      res.status(400).json({ error: 'Approximate location is required.' });
      return;
    }
    const now = Date.now();
    const uid = req.user?.uid || 'local-tester';
    const name = String(reporterName || req.user?.name || 'Local Rescuer').slice(0, 80);
    const docData = {
      reporterId: uid,
      reporterName: name,
      species: String(species || 'Animal').slice(0, 60),
      description: String(description || '').slice(0, 2000),
      area: area.trim().slice(0, 200),
      ...(typeof lat === 'number' ? { lat } : {}),
      ...(typeof lng === 'number' ? { lng } : {}),
      status: 'Reported',
      urgency:
        typeof assessment?.urgency === 'string' ? assessment.urgency : 'needs_review',
      createdAt: 'Just now',
      createdAtMs: now,
      ...(photo ? { photo } : {}),
      ...(assessment ? { assessment } : {}),
      history: [
        {
          status: 'Reported',
          byName: name,
          byUid: uid,
          note: 'Rescue report submitted',
          atMs: now,
        },
      ],
    };
    const ref = await db.collection('cases').add(docData);
    res.json({ id: ref.id, rescueCase: { id: ref.id, ...docData } });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to create rescue case',
    });
  }
});

app.patch('/api/cases/:id/status', verifyFirebaseToken(false), async (req: AuthedRequest, res: Response) => {
  try {
    const db = getFirestore();
    const { status, byName } = req.body as { status?: string; byName?: string };
    const valid = ['Reported', 'Accepted', 'In transit', 'Under care', 'Resolved'];
    if (!status || !valid.includes(status)) {
      res.status(400).json({ error: 'Invalid case status.' });
      return;
    }
    const docRef = db.collection('cases').doc(req.params.id);
    const snap = await docRef.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    const existing = snap.data() as { history?: Array<Record<string, unknown>> };
    const now = Date.now();
    const actor = String(byName || req.user?.name || 'Local Responder').slice(0, 80);
    const uid = req.user?.uid || 'local-tester';
    const nextHistory = [
      ...(Array.isArray(existing.history) ? existing.history : []),
      {
        status,
        byName: actor,
        byUid: uid,
        note: `Status updated to ${status}`,
        atMs: now,
      },
    ];
    await docRef.update({
      status,
      assignedTo: actor,
      history: nextHistory,
    });
    res.json({ ok: true, status, assignedTo: actor, history: nextHistory });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to update case status',
    });
  }
});

app.get('/api/stories', verifyFirebaseToken(true), async (req: AuthedRequest, res: Response) => {
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/stories?pageSize=20`;
    const resp = await fetch(url, {
      headers: { Authorization: req.headers.authorization || '' },
    });
    if (!resp.ok) {
      res.status(resp.status).json({ stories: [] });
      return;
    }
    const data = (await resp.json()) as { documents?: Array<{ name: string; fields?: Record<string, any> }> };
    const stories = (data.documents || []).map((doc) => {
      const f = doc.fields || {};
      const val = (k: string) => f[k]?.stringValue ?? (f[k]?.integerValue ? Number(f[k].integerValue) : '');
      return {
        id: doc.name.split('/').pop(),
        title: val('title'),
        author: val('author'),
        tag: val('tag'),
        location: val('location'),
        image: val('image'),
        caption: val('caption'),
        ctaLabel: val('ctaLabel'),
        ctaPage: val('ctaPage'),
        createdAtMs: val('createdAtMs'),
      };
    });
    res.json({ stories });
  } catch {
    res.status(502).json({ stories: [] });
  }
});

app.get('/api/notifications', verifyFirebaseToken(true), async (req: AuthedRequest, res: Response) => {
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/notifications?pageSize=30`;
    const resp = await fetch(url, {
      headers: { Authorization: req.headers.authorization || '' },
    });
    if (!resp.ok) {
      res.status(resp.status).json({ notifications: [] });
      return;
    }
    const data = (await resp.json()) as { documents?: Array<{ name: string; fields?: Record<string, any> }> };
    const notifications = (data.documents || []).map((doc) => {
      const f = doc.fields || {};
      const val = (k: string) => f[k]?.stringValue ?? (f[k]?.integerValue ? Number(f[k].integerValue) : '');
      return {
        id: doc.name.split('/').pop(),
        title: val('title'),
        body: val('body'),
        category: val('category'),
        targetPage: val('targetPage'),
        timeLabel: val('timeLabel'),
        createdAtMs: val('createdAtMs'),
      };
    });
    res.json({ notifications });
  } catch {
    res.status(502).json({ notifications: [] });
  }
});

app.post('/api/analyze', verifyFirebaseToken(false), async (req: AuthedRequest, res: Response) => {
  const { image, description, species } = req.body as {
    image?: string;
    description?: string;
    species?: string;
  };

  if (!image || !/^data:image\/(png|jpeg|webp);base64,/.test(image)) {
    res.status(400).json({ error: 'A PNG, JPEG, or WebP image is required.' });
    return;
  }

  const apiKey = getGeminiKey();
  if (!apiKey) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  try {
    const match = image.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
    if (!match) {
      throw new Error('Invalid image payload');
    }

    const mimeType = match[1] as 'image/png' | 'image/jpeg' | 'image/webp';
    const base64Data = match[2];
    const model = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
    const userNote = String(description || '').slice(0, 1000);
    const userSpecies = String(species || 'Unknown').slice(0, 60);

    const ai = new GoogleGenAI({ apiKey });
    const betaAi = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });

    // Step 1: Calibrated multimodal triage via Gemini Decisions API (gemini-decision-1)
    // Combines all 3 question types (noul, choice, score) in a single forward pass.
    let decisionUrgency: 'urgent' | 'needs_review' | 'routine' = 'needs_review';
    let decisionConfidence: number | undefined;
    let distressProbability: number | undefined;
    let careRoute: string | undefined;
    let severityScore: number | undefined;

    try {
      const decision = await withTimeout(
        betaAi.decisions.create({
          model: 'gemini-decision-1',
          input: [
            { type: 'image', data: base64Data, mime_type: mimeType },
            {
              type: 'text',
              text: `Species: ${userSpecies}. Reporter note: ${userNote || 'None provided.'}`,
            },
          ],
          questions: {
            has_distress: {
              type: 'noul',
              instructions: 'Is the animal visibly injured, bleeding, collapsed, or in acute distress?',
            },
            urgency: {
              type: 'choice',
              instructions: 'Select the safest conservative rescue urgency level.',
              criteria: {
                urgent: 'Visible severe injury, active bleeding, inability to stand, or immediate traffic danger.',
                needs_review: 'Unclear condition, mild injury, or stray animal needing volunteer assessment.',
                routine: 'Animal appears alert, healthy, and in no immediate physical danger.',
                other: 'Not an animal photo or image is unreadable.',
              },
            },
            care_route: {
              type: 'choice',
              instructions: 'Choose the most appropriate next responder route for this animal.',
              criteria: {
                emergency_vet: 'Needs immediate veterinary clinic stabilization or trauma care.',
                ngo_rescue: 'Needs local animal rescue NGO pickup, shelter intake, or volunteer field assessment.',
                community_care: 'Appears stable and can be supported with safe hydration, food, or monitoring.',
                other: 'Unclear or not an animal.',
              },
            },
            severity: {
              type: 'score',
              instructions: 'Rate overall physical risk and urgency on the ordered 3-level rubric.',
              criteria: [
                'Low: alert, mobile, no visible injury or immediate hazard.',
                'Moderate: mild limp, skin/coat issue, dehydrated, or uncertain condition needing volunteer review.',
                'High: visible wound, bleeding, collapse, severe distress, or immediate road/traffic danger.',
              ],
            },
          },
        }),
        8000,
        'Decisions API'
      );

      const urgencyAnswer = decision.answers?.urgency as
        | { choice?: string; confidence?: number }
        | undefined;
      const distressAnswer = decision.answers?.has_distress as
        | { noul?: number; confidence?: number }
        | undefined;
      const routeAnswer = decision.answers?.care_route as
        | { choice?: string; confidence?: number }
        | undefined;
      const severityAnswer = decision.answers?.severity as
        | { score?: number; confidence?: number }
        | undefined;

      if (typeof urgencyAnswer?.confidence === 'number') {
        decisionConfidence = urgencyAnswer.confidence;
      }
      if (typeof distressAnswer?.noul === 'number') {
        distressProbability = distressAnswer.noul;
      }
      if (
        typeof routeAnswer?.choice === 'string' &&
        ['emergency_vet', 'ngo_rescue', 'community_care'].includes(routeAnswer.choice)
      ) {
        careRoute = routeAnswer.choice;
      }
      if (typeof severityAnswer?.score === 'number') {
        severityScore = Math.max(0, Math.min(100, Math.round((severityAnswer.score / 2) * 100)));
      }

      // Per Geminiguide.md: escalate low-certainty or high-distress cases conservatively.
      if (
        urgencyAnswer?.choice === 'urgent' ||
        (typeof distressProbability === 'number' && distressProbability > 0.65) ||
        (typeof severityScore === 'number' && severityScore >= 75)
      ) {
        decisionUrgency = 'urgent';
      } else if (
        urgencyAnswer?.choice === 'routine' &&
        (decisionConfidence ?? 0) >= 0.75 &&
        (distressProbability ?? 0) < 0.35 &&
        (severityScore ?? 0) < 40
      ) {
        decisionUrgency = 'routine';
      } else {
        decisionUrgency = 'needs_review';
      }
    } catch {
      // If Decisions API is unavailable on the key/model tier, Hydrogen still produces structured triage.
    }

    const escalatedToHuman =
      decisionUrgency === 'urgent' ||
      (typeof decisionConfidence === 'number' && decisionConfidence < 0.75) ||
      (typeof severityScore === 'number' && severityScore >= 65);

    // Step 2: Multi-model structured animal voice & safe guidance.
    // Escalate urgent or low-confidence cases to gemini-4-neon first; keep gemini-4-hydrogen first for fast path.
    const preferNeon =
      decisionUrgency === 'urgent' ||
      (typeof decisionConfidence === 'number' && decisionConfidence < 0.75);

    const prompt = [
      'You are giving a voice to an animal in an animal rescue reporting app.',
      'Write animalVoice as 2 to 4 warm, gentle first-person sentences as the animal talking directly to the kind rescuer ("Hi friend...", "I am...").',
      'Base animalVoice and observations ONLY on visually observable details and user-reported information.',
      'Never diagnose medical conditions, prescribe medicine, or claim rescue has been dispatched.',
      `Decisions triage signal: urgency=${decisionUrgency}${careRoute ? `, care_route=${careRoute}` : ''}${typeof severityScore === 'number' ? `, severity=${severityScore}/100` : ''}.`,
      `Species selected: ${userSpecies}.`,
      `User notes: ${userNote || 'None provided'}.`,
    ].join(' ');

    const modelCandidates = Array.from(
      new Set(
        preferNeon
          ? ['gemini-4-neon', model, 'gemini-4-hydrogen', 'gemini-3.5-flash-lite']
          : [model, 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.5-flash']
      )
    );

    let text = '';
    let usedModel = model;
    let lastModelErr: unknown = null;

    for (const candidate of modelCandidates) {
      try {
        const result = await withTimeout(
          ai.models.generateContent({
            model: candidate,
            contents: [
              { inlineData: { mimeType, data: base64Data } },
              prompt,
            ],
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  species: { type: Type.STRING },
                  animalVoice: { type: Type.STRING },
                  observations: { type: Type.ARRAY, items: { type: Type.STRING } },
                  urgency: { type: Type.STRING, enum: ['urgent', 'needs_review', 'routine'] },
                  guidance: { type: Type.ARRAY, items: { type: Type.STRING } },
                  questions: { type: Type.ARRAY, items: { type: Type.STRING } },
                  disclaimer: { type: Type.STRING },
                },
                required: [
                  'species',
                  'animalVoice',
                  'observations',
                  'urgency',
                  'guidance',
                  'questions',
                  'disclaimer',
                ],
              },
              ...(candidate.startsWith('gemini-4')
                ? {
                    thinkingConfig: {
                      thinkingLevel: ThinkingLevel.LOW,
                    },
                  }
                : {}),
            },
          }),
          14000,
          candidate
        );
        if (result.text) {
          text = result.text;
          usedModel = candidate;
          break;
        }
      } catch (err) {
        lastModelErr = err;
      }
    }

    if (!text) {
      throw lastModelErr instanceof Error ? lastModelErr : new Error('No analysis returned by AI');
    }

    const parsed = JSON.parse(text) as Record<string, unknown>;
    const modelUrgency =
      typeof parsed.urgency === 'string' && ['urgent', 'needs_review', 'routine'].includes(parsed.urgency)
        ? (parsed.urgency as 'urgent' | 'needs_review' | 'routine')
        : 'needs_review';

    const finalUrgency =
      decisionUrgency === 'urgent' || modelUrgency === 'urgent'
        ? 'urgent'
        : decisionUrgency === 'needs_review' || modelUrgency === 'needs_review'
          ? 'needs_review'
          : 'routine';

    res.json({
      demo: false,
      model: decisionConfidence !== undefined ? `gemini-decision-1 + ${usedModel}` : usedModel,
      species: String(parsed.species || userSpecies || 'Unknown'),
      animalVoice:
        typeof parsed.animalVoice === 'string' && parsed.animalVoice.trim()
          ? parsed.animalVoice.trim()
          : `Hi friend, thank you for noticing me. Please keep me safe from traffic and reach out to a local vet or rescue helper if I seem hurt.`,
      observations: Array.isArray(parsed.observations) ? parsed.observations.map(String) : [],
      urgency: finalUrgency,
      ...(typeof decisionConfidence === 'number' ? { confidence: decisionConfidence } : {}),
      ...(typeof distressProbability === 'number' ? { distressProbability } : {}),
      ...(careRoute ? { careRoute } : {}),
      ...(typeof severityScore === 'number' ? { severityScore } : {}),
      escalatedToHuman: escalatedToHuman || finalUrgency === 'urgent',
      guidance: Array.isArray(parsed.guidance) ? parsed.guidance.map(String) : [],
      questions: Array.isArray(parsed.questions) ? parsed.questions.map(String) : [],
      disclaimer:
        typeof parsed.disclaimer === 'string' && parsed.disclaimer.trim()
          ? parsed.disclaimer
          : 'AI observations are not a medical diagnosis. Consult a qualified veterinarian.',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'AI analysis failed',
    });
  }
});

app.post('/api/tts', verifyFirebaseToken(false), async (req: AuthedRequest, res: Response) => {
  const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!rawText) {
    res.status(400).json({ error: 'Text is required for voice synthesis.' });
    return;
  }

  const apiKey = getGeminiKey();
  if (!apiKey) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }

  try {
    const safeText = rawText.slice(0, 600);
    const betaAi = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
    const result = await withTimeout(
      betaAi.models.generateContent({
        model: 'gemini-3.8-flash-tts',
        contents: `Speak warmly, gently, and clearly as a small rescued animal talking to a kind friend: ${safeText}`,
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      }),
      12000,
      'Voice synthesis'
    );

    const parts = result.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find((p) => p.inlineData?.mimeType?.startsWith('audio/'));
    if (!audioPart?.inlineData?.data) {
      res.status(502).json({ error: 'No audio returned by voice model.' });
      return;
    }

    res.json({
      audioBase64: audioPart.inlineData.data,
      mimeType: audioPart.inlineData.mimeType || 'audio/wav',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Voice synthesis failed',
    });
  }
});

app.post('/api/triage/followup', verifyFirebaseToken(false), async (req: AuthedRequest, res: Response) => {
  const { species, observations, urgency, history, area } = req.body as {
    species?: string;
    observations?: string[];
    urgency?: string;
    history?: Array<{ question: string; answer: string }>;
    area?: string;
  };

  const apiKey = getGeminiKey();
  if (!apiKey) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }

  const turns = Array.isArray(history) ? history.slice(-6) : [];
  const safeSpecies = String(species || 'Animal').slice(0, 60);
  const safeObs = Array.isArray(observations) ? observations.slice(0, 6).map(String) : [];
  const safeUrgency = String(urgency || 'needs_review');
  const safeArea = String(area || '').slice(0, 120);

  const ai = new GoogleGenAI({ apiKey });
  const prompt = [
    'You are a real-time, action-first animal rescue coach guiding a bystander who is standing next to a stray or injured animal RIGHT NOW.',
    'Your #1 job is to TELL THE RESCUER EXACTLY WHAT TO DO RIGHT NOW based on their latest answer—not just collect data for a form.',
    'For every turn:',
    '1. immediateAction: Give 1 to 2 clear, concrete, practical physical steps the rescuer should take right now (e.g., how to shield from traffic, how to approach slowly from the side, how to use a towel/cardboard box safely, how to offer cool water in shade, or when to call a nearby emergency vet/NGO immediately).',
    '2. whatNotToDo: Give 1 crisp safety warning of what to avoid right now (e.g., do not grab an injured limb, do not force water into a collapsed animal, do not give human painkillers).',
    '3. assistantReply: A warm 1-sentence reassurance.',
    '4. nextQuestion: Only ask ONE short follow-up question if the answer will change the next physical step they should take. After 2 to 3 answers (or once immediate steps are clear), set done=true and nextQuestion="".',
    '5. guidance: Updated ordered list of 3 to 4 actionable rescue steps tailored to everything learned so far.',
    '6. summaryNote: One brief factual line summarizing the situation.',
    'Safety rules: Never diagnose medical conditions, never prescribe medication, and never claim a rescue team has been dispatched.',
    `Animal: ${safeSpecies}. Current urgency: ${safeUrgency}. Area: ${safeArea || 'Not set'}.`,
    `Initial observations: ${safeObs.join('; ') || 'None'}.`,
    `Conversation so far:\n${turns.map((t, i) => `${i + 1}. Q: ${t.question}\n   Rescuer: ${t.answer}`).join('\n') || 'None yet.'}`,
  ].join('\n');

  const candidates = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-4-hydrogen'];
  let lastErr: unknown = null;

  for (const candidate of candidates) {
    try {
      const result = await withTimeout(
        ai.models.generateContent({
          model: candidate,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                done: { type: Type.BOOLEAN },
                immediateAction: { type: Type.STRING },
                whatNotToDo: { type: Type.STRING },
                assistantReply: { type: Type.STRING },
                nextQuestion: { type: Type.STRING },
                quickOptions: { type: Type.ARRAY, items: { type: Type.STRING } },
                urgency: { type: Type.STRING, enum: ['urgent', 'needs_review', 'routine'] },
                guidance: { type: Type.ARRAY, items: { type: Type.STRING } },
                summaryNote: { type: Type.STRING },
              },
              required: [
                'done',
                'immediateAction',
                'whatNotToDo',
                'assistantReply',
                'nextQuestion',
                'quickOptions',
                'urgency',
                'guidance',
                'summaryNote',
              ],
            },
            ...(candidate.startsWith('gemini-4')
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        }),
        6000,
        candidate
      );
      if (result.text) {
        const parsed = JSON.parse(result.text) as Record<string, unknown>;
        res.json({
          done: Boolean(parsed.done),
          immediateAction: String(parsed.immediateAction || ''),
          whatNotToDo: String(parsed.whatNotToDo || ''),
          assistantReply: String(parsed.assistantReply || 'You are doing great helping them.'),
          nextQuestion: String(parsed.nextQuestion || ''),
          quickOptions: Array.isArray(parsed.quickOptions)
            ? parsed.quickOptions.map(String).slice(0, 4)
            : ['Yes', 'No', 'Not sure'],
          urgency:
            typeof parsed.urgency === 'string' &&
            ['urgent', 'needs_review', 'routine'].includes(parsed.urgency)
              ? parsed.urgency
              : safeUrgency,
          guidance: Array.isArray(parsed.guidance) ? parsed.guidance.map(String) : [],
          summaryNote: String(parsed.summaryNote || ''),
        });
        return;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  res.status(502).json({
    error: lastErr instanceof Error ? lastErr.message : 'Follow-up triage failed',
  });
});

app.post('/api/live/token', verifyFirebaseToken(false), async (req: AuthedRequest, res: Response) => {
  const apiKey = getGeminiKey();
  if (!apiKey) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }

  const { species, observations, urgency, questions, area, animalVoice } = req.body as {
    species?: string;
    observations?: string[];
    urgency?: string;
    questions?: string[];
    area?: string;
    animalVoice?: string;
  };

  const safeSpecies = String(species || 'animal').slice(0, 60);
  const safeObs = Array.isArray(observations) ? observations.slice(0, 5).map(String).join('; ') : '';
  const safeQuestions = Array.isArray(questions) ? questions.slice(0, 4).map(String).join(' | ') : '';
  const safeUrgency = String(urgency || 'needs_review');
  const safeArea = String(area || '').slice(0, 120);
  const safeStory = String(animalVoice || '').slice(0, 400);

  const systemInstruction = [
    `You ARE the ${safeSpecies} in the photo, speaking directly in first person ("Hi friend...", "Please help me...", "My paw...") to the kind rescuer standing right in front of you.`,
    'Your primary goal is to GUIDE THE RESCUER ON WHAT TO DO RIGHT NOW to keep you safe and comfortable—not just interview them for a form.',
    `Context about you: species=${safeSpecies}, urgency=${safeUrgency}${safeArea ? `, area=${safeArea}` : ''}.`,
    safeStory ? `What you already told your friend: "${safeStory}".` : '',
    safeObs ? `Visible details from your photo: ${safeObs}.` : '',
    safeQuestions ? `Things to check so you can tell them the right next step: ${safeQuestions}.` : '',
    'Keep every spoken turn short (2 warm sentences): FIRST tell them one concrete, safe thing to do for you right now (like shielding you from bikes/cars, crouching down slowly, placing cool water nearby, draping a soft cloth gently, or calling a nearby vet/NGO), and THEN ask one quick question only if needed to give the next step.',
    'Safety rules: never diagnose medical conditions, never suggest giving human medicine, and never claim a rescue team is already on the way.',
  ]
    .filter(Boolean)
    .join(' ');

  try {
    const alphaAi = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1alpha' } });
    const now = Date.now();
    const authToken = await withTimeout(
      alphaAi.authTokens.create({
        config: {
          uses: 1,
          expireTime: new Date(now + 15 * 60 * 1000).toISOString(),
          newSessionExpireTime: new Date(now + 2 * 60 * 1000).toISOString(),
          liveConnectConstraints: {
            model: 'gemini-3.8-live',
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: 'Kore' },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction: {
                parts: [{ text: systemInstruction }],
              },
            },
          },
        },
      }),
      10000,
      'Live token creation'
    );

    if (!authToken?.name) {
      res.status(502).json({ error: 'Could not create a live voice session token.' });
      return;
    }

    res.json({
      token: authToken.name,
      model: 'gemini-3.8-live',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to initialize live voice session',
    });
  }
});

app.post('/api/places/search', verifyFirebaseToken(false), async (req: AuthedRequest, res: Response) => {
  const mapsKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!mapsKey) {
    res.status(503).json({
      places: [],
      billingRequired: false,
      error: 'GOOGLE_MAPS_API_KEY is not configured on the server.',
    });
    return;
  }

  const { query, lat, lng, kind } = req.body as {
    query?: string;
    lat?: number;
    lng?: number;
    kind?: 'vet' | 'ngo' | 'shelter';
  };

  const kindTerm =
    kind === 'ngo'
      ? 'animal rescue NGO'
      : kind === 'shelter'
        ? 'animal shelter'
        : 'veterinary clinic animal hospital';
  const textQuery = query?.trim()
    ? `${kindTerm} near ${query.trim()}`
    : kindTerm;

  const body: Record<string, unknown> = {
    textQuery,
    maxResultCount: 10,
  };
  if (typeof lat === 'number' && typeof lng === 'number') {
    body.locationBias = {
      circle: {
        center: { latitude: lat, longitude: lng },
        radius: 15000,
      },
    };
  }

  try {
    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': mapsKey,
        'X-Goog-FieldMask':
          'places.id,places.displayName,places.formattedAddress,places.location,places.nationalPhoneNumber,places.internationalPhoneNumber,places.rating,places.userRatingCount,places.regularOpeningHours.openNow,places.googleMapsUri,places.primaryTypeDisplayName',
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text();
      const billingRequired =
        response.status === 403 && /billing|BILLING_DISABLED|disabled/i.test(text);
      res.status(response.status).json({
        places: [],
        billingRequired,
        error: billingRequired
          ? 'Google Maps Places API requires an active billing account on GCP project iamapet.'
          : `Places API error (${response.status}): ${text.slice(0, 200)}`,
      });
      return;
    }

    const data = (await response.json()) as {
      places?: Array<{
        id?: string;
        displayName?: { text?: string };
        formattedAddress?: string;
        location?: { latitude?: number; longitude?: number };
        nationalPhoneNumber?: string;
        internationalPhoneNumber?: string;
        rating?: number;
        userRatingCount?: number;
        regularOpeningHours?: { openNow?: boolean };
        googleMapsUri?: string;
        primaryTypeDisplayName?: { text?: string };
      }>;
    };

    const places = (data.places || []).map((p) => ({
      id: p.id || Math.random().toString(36).slice(2),
      name: p.displayName?.text || 'Animal Care Center',
      address: p.formattedAddress || 'Address unavailable',
      lat: p.location?.latitude,
      lng: p.location?.longitude,
      phone: p.nationalPhoneNumber || p.internationalPhoneNumber || '',
      rating: p.rating,
      ratingCount: p.userRatingCount,
      openNow: p.regularOpeningHours?.openNow,
      mapsUrl: p.googleMapsUri || '',
      type: p.primaryTypeDisplayName?.text || kindTerm,
    }));

    res.json({ places, billingRequired: false });
  } catch (err) {
    res.status(502).json({
      places: [],
      billingRequired: false,
      error: err instanceof Error ? err.message : 'Failed to query Places API',
    });
  }
});

app.post('/api/places/geocode', verifyFirebaseToken(false), async (req: AuthedRequest, res: Response) => {
  const mapsKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!mapsKey) {
    res.status(503).json({ error: 'GOOGLE_MAPS_API_KEY is not configured.' });
    return;
  }

  const { lat, lng, address } = req.body as {
    lat?: number;
    lng?: number;
    address?: string;
  };

  try {
    const params = new URLSearchParams({ key: mapsKey });
    if (typeof lat === 'number' && typeof lng === 'number') {
      params.set('latlng', `${lat},${lng}`);
    } else if (address?.trim()) {
      params.set('address', address.trim());
    } else {
      res.status(400).json({ error: 'Provide either lat/lng or address.' });
      return;
    }

    const response = await fetch(
      `https://maps.googleapis.com/maps/api/geocode/json?${params.toString()}`
    );
    const data = (await response.json()) as {
      status?: string;
      error_message?: string;
      results?: Array<{
        formatted_address?: string;
        geometry?: { location?: { lat?: number; lng?: number } };
      }>;
    };

    if (data.status !== 'OK' || !data.results?.length) {
      const billingRequired = /billing/i.test(data.error_message || '');
      if (billingRequired) {
        const nomUrl =
          typeof lat === 'number' && typeof lng === 'number'
            ? `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`
            : `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(address!.trim())}`;
        const nomRes = await fetch(nomUrl, {
          headers: { 'User-Agent': 'IAmAPet/1.0 (https://iamapet.firebaseapp.com)' },
        });
        if (nomRes.ok) {
          const nomData = (await nomRes.json()) as
            | { display_name?: string; lat?: string; lon?: string }
            | Array<{ display_name?: string; lat?: string; lon?: string }>;
          const item = Array.isArray(nomData) ? nomData[0] : nomData;
          if (item?.display_name) {
            res.json({
              formattedAddress: item.display_name,
              lat: item.lat ? Number(item.lat) : lat,
              lng: item.lon ? Number(item.lon) : lng,
            });
            return;
          }
        }
      }
      res.status(billingRequired ? 403 : 404).json({
        billingRequired,
        error: data.error_message || `Geocoding failed (${data.status || 'UNKNOWN'})`,
      });
      return;
    }

    const top = data.results[0];
    res.json({
      formattedAddress: top.formatted_address || '',
      lat: top.geometry?.location?.lat,
      lng: top.geometry?.location?.lng,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Geocoding request failed',
    });
  }
});

const distDir = path.resolve(process.cwd(), 'dist');
if (existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const port = Number(process.env.PORT) || 3001;
app.listen(port, '0.0.0.0', () => {
  console.log(`API running on http://0.0.0.0:${port} (project: ${projectId})`);
});
