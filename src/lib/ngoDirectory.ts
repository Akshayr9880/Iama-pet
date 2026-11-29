import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from './firebase';
import type { NearbyPlace, NgoRecord } from '../types';

export type DirectoryKind = 'all' | 'ngo' | 'shelter' | 'vet' | 'shop';

let cachedNgos: NgoRecord[] | null = null;

export async function loadIndianNgos(): Promise<NgoRecord[]> {
  if (cachedNgos) return cachedNgos;
  const mod = await import('../data/indianNgos.json');
  cachedNgos = (mod.default || mod) as NgoRecord[];
  return cachedNgos;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function getNgoStates(): Promise<string[]> {
  const list = await loadIndianNgos();
  return Array.from(new Set(list.map((n) => n.state).filter(Boolean))).sort();
}

export async function fetchDirectoryFromFirestore(params: {
  state?: string;
  kind?: DirectoryKind;
  limitCount?: number;
}): Promise<NearbyPlace[]> {
  if (!db) return [];
  try {
    const constraints = [];
    if (params.state && params.state !== 'All India') {
      constraints.push(where('state', '==', params.state));
    }
    if (params.kind && params.kind !== 'all') {
      constraints.push(where('kind', '==', params.kind));
    }
    constraints.push(limit(params.limitCount ?? 40));
    const q = query(collection(db, 'directory'), ...constraints);
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data(), source: 'local' }) as NearbyPlace);
  } catch {
    return [];
  }
}

export async function searchLocalNgos(params: {
  query?: string;
  state?: string;
  kind?: DirectoryKind;
  lat?: number;
  lng?: number;
  limit?: number;
}): Promise<{ items: NearbyPlace[]; totalMatched: number; totalDataset: number }> {
  const all = await loadIndianNgos();
  const q = (params.query || '').trim().toLowerCase();
  const tokens = q ? q.split(/[\s,]+/).filter(Boolean) : [];
  const stateFilter = params.state && params.state !== 'All India' ? params.state : '';

  let filtered = all.filter((n) => {
    if (stateFilter && n.state !== stateFilter) return false;
    if (params.kind && params.kind !== 'all' && n.kind !== params.kind) return false;
    if (tokens.length > 0) {
      const hay = `${n.name} ${n.city} ${n.state} ${n.address} ${n.type}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    }
    return true;
  });

  // Also check Firestore `directory` when a state/kind is selected and no local matches exist.
  if (filtered.length === 0 && !tokens.length) {
    const remote = await fetchDirectoryFromFirestore({
      state: params.state,
      kind: params.kind,
      limitCount: params.limit ?? 40,
    });
    if (remote.length > 0) {
      return {
        items: remote,
        totalMatched: remote.length,
        totalDataset: all.length,
      };
    }
  }

  const withDistance: NearbyPlace[] = filtered.map((n) => ({
    ...n,
    source: 'local',
    distanceKm:
      typeof params.lat === 'number' &&
      typeof params.lng === 'number' &&
      typeof n.lat === 'number' &&
      typeof n.lng === 'number'
        ? haversineKm(params.lat, params.lng, n.lat, n.lng)
        : undefined,
  }));

  if (typeof params.lat === 'number' && typeof params.lng === 'number') {
    withDistance.sort((a, b) => (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999));
  } else {
    withDistance.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
  }

  const maxItems = params.limit ?? 40;
  return {
    items: withDistance.slice(0, maxItems),
    totalMatched: withDistance.length,
    totalDataset: all.length,
  };
}
