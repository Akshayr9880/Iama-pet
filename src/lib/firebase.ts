import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type Auth,
  type User,
} from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId
);

let app: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;
let storageInstance: FirebaseStorage | null = null;
let aiInstance: AI | null = null;

if (isFirebaseConfigured) {
  app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  authInstance = getAuth(app);
  dbInstance = getFirestore(app);
  storageInstance = getStorage(app);
  aiInstance = getAI(app, { backend: new GoogleAIBackend() });
}

export const auth = authInstance;
export const db = dbInstance;
export const storage = storageInstance;
export const firebaseAI = aiInstance;

interface AndroidAuthWindow extends Window {
  AndroidAuth?: {
    signInWithGoogle: () => void;
  };
  __onAndroidGoogleIdToken?: (idToken: string) => void;
  __onAndroidGoogleError?: (message: string) => void;
}

export async function signInWithGoogle(): Promise<User> {
  if (!auth) throw new Error('Firebase Auth is not configured.');

  const win = typeof window !== 'undefined' ? (window as AndroidAuthWindow) : undefined;
  if (win?.AndroidAuth?.signInWithGoogle) {
    const idToken = await new Promise<string>((resolve, reject) => {
      const cleanup = () => {
        delete win.__onAndroidGoogleIdToken;
        delete win.__onAndroidGoogleError;
      };
      win.__onAndroidGoogleIdToken = (token: string) => {
        cleanup();
        resolve(token);
      };
      win.__onAndroidGoogleError = (msg: string) => {
        cleanup();
        reject(new Error(msg || 'Google sign-in was cancelled.'));
      };
      try {
        win.AndroidAuth!.signInWithGoogle();
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error('Could not open Google account picker.'));
      }
    });

    const credential = GoogleAuthProvider.credential(idToken);
    const cred = await signInWithCredential(auth, credential);
    return cred.user;
  }

  const provider = new GoogleAuthProvider();
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  if (!auth) throw new Error('Firebase Auth is not configured.');
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function signUpWithEmail(
  name: string,
  email: string,
  password: string
): Promise<User> {
  if (!auth) throw new Error('Firebase Auth is not configured.');
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  if (name.trim()) {
    await updateProfile(cred.user, { displayName: name.trim() });
  }
  return cred.user;
}

export async function resetPassword(email: string): Promise<void> {
  if (!auth) throw new Error('Firebase Auth is not configured.');
  await sendPasswordResetEmail(auth, email.trim());
}

export async function logout(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}

export async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const user = auth?.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}
