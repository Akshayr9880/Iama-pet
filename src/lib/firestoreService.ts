import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from './firebase';
import type {
  AdoptionListing,
  Assessment,
  CareEvent,
  CaseStatus,
  NotificationItem,
  Post,
  PostComment,
  RescueCase,
  StoryItem,
  UserProfile,
  UserRole,
} from '../types';

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserProfile | null) => void
): Unsubscribe {
  if (!db) return () => {};
  return onSnapshot(doc(db, 'users', uid), (snap) => {
    onData(snap.exists() ? ({ uid, ...snap.data() } as UserProfile) : null);
  });
}

export async function ensureUserProfile(user: User): Promise<void> {
  if (!db) return;
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    throw new Error('A valid email address is required to register.');
  }

  const userRef = doc(db, 'users', user.uid);
  const emailRef = doc(db, 'emails', email);

  const userSnap = await getDoc(userRef);
  let emailSnap;
  try {
    emailSnap = await getDoc(emailRef);
  } catch {
    throw new Error(
      'This email is already registered to another account. Multiple signups with the same email are not allowed.'
    );
  }

  if (emailSnap.exists() && emailSnap.data().uid !== user.uid) {
    throw new Error(
      'This email is already registered to another account. Multiple signups with the same email are not allowed.'
    );
  }

  if (!userSnap.exists()) {
    const batch = writeBatch(db);
    if (!emailSnap.exists()) {
      batch.set(emailRef, {
        uid: user.uid,
        email,
        createdAtMs: Date.now(),
      });
    }
    batch.set(userRef, {
      uid: user.uid,
      displayName: user.displayName || 'Animal Lover',
      email,
      bio: 'Here for every paw',
      city: '',
      role: 'member' satisfies UserRole,
      verifiedNgo: false,
      isAnonymous: false,
      onboardingCompleted: false,
      updatedAtMs: Date.now(),
    });
    try {
      await batch.commit();
    } catch (err) {
      const [retryUser, retryEmail] = await Promise.all([getDoc(userRef), getDoc(emailRef)]);
      if (retryUser.exists() && retryEmail.exists() && retryEmail.data().uid === user.uid) {
        return;
      }
      throw err;
    }
    return;
  }

  if (!emailSnap.exists()) {
    await setDoc(emailRef, {
      uid: user.uid,
      email,
      createdAtMs: Date.now(),
    });
  }
}

export async function updateUserProfile(
  uid: string,
  patch: Partial<
    Pick<
      UserProfile,
      'displayName' | 'bio' | 'city' | 'role' | 'orgName' | 'onboardingCompleted'
    >
  >
): Promise<void> {
  if (!db) return;
  await updateDoc(doc(db, 'users', uid), {
    ...patch,
    updatedAtMs: Date.now(),
  });
}

export function subscribePosts(
  onData: (posts: Post[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  if (!db) return () => {};
  const q = query(collection(db, 'posts'), orderBy('createdAtMs', 'desc'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Post);
      onData(items);
    },
    (err) => onError(err)
  );
}

export async function createPost(params: {
  authorId: string;
  author: string;
  image: string;
  caption: string;
  tag: Post['tag'];
}): Promise<void> {
  if (!db) throw new Error('Firestore not initialized');
  await addDoc(collection(db, 'posts'), {
    ...params,
    time: new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    createdAtMs: Date.now(),
    likes: 0,
    likedBy: [],
  });
}

export async function togglePostLike(post: Post, uid: string): Promise<void> {
  if (!db) return;
  const alreadyLiked = post.likedBy?.includes(uid);
  await updateDoc(doc(db, 'posts', post.id), {
    likedBy: alreadyLiked ? arrayRemove(uid) : arrayUnion(uid),
    likes: increment(alreadyLiked ? -1 : 1),
  });
}

export function subscribeComments(
  postId: string,
  onData: (comments: PostComment[]) => void
): Unsubscribe {
  if (!db) return () => {};
  const q = query(
    collection(db, 'posts', postId, 'comments'),
    orderBy('createdAtMs', 'asc'),
    limit(50)
  );
  return onSnapshot(q, (snap) => {
    onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PostComment));
  });
}

export async function addComment(params: {
  postId: string;
  authorId: string;
  author: string;
  text: string;
}): Promise<void> {
  if (!db) return;
  await addDoc(collection(db, 'posts', params.postId, 'comments'), {
    authorId: params.authorId,
    author: params.author,
    text: params.text.trim(),
    createdAtMs: Date.now(),
  });
}

export function subscribeCases(
  onData: (cases: RescueCase[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  if (!db) return () => {};
  const q = query(collection(db, 'cases'), orderBy('createdAtMs', 'desc'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RescueCase));
    },
    (err) => onError(err)
  );
}

