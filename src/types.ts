export type Page =
  | 'home'
  | 'explore'
  | 'sos'
  | 'activity'
  | 'profile'
  | 'cases'
  | 'ngo'
  | 'adoption'
  | 'care'
  | 'vets'
  | 'signin'
  | 'pet_routine'
  | 'pet_health'
  | 'pet_coach';

export type CaseStatus =
  | 'Reported'
  | 'Accepted'
  | 'In transit'
  | 'Under care'
  | 'Resolved';

export type UserRole = 'member' | 'responder';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  bio: string;
  city: string;
  role: UserRole;
  orgName?: string;
  verifiedNgo: boolean;
  isAnonymous: boolean;
  onboardingCompleted?: boolean;
  updatedAtMs: number;
}

export interface Assessment {
  demo: boolean;
  model?: string;
  species: string;
  animalVoice?: string;
  observations: string[];
  urgency: string;
  confidence?: number;
  distressProbability?: number;
  careRoute?: string;
  severityScore?: number;
  escalatedToHuman?: boolean;
  guidance: string[];
  questions: string[];
  disclaimer: string;
}

export interface CaseHistoryEntry {
  status: CaseStatus;
  byName: string;
  byUid: string;
  note: string;
  atMs: number;
}

export interface RescueCase {
  id: string;
  reporterId: string;
  reporterName: string;
  species: string;
  description: string;
  area: string;
  lat?: number;
  lng?: number;
  status: CaseStatus;
  urgency: string;
  createdAt: string;
  createdAtMs: number;
  photo?: string;
  assessment?: Assessment;
  assignedTo?: string;
  history: CaseHistoryEntry[];
}

export interface Post {
  id: string;
  authorId: string;
  author: string;
  time: string;
  createdAtMs: number;
  image: string;
  caption: string;
  likes: number;
  likedBy: string[];
  tag: 'Rescue story' | 'Adoption' | 'Community';
}

export interface PostComment {
  id: string;
  authorId: string;
  author: string;
  text: string;
  createdAtMs: number;
}

export interface AdoptionListing {
  id: string;
  ownerId: string;
  ownerName: string;
  name: string;
  age: string;
  kind: string;
  city: string;
  story: string;
  image: string;
  status: 'Available' | 'Pending' | 'Adopted';
  createdAtMs: number;
}

export interface CareEvent {
  id: string;
  organizerId: string;
  organizerName: string;
  title: string;
  category: 'Feeding drive' | 'Veterinary care' | 'Care schedule';
  area: string;
  dateLabel: string;
  description: string;
  participants: string[];
  createdAtMs: number;
}

export interface NearbyPlace {
  id: string;
  name: string;
  address: string;
  lat?: number;
  lng?: number;
  phone?: string;
  rating?: number;
  ratingCount?: number;
  openNow?: boolean;
  mapsUrl?: string;
  type: string;
  city?: string;
  state?: string;
  website?: string;
  distanceKm?: number;
  source?: 'local' | 'places' | 'osm';
}

export interface NgoRecord {
  id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  lat?: number;
  lng?: number;
  phone?: string;
  website?: string;
  rating?: number;
  ratingCount?: number;
  mapsUrl?: string;
  kind: 'ngo' | 'shelter' | 'vet' | 'shop';
  type: string;
  source: 'places' | 'osm';
}

export interface StoryItem {
  id: string;
  title: string;
  author: string;
  authorId: string;
  tag: string;
  location: string;
  image: string;
  caption: string;
  ctaLabel?: string;
  ctaPage?: Page;
  createdAtMs: number;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  category: 'network' | 'sos' | 'care' | 'adoption';
  targetPage: Page;
  timeLabel: string;
  createdAtMs: number;
  readBy: string[];
}

export interface ApiHealth {
  ok: boolean;
  firebaseProjectId: string;
  geminiConfigured: boolean;
  geminiModel: string;
  mapsConfigured: boolean;
}
