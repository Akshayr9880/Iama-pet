import { getGenerativeModel, Schema } from 'firebase/ai';
import { firebaseAI, getAuthHeaders } from './firebase';
import type { ApiHealth, Assessment, NearbyPlace } from '../types';

async function parseJsonOrThrow(
  res: Response,
  fallbackMessage: string
): Promise<Record<string, unknown>> {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(fallbackMessage);
  }
  return (await res.json()) as Record<string, unknown>;
}

const rescueSchema = Schema.object({
  properties: {
    species: Schema.string(),
    animalVoice: Schema.string(),
    observations: Schema.array({ items: Schema.string() }),
    urgency: Schema.enumString({ enum: ['urgent', 'needs_review', 'routine'] }),
    guidance: Schema.array({ items: Schema.string() }),
    questions: Schema.array({ items: Schema.string() }),
    disclaimer: Schema.string(),
  },
});

const FIREBASE_AI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
];

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error(`${label} timed out. Please try again.`)),
      ms
    );
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function analyzeWithFirebaseAI(params: {
  image: string;
  species: string;
  description: string;
}): Promise<Assessment> {
  if (!firebaseAI) {
    throw new Error('Firebase AI Logic is not initialized.');
  }
  const match = params.image.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
  if (!match) {
    throw new Error('A PNG, JPEG, or WebP image is required.');
  }

  const prompt = [
    'You are giving a voice to an animal in an animal rescue reporting app.',
    'Write animalVoice as 2 to 4 warm, gentle first-person sentences as the animal talking directly to the kind rescuer ("Hi friend...", "I am...").',
    'Base animalVoice and observations ONLY on visually observable details and user-reported information.',
    'Never diagnose, prescribe treatment, or assert that rescue has been dispatched.',
    'Be conservative about urgency; if unclear say needs_review.',
    `User selected species: ${params.species || 'Unknown'}.`,
    `User notes: ${params.description || 'None provided'}.`,
  ].join(' ');

  let lastErr: unknown = null;
  for (const modelName of FIREBASE_AI_MODELS) {
    try {
      const model = getGenerativeModel(firebaseAI, {
        model: modelName,
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: rescueSchema,
        },
      });

      const result = await withTimeout(
        model.generateContent([
          prompt,
          { type: 'inlineData', inlineData: { mimeType: match[1], data: match[2] } },
        ]),
        12000,
        'AI analysis'
      );

      const rawText = result.response.text();
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const urgency =
        typeof parsed.urgency === 'string' &&
        ['urgent', 'needs_review', 'routine'].includes(parsed.urgency)
          ? parsed.urgency
          : 'needs_review';

      return {
        demo: false,
        model: modelName,
        species: String(parsed.species || params.species || 'Unknown'),
        animalVoice:
          typeof parsed.animalVoice === 'string' && parsed.animalVoice.trim()
            ? parsed.animalVoice.trim()
            : 'Hi friend, thank you for noticing me. Please move gently and reach out to a nearby vet or rescue volunteer to check on me.',
        observations: Array.isArray(parsed.observations) ? parsed.observations.map(String) : [],
        urgency,
        guidance: Array.isArray(parsed.guidance) ? parsed.guidance.map(String) : [],
        questions: Array.isArray(parsed.questions) ? parsed.questions.map(String) : [],
        disclaimer:
          typeof parsed.disclaimer === 'string' && parsed.disclaimer.trim()
            ? parsed.disclaimer
            : 'AI observations are not a medical diagnosis. Consult a qualified veterinarian.',
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('All AI models are temporarily busy. Please try again.');
}

export async function fetchApiHealth(): Promise<ApiHealth> {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error('API health check failed');
  return (await parseJsonOrThrow(res, 'Backend API not deployed')) as unknown as ApiHealth;
}

export async function analyzeAnimalPhoto(params: {
  image: string;
  species: string;
  description: string;
}): Promise<Assessment> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 22000);
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/analyze', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      return analyzeWithFirebaseAI(params);
    }
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      if (res.status >= 500 && firebaseAI) {
        return analyzeWithFirebaseAI(params);
      }
      throw new Error(String(data.error || 'Analysis failed'));
    }
    return data as unknown as Assessment;
  } catch (err) {
    if (firebaseAI) {
      return analyzeWithFirebaseAI(params);
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function synthesizeAnimalVoice(text: string): Promise<string | null> {
  const clean = text.trim();
  if (!clean) return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: clean.slice(0, 600) }),
      signal: controller.signal,
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      return null;
    }
    const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
    if (!data.audioBase64) return null;
    return `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface TriageFollowUpResult {
  done: boolean;
  immediateAction: string;
  whatNotToDo: string;
  assistantReply: string;
  nextQuestion: string;
  quickOptions: string[];
  urgency: string;
  guidance: string[];
  summaryNote: string;
}

const followUpSchema = Schema.object({
  properties: {
    done: Schema.boolean(),
    immediateAction: Schema.string(),
    whatNotToDo: Schema.string(),
    assistantReply: Schema.string(),
    nextQuestion: Schema.string(),
    quickOptions: Schema.array({ items: Schema.string() }),
    urgency: Schema.enumString({ enum: ['urgent', 'needs_review', 'routine'] }),
    guidance: Schema.array({ items: Schema.string() }),
    summaryNote: Schema.string(),
  },
});

async function triageFollowUpWithFirebaseAI(params: {
  species: string;
  observations: string[];
  urgency: string;
  history: Array<{ question: string; answer: string }>;
  area?: string;
}): Promise<TriageFollowUpResult> {
  if (!firebaseAI) {
    throw new Error('AI assistant is unavailable right now.');
  }
  const prompt = [
    'You are an action-first animal rescue coach guiding a bystander standing with an animal RIGHT NOW.',
    'Your #1 job is to tell the rescuer EXACTLY WHAT TO DO RIGHT NOW based on their answer (immediateAction) and what to avoid (whatNotToDo), not just collect data.',
    'Never diagnose medical conditions, prescribe medicine, or claim rescue is dispatched.',
    'Ask ONE short follow-up question only if it changes their next physical step; after 2-3 answers set done=true and nextQuestion="".',
    `Animal: ${params.species}. Urgency: ${params.urgency}. Area: ${params.area || 'Not set'}.`,
    `Observations: ${params.observations.join('; ') || 'None'}.`,
    `Conversation:\n${params.history.map((t, i) => `${i + 1}. Q: ${t.question}\nRescuer: ${t.answer}`).join('\n')}`,
  ].join('\n');

  const fastModels = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-4-hydrogen'];
  let lastErr: unknown = null;
  for (const modelName of fastModels) {
    try {
      const model = getGenerativeModel(firebaseAI, {
        model: modelName,
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: followUpSchema,
        },
      });
      const result = await withTimeout(model.generateContent(prompt), 7000, 'Follow-up triage');
      const parsed = JSON.parse(result.response.text()) as Record<string, unknown>;
      return {
        done: Boolean(parsed.done),
        immediateAction: String(parsed.immediateAction || ''),
        whatNotToDo: String(parsed.whatNotToDo || ''),
        assistantReply: String(parsed.assistantReply || 'You are doing great helping them.'),
        nextQuestion: String(parsed.nextQuestion || ''),
        quickOptions: Array.isArray(parsed.quickOptions)
          ? parsed.quickOptions.map(String).slice(0, 4)
          : ['Yes', 'No', 'Not sure'],
        urgency: typeof parsed.urgency === 'string' ? parsed.urgency : params.urgency,
        guidance: Array.isArray(parsed.guidance) ? parsed.guidance.map(String) : [],
        summaryNote: String(parsed.summaryNote || ''),
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Could not update rescue guidance.');
}

export async function triageFollowUp(params: {
  species: string;
  observations: string[];
  urgency: string;
  history: Array<{ question: string; answer: string }>;
  area?: string;
}): Promise<TriageFollowUpResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 16000);
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/triage/followup', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      return triageFollowUpWithFirebaseAI(params);
    }
    return (await res.json()) as TriageFollowUpResult;
  } catch {
    return triageFollowUpWithFirebaseAI(params);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function createLiveTriageToken(params: {
  species: string;
  observations: string[];
  urgency: string;
  questions: string[];
  area?: string;
  animalVoice?: string;
}): Promise<{ token: string; model: string }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/live/token', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      throw new Error('Live voice server is not connected here. Use Quick Q&A below instead.');
    }
    const data = (await res.json()) as { token?: string; model?: string; error?: string };
    if (!res.ok || !data.token) {
      throw new Error(data.error || 'Could not start live voice session.');
    }
    return { token: data.token, model: data.model || 'gemini-3.8-live' };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function searchNearbyPlaces(params: {
  query?: string;
  lat?: number;
  lng?: number;
  kind?: 'vet' | 'ngo' | 'shelter';
}): Promise<{ places: NearbyPlace[]; billingRequired?: boolean; error?: string }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/places/search', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow(
    res,
    'Live Google Places backend is not connected here. Use the Pan-India cached NGO tabs (0 API calls).'
  );
  return {
    places: Array.isArray(data.places) ? (data.places as NearbyPlace[]) : [],
    billingRequired: Boolean(data.billingRequired),
    error: typeof data.error === 'string' ? data.error : undefined,
  };
}

function formatNominatimAddress(data: {
  display_name?: string;
  address?: Record<string, string | undefined>;
}): string {
  const a = data.address;
  if (a) {
    const locality =
      a.neighbourhood || a.suburb || a.residential || a.village || a.town || a.road || '';
    const city = a.city || a.town || a.state_district || a.county || '';
    const state = a.state || '';
    const parts = [locality, city, state].filter(
      (part, idx, arr) => Boolean(part) && arr.indexOf(part) === idx
    );
    if (parts.length > 0) return parts.join(', ');
  }
  return data.display_name || '';
}

export async function geocodeLocation(params: {
  lat?: number;
  lng?: number;
  address?: string;
}): Promise<{ formattedAddress: string; lat?: number; lng?: number }> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/places/geocode', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json') && res.ok) {
      return (await res.json()) as { formattedAddress: string; lat?: number; lng?: number };
    }
  } catch {
    // Fall through to direct browser Nominatim lookup when static-hosted or offline from Express.
  }

  if (typeof params.lat === 'number' && typeof params.lng === 'number') {
    const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${params.lat}&lon=${params.lng}&addressdetails=1`;
    const nomRes = await fetch(nomUrl);
    if (nomRes.ok) {
      const data = (await nomRes.json()) as {
        display_name?: string;
        address?: Record<string, string | undefined>;
      };
      const formattedAddress = formatNominatimAddress(data);
      if (formattedAddress) {
        return { formattedAddress, lat: params.lat, lng: params.lng };
      }
    }
  } else if (params.address?.trim()) {
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&q=${encodeURIComponent(params.address.trim())}`;
    const nomRes = await fetch(nomUrl);
    if (nomRes.ok) {
      const rows = (await nomRes.json()) as Array<{
        display_name?: string;
        lat?: string;
        lon?: string;
        address?: Record<string, string | undefined>;
      }>;
      if (rows[0]) {
        return {
          formattedAddress: formatNominatimAddress(rows[0]),
          lat: rows[0].lat ? Number(rows[0].lat) : undefined,
          lng: rows[0].lon ? Number(rows[0].lon) : undefined,
        };
      }
    }
  }

  throw new Error('Could not resolve a location name for these coordinates.');
}