export async function createRescueCase(params: {
  reporterId: string;
  reporterName: string;
  species: string;
  description: string;
  area: string;
  lat?: number;
  lng?: number;
  photo?: string;
  assessment?: Assessment;
}): Promise<string> {
  if (!db) throw new Error('Firestore not initialized');
  const now = Date.now();
  const ref = await addDoc(collection(db, 'cases'), {
    reporterId: params.reporterId,
    reporterName: params.reporterName,
    species: params.species,
    description: params.description,
    area: params.area,
    ...(typeof params.lat === 'number' && typeof params.lng === 'number'
      ? { lat: params.lat, lng: params.lng }
      : {}),
    ...(params.photo ? { photo: params.photo } : {}),
    ...(params.assessment ? { assessment: params.assessment } : {}),
    status: 'Reported' satisfies CaseStatus,
    urgency: params.assessment?.urgency || 'needs_review',
    createdAt: new Date(now).toLocaleString(),
    createdAtMs: now,
    history: [
      {
        status: 'Reported' satisfies CaseStatus,
        byName: params.reporterName,
        byUid: params.reporterId,
        note: 'Rescue report submitted',
        atMs: now,
      },
    ],
  });
  return ref.id;
}

export async function updateCaseStatus(params: {
  caseId: string;
  status: CaseStatus;
  byUid: string;
  byName: string;
  note?: string;
}): Promise<void> {
  if (!db) return;
  await updateDoc(doc(db, 'cases', params.caseId), {
    status: params.status,
    assignedTo: params.byName,
    history: arrayUnion({
      status: params.status,
      byName: params.byName,
      byUid: params.byUid,
      note: params.note || `Status updated to ${params.status}`,
      atMs: Date.now(),
    }),
  });
}

export function subscribeAdoptions(
  onData: (items: AdoptionListing[]) => void
): Unsubscribe {
  if (!db) return () => {};
  const q = query(collection(db, 'adoptions'), orderBy('createdAtMs', 'desc'), limit(40));
  return onSnapshot(q, (snap) => {
    onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AdoptionListing));
  });
}

export async function createAdoptionListing(
  listing: Omit<AdoptionListing, 'id' | 'createdAtMs' | 'status'>
): Promise<void> {
  if (!db) return;
  await addDoc(collection(db, 'adoptions'), {
    ...listing,
    status: 'Available',
    createdAtMs: Date.now(),
  });
}

export async function submitAdoptionRequest(params: {
  listingId: string;
  listingName: string;
  ownerId: string;
  applicantId: string;
  applicantName: string;
  applicantContact: string;
  message: string;
}): Promise<void> {
  if (!db) return;
  await addDoc(collection(db, 'adoptionRequests'), {
    ...params,
    status: 'Submitted',
    createdAtMs: Date.now(),
  });
}

export function subscribeCareEvents(
  onData: (items: CareEvent[]) => void
): Unsubscribe {
  if (!db) return () => {};
  const q = query(collection(db, 'careEvents'), orderBy('createdAtMs', 'desc'), limit(40));
  return onSnapshot(q, (snap) => {
    onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as CareEvent));
  });
}

export async function createCareEvent(
  event: Omit<CareEvent, 'id' | 'participants' | 'createdAtMs'>
): Promise<void> {
  if (!db) return;
  await addDoc(collection(db, 'careEvents'), {
    ...event,
    participants: [event.organizerId],
    createdAtMs: Date.now(),
  });
}

export async function toggleJoinCareEvent(event: CareEvent, uid: string): Promise<void> {
  if (!db) return;
  const joined = event.participants?.includes(uid);
  await updateDoc(doc(db, 'careEvents', event.id), {
    participants: joined ? arrayRemove(uid) : arrayUnion(uid),
  });
}

export function subscribeStories(
  onData: (items: StoryItem[]) => void
): Unsubscribe {
  if (!db) return () => {};
  const q = query(collection(db, 'stories'), orderBy('createdAtMs', 'desc'), limit(20));
  return onSnapshot(q, (snap) => {
    onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as StoryItem));
  });
}

export function subscribeNotifications(
  onData: (items: NotificationItem[]) => void
): Unsubscribe {
  if (!db) return () => {};
  const q = query(collection(db, 'notifications'), orderBy('createdAtMs', 'desc'), limit(30));
  return onSnapshot(q, (snap) => {
    onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as NotificationItem));
  });
}

export async function markNotificationRead(notifId: string, uid: string): Promise<void> {
  if (!db) return;
  await updateDoc(doc(db, 'notifications', notifId), {
    readBy: arrayUnion(uid),
  });
}
