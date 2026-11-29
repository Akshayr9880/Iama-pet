import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarDays,
  Camera,
  CheckCircle2,
  ChevronRight,
  Compass,
  HandHeart,
  Heart,
  Home,
  ImagePlus,
  LocateFixed,
  LogOut,
  MapPin,
  Menu,
  MessageCircle,
  PawPrint,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Siren,
  Sparkles,
  Stethoscope,
  UserRound,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { CompleteSignUpModal } from './components/CompleteSignUpModal';
import { LiveTriagePanel } from './components/LiveTriagePanel';
import { PawLoader } from './components/PawLoader';
import { PetCareHub } from './components/PetCareHub';
import { PlacesPanel } from './components/PlacesPanel';
import { SignInPage } from './components/SignInPage';
import { CaseDetailPanel, EmptyState, PageTitle, PostCard } from './components/UI';
import { analyzeAnimalPhoto, geocodeLocation, synthesizeAnimalVoice } from './lib/api';
import { auth, isFirebaseConfigured, logout } from './lib/firebase';
import {
  createAdoptionListing,
  createCareEvent,
  createPost,
  createRescueCase,
  ensureUserProfile,
  markNotificationRead,
  submitAdoptionRequest,
  subscribeAdoptions,
  subscribeCareEvents,
  subscribeCases,
  subscribeNotifications,
  subscribePosts,
  subscribeStories,
  subscribeUserProfile,
  toggleJoinCareEvent,
  togglePostLike,
  updateCaseStatus,
  updateUserProfile,
} from './lib/firestoreService';
import { compressImageDataUrl, fileToDataUrl, persistImage, validateImageFile } from './lib/image';
import { searchLocalNgos } from './lib/ngoDirectory';
import { seedAdoptions, seedCareEvents, seedCases, seedPosts, stockPhotos } from './lib/seedData';
import type {
  AdoptionListing,
  Assessment,
  CareEvent,
  CaseStatus,
  NearbyPlace,
  NotificationItem,
  Page,
  Post,
  RescueCase,
  StoryItem,
  UserProfile,
} from './types';

export default function App() {
  const [page, setPage] = useState<Page>('home');
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(!isFirebaseConfigured);
  const isLocalDevBypass =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    ['localhost', '127.0.0.1'].includes(window.location.hostname);

  const [posts, setPosts] = useState<Post[]>([]);
  const [cases, setCases] = useState<RescueCase[]>([]);
  const [adoptions, setAdoptions] = useState<AdoptionListing[]>([]);
  const [careEvents, setCareEvents] = useState<CareEvent[]>([]);
  const [stories, setStories] = useState<StoryItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [activeStory, setActiveStory] = useState<StoryItem | null>(null);
  const [savedIds, setSavedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('iamapet-saved');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | null>(null);
  const [menu, setMenu] = useState(false);
  const [petCareMode, setPetCareMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('iamapet-pet-care-mode') === 'true';
    } catch {
      return false;
    }
  });
  const [modeMorphing, setModeMorphing] = useState<'to-pet' | 'to-rescue' | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'All' | Post['tag']>('All');

  // Create Post modal
  const [newPost, setNewPost] = useState(false);
  const [postText, setPostText] = useState('');
  const [postPhoto, setPostPhoto] = useState('');
  const [postTag, setPostTag] = useState<Post['tag']>('Community');
  const [posting, setPosting] = useState(false);

  // SOS flow
  const [sosStep, setSosStep] = useState(0);
  const [photo, setPhoto] = useState('');
  const [species, setSpecies] = useState('Dog');
  const [description, setDescription] = useState('');
  const [area, setArea] = useState('');
  const [sosCoords, setSosCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [createdCaseId, setCreatedCaseId] = useState('');
  const [sosSuggestedNgos, setSosSuggestedNgos] = useState<NearbyPlace[]>([]);
  const [voiceLoading, setVoiceLoading] = useState(false);
  const [voicePlaying, setVoicePlaying] = useState(false);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const voiceCacheRef = useRef<{ text: string; url: string } | null>(null);

  const stopAnimalVoice = () => {
    if (voiceAudioRef.current) {
      voiceAudioRef.current.pause();
      voiceAudioRef.current.currentTime = 0;
      voiceAudioRef.current = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setVoicePlaying(false);
  };

  const handleSpeakAnimalVoice = async (text: string) => {
    if (voicePlaying) {
      stopAnimalVoice();
      return;
    }
    stopAnimalVoice();
    const clean = text.trim();
    if (!clean) return;

    const fallbackSpeak = () => {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.rate = 0.96;
      utter.onend = () => setVoicePlaying(false);
      utter.onerror = () => setVoicePlaying(false);
      setVoicePlaying(true);
      window.speechSynthesis.speak(utter);
    };

    try {
      let dataUrl = voiceCacheRef.current?.text === clean ? voiceCacheRef.current.url : null;
      if (!dataUrl) {
        setVoiceLoading(true);
        dataUrl = await synthesizeAnimalVoice(clean);
        if (dataUrl) {
          voiceCacheRef.current = { text: clean, url: dataUrl };
        }
      }
      setVoiceLoading(false);

      if (dataUrl) {
        const audio = new Audio(dataUrl);
        voiceAudioRef.current = audio;
        audio.onended = () => {
          setVoicePlaying(false);
          voiceAudioRef.current = null;
        };
        audio.onerror = () => {
          voiceAudioRef.current = null;
          setVoicePlaying(false);
          fallbackSpeak();
        };
        setVoicePlaying(true);
        await audio.play();
      } else {
        fallbackSpeak();
      }
    } catch {
      setVoiceLoading(false);
      fallbackSpeak();
    }
  };

  // Adoption inquiry & listing modals
  const [adoptTarget, setAdoptTarget] = useState<AdoptionListing | null>(null);
  const [adoptContact, setAdoptContact] = useState('');
  const [adoptMsg, setAdoptMsg] = useState('');
  const [newAdoptOpen, setNewAdoptOpen] = useState(false);
  const [adoptName, setAdoptName] = useState('');
  const [adoptAge, setAdoptAge] = useState('');
  const [adoptKind, setAdoptKind] = useState('Dog');
  const [adoptCity, setAdoptCity] = useState('');
  const [adoptStory, setAdoptStory] = useState('');
  const [adoptPhoto, setAdoptPhoto] = useState('');

  // Care event modal
  const [newCareOpen, setNewCareOpen] = useState(false);
  const [careTitle, setCareTitle] = useState('');
  const [careCat, setCareCat] = useState<CareEvent['category']>('Feeding drive');
  const [careArea, setCareArea] = useState('');
  const [careDate, setCareDate] = useState('');
  const [careDesc, setCareDesc] = useState('');
  const [editProfileOpen, setEditProfileOpen] = useState(false);

  const notify = (message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 3400);
  };

  useEffect(() => {
    localStorage.setItem('iamapet-saved', JSON.stringify(savedIds));
  }, [savedIds]);

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await ensureUserProfile(nextUser);
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Failed to verify unique email registration';
          notify(msg);
          if (msg.includes('already registered') || msg.includes('valid email')) {
            await logout();
          }
        }
      } else {
        setProfile(null);
        setCases([]);
        setPosts([]);
        setAdoptions([]);
        setCareEvents([]);
        setStories([]);
        setNotifications([]);
      }
    });
  }, []);

  useEffect(() => {
    if (!user) return;
    return subscribeUserProfile(user.uid, setProfile);
  }, [user]);

  useEffect(() => {
    if (!user) {
      if (isLocalDevBypass) {
        let cancelled = false;
        void fetch('/api/bootstrap')
          .then(async (res) => {
            if (!res.ok) throw new Error('Bootstrap unavailable');
            return (await res.json()) as {
              cases?: RescueCase[];
              posts?: Post[];
              stories?: StoryItem[];
              notifications?: NotificationItem[];
              adoptions?: AdoptionListing[];
              careEvents?: CareEvent[];
            };
          })
          .then((data) => {
            if (cancelled) return;
            if (Array.isArray(data.cases) && data.cases.length > 0) setCases(data.cases);
            else setCases(seedCases);
            if (Array.isArray(data.posts) && data.posts.length > 0) setPosts(data.posts);
            else setPosts(seedPosts.map((p, idx) => ({ ...p, id: `local-post-${idx}` })));
            if (Array.isArray(data.stories)) setStories(data.stories);
            if (Array.isArray(data.notifications)) setNotifications(data.notifications);
            if (Array.isArray(data.adoptions) && data.adoptions.length > 0)
              setAdoptions(data.adoptions);
            else setAdoptions(seedAdoptions.map((a, idx) => ({ ...a, id: `local-adopt-${idx}` })));
            if (Array.isArray(data.careEvents) && data.careEvents.length > 0)
              setCareEvents(data.careEvents);
            else setCareEvents(seedCareEvents.map((e, idx) => ({ ...e, id: `local-care-${idx}` })));
          })
          .catch(() => {
            if (cancelled) return;
            setCases((prev) => (prev.length > 0 ? prev : seedCases));
            setPosts((prev) =>
              prev.length > 0
                ? prev
                : seedPosts.map((p, idx) => ({ ...p, id: `local-post-${idx}` }))
            );
            setAdoptions((prev) =>
              prev.length > 0
                ? prev
                : seedAdoptions.map((a, idx) => ({ ...a, id: `local-adopt-${idx}` }))
            );
            setCareEvents((prev) =>
              prev.length > 0
                ? prev
                : seedCareEvents.map((e, idx) => ({ ...e, id: `local-care-${idx}` }))
            );
          });
        return () => {
          cancelled = true;
        };
      }
      return;
    }
    const safeErr = (err: Error) => {
      if (auth?.currentUser) notify(err.message);
    };
    const unsubPosts = subscribePosts(setPosts, safeErr);
    const unsubAdoptions = subscribeAdoptions(setAdoptions);
    const unsubCare = subscribeCareEvents(setCareEvents);
    const unsubCases = subscribeCases(setCases, safeErr);
    const unsubStories = subscribeStories(setStories);
    const unsubNotifications = subscribeNotifications(setNotifications);
    return () => {
      unsubPosts();
      unsubAdoptions();
      unsubCare();
      unsubCases();
      unsubStories();
      unsubNotifications();
    };
  }, [user, isLocalDevBypass]);

  const displayName =
    profile?.displayName ||
    user?.displayName ||
    (user?.isAnonymous ? 'Guest Rescuer' : 'Animal Lover');

  const nav = (p: Page) => {
    setPage(p);
    setMenu(false);
    setNotifOpen(false);
    setSelectedCaseId(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const togglePetCareMode = (forceValue?: boolean, targetPage?: Page) => {
    const next = typeof forceValue === 'boolean' ? forceValue : !petCareMode;
    if (next === petCareMode) {
      if (targetPage) nav(targetPage);
      return;
    }
    setModeMorphing(next ? 'to-pet' : 'to-rescue');
    setMenu(false);
    window.setTimeout(() => {
      setPetCareMode(next);
      try {
        localStorage.setItem('iamapet-pet-care-mode', String(next));
      } catch {
        // ignore storage errors
      }
      if (targetPage) {
        setPage(targetPage);
      } else {
        setPage('home');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 240);
    window.setTimeout(() => {
      setModeMorphing(null);
    }, 860);
  };

  const requireSignedIn = (): boolean => {
    if (user) return true;
    notify('Sign in to continue');
    return false;
  };

  const handleFilePick = async (file: File | undefined, done: (dataUrl: string) => void) => {
    if (!file) return;
    const validationError = validateImageFile(file);
    if (validationError) {
      notify(validationError);
      return;
    }
    try {
      const raw = await fileToDataUrl(file);
      const compressed = await compressImageDataUrl(raw);
      done(compressed);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to read image');
    }
  };

  const fillSosGps = () => {
    if (!navigator.geolocation) {
      notify('Geolocation is unavailable in this browser');
      return;
    }
    notify('Detecting your location name...');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setSosCoords(coords);
        try {
          const geo = await geocodeLocation(coords);
          if (geo.formattedAddress) {
            setArea(geo.formattedAddress);
            notify(`Location set: ${geo.formattedAddress}`);
          } else {
            notify('GPS coordinates captured — please type your street or neighborhood name');
          }
        } catch {
          notify('Could not look up location name — please type your neighborhood or city');
        }
      },
      (geoErr) => notify(geoErr.message || 'Location permission denied'),
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const analyze = async () => {
    if (!photo) {
      setError('Please add an animal photo first.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const data = await analyzeAnimalPhoto({ image: photo, species, description });
      setAssessment(data);
      if (!description.trim()) {
        const autoDesc =
          data.observations?.length > 0
            ? data.observations.join('. ')
            : data.animalVoice || '';
        if (autoDesc) {
          setDescription(autoDesc);
        }
      }
      if (species === 'Unknown' && data.species) {
        const detected = ['Dog', 'Cat', 'Bird', 'Other'].find(
          (s) => s.toLowerCase() === data.species.trim().toLowerCase()
        );
        if (detected) setSpecies(detected);
      }
      setSosStep(1);
    } catch (e) {
      setError(`${(e as Error).message} — You can continue without AI.`);
    } finally {
      setLoading(false);
    }
  };

  const createCase = async () => {
    if (!area.trim()) {
      setError('Enter an approximate location to create a report.');
      return;
    }
    if (!user && !isLocalDevBypass) {
      requireSignedIn();
      return;
    }
    setLoading(true);
    setError('');
    try {
      let id = '';
      if (user) {
        let storedPhoto = '';
        if (photo) {
          const uploaded = await persistImage(photo, user.uid, 'cases');
          storedPhoto = uploaded.url;
        }
        id = await createRescueCase({
          reporterId: user.uid,
          reporterName: displayName,
          species,
          description,
          area: area.trim(),
          lat: sosCoords?.lat,
          lng: sosCoords?.lng,
          photo: storedPhoto || undefined,
          assessment: assessment || undefined,
        });
      } else {
        const res = await fetch('/api/cases', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reporterName: displayName,
            species,
            description,
            area: area.trim(),
            lat: sosCoords?.lat,
            lng: sosCoords?.lng,
            photo: photo || undefined,
            assessment: assessment || undefined,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { id: string; rescueCase: RescueCase };
          id = data.id;
          setCases((prev) => [data.rescueCase, ...prev]);
        } else {
          id = `SOS-${Date.now().toString(36).slice(-5).toUpperCase()}`;
          const localCase: RescueCase = {
            id,
            reporterId: 'local-tester',
            reporterName: displayName,
            species,
            description,
            area: area.trim(),
            lat: sosCoords?.lat,
            lng: sosCoords?.lng,
            status: 'Reported',
            urgency: assessment?.urgency || 'needs_review',
            createdAt: 'Just now',
            createdAtMs: Date.now(),
            photo: photo || undefined,
            assessment: assessment || undefined,
            history: [
              {
                status: 'Reported',
                byName: displayName,
                byUid: 'local-tester',
                note: 'Rescue alert created',
                atMs: Date.now(),
              },
            ],
          };
          setCases((prev) => [localCase, ...prev]);
        }
      }
      setCreatedCaseId(id);
      const suggested = await searchLocalNgos({
        query: sosCoords ? '' : area.trim(),
        lat: sosCoords?.lat,
        lng: sosCoords?.lng,
        limit: 3,
      });
      setSosSuggestedNgos(suggested.items);
      setSosStep(3);
      notify('Rescue report submitted');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create rescue case');
    } finally {
      setLoading(false);
    }
  };

  const handleCaseStatusChange = async (caseId: string, status: CaseStatus) => {
    if (!user) {
      if (!isLocalDevBypass) {
        requireSignedIn();
        return;
      }
      try {
        await fetch(`/api/cases/${encodeURIComponent(caseId)}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status, byName: displayName }),
        });
      } catch {
        // Fall through to local state update
      }
      setCases((prev) =>
        prev.map((c) =>
          c.id === caseId
            ? {
                ...c,
                status,
                assignedTo: displayName,
                history: [
                  ...(c.history || []),
                  {
                    status,
                    byName: displayName,
                    byUid: 'local-tester',
                    note: `Status updated to ${status}`,
                    atMs: Date.now(),
                  },
                ],
              }
            : c
        )
      );
      notify(`Case updated to ${status}`);
      return;
    }
    try {
      await updateCaseStatus({
        caseId,
        status,
        byUid: user.uid,
        byName: profile?.orgName ? `${displayName} (${profile.orgName})` : displayName,
      });
      notify(`Case updated to ${status}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Permission denied updating case');
    }
  };

  const handlePublishPost = async () => {
    if (!requireSignedIn() || !user || !postText.trim()) return;
    setPosting(true);
    try {
      let imageUrl = stockPhotos.dog;
      if (postPhoto) {
        const uploaded = await persistImage(postPhoto, user.uid, 'posts');
        imageUrl = uploaded.url;
      }
      await createPost({
        authorId: user.uid,
        author: displayName,
        image: imageUrl,
        caption: postText.trim(),
        tag: postTag,
      });
      setNewPost(false);
      setPostText('');
      setPostPhoto('');
      nav('home');
      notify('Post published');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to publish post');
    } finally {
      setPosting(false);
    }
  };

  const handleToggleLike = async (post: Post) => {
    if (!requireSignedIn() || !user) return;
    try {
      await togglePostLike(post, user.uid);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update like');
    }
  };

  const handleToggleSave = (postId: string) => {
    setSavedIds((prev) =>
      prev.includes(postId) ? prev.filter((id) => id !== postId) : [postId, ...prev]
    );
  };

  const handleToggleResponderRole = async () => {
    if (!requireSignedIn() || !user) return;
    const nextRole = profile?.role === 'responder' ? 'member' : 'responder';
    try {
      await updateUserProfile(user.uid, { role: nextRole });
      notify(
        nextRole === 'responder'
          ? 'Responder workspace permissions enabled'
          : 'Switched back to community member role'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not switch role');
    }
  };

  const handleSubmitAdoption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireSignedIn() || !user || !adoptTarget) return;
    try {
      await submitAdoptionRequest({
        listingId: adoptTarget.id,
        listingName: adoptTarget.name,
        ownerId: adoptTarget.ownerId,
        applicantId: user.uid,
        applicantName: displayName,
        applicantContact: adoptContact.trim(),
        message: adoptMsg.trim(),
      });
      setAdoptTarget(null);
      setAdoptContact('');
      setAdoptMsg('');
      notify('Adoption inquiry submitted');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not submit inquiry');
    }
  };

  const handleCreateAdoptionListing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireSignedIn() || !user) return;
    try {
      let image = stockPhotos.puppy;
      if (adoptPhoto) {
        image = (await persistImage(adoptPhoto, user.uid, 'adoptions')).url;
      }
      await createAdoptionListing({
        ownerId: user.uid,
        ownerName: displayName,
        name: adoptName.trim(),
        age: adoptAge.trim(),
        kind: adoptKind,
        city: adoptCity.trim(),
        story: adoptStory.trim(),
        image,
      });
      setNewAdoptOpen(false);
      setAdoptName('');
      setAdoptAge('');
      setAdoptCity('');
      setAdoptStory('');
      setAdoptPhoto('');
      notify('Adoption listing published');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create listing');
    }
  };

  const handleCreateCareEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireSignedIn() || !user) return;
    try {
      await createCareEvent({
        organizerId: user.uid,
        organizerName: displayName,
        title: careTitle.trim(),
        category: careCat,
        area: careArea.trim(),
        dateLabel: careDate.trim(),
        description: careDesc.trim(),
      });
      setNewCareOpen(false);
      setCareTitle('');
      setCareArea('');
      setCareDate('');
      setCareDesc('');
      notify('Community care activity created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create care activity');
    }
  };

  const unreadNotifs = useMemo(
    () => notifications.filter((n) => user && !n.readBy?.includes(user.uid)).length,
    [notifications, user]
  );

  const handleMarkAllRead = async () => {
    if (!user) return;
    const unread = notifications.filter((n) => !n.readBy?.includes(user.uid));
    await Promise.all(unread.map((n) => markNotificationRead(n.id, user.uid)));
    notify('All notifications marked as read');
  };

  const currentCase = cases.find((c) => c.id === selectedCaseId) || null;
  const visiblePosts = useMemo(
    () =>
      posts.filter(
        (p) =>
          (filter === 'All' || p.tag === filter) &&
          `${p.caption} ${p.author}`.toLowerCase().includes(query.toLowerCase())
      ),
    [posts, filter, query]
  );

  const tabs: [Page, string, React.ReactNode][] = petCareMode
    ? [
        ['home', 'My Pet', <PawPrint key="pm-home" />],
        ['pet_routine', 'Routine', <CalendarDays key="pm-routine" />],
        ['pet_health', 'Health', <ShieldCheck key="pm-health" />],
        ['pet_coach', 'AI Coach', <Sparkles key="pm-coach" />],
        ['vets', 'Vets', <Stethoscope key="pm-vets" />],
      ]
    : [
        ['home', 'Home', <Home key="home" />],
        ['explore', 'Explore', <Compass key="explore" />],
        ['sos', 'Rescue SOS', <Siren key="sos" />],
        ['vets', 'Vets & NGOs', <Stethoscope key="vets" />],
        ['profile', 'Profile', <UserRound key="profile" />],
      ];

  const side: [Page, string, React.ReactNode][] = petCareMode
    ? [
        ['home', 'My Pet Home', <PawPrint key="p-home" />],
        ['pet_routine', 'Daily Routine', <CalendarDays key="p-routine" />],
        ['pet_health', 'Vaccines & Health', <ShieldCheck key="p-health" />],
        ['pet_coach', 'AI Care Coach', <Sparkles key="p-coach" />],
        ['vets', 'Vets & Pet Shops', <Stethoscope key="p-vets" />],
        ['profile', 'Profile', <UserRound key="p-profile" />],
      ]
    : [
        ['home', 'Home', <Home key="home" />],
        ['explore', 'Explore', <Compass key="explore" />],
        ['sos', 'Rescue SOS', <Siren key="sos" />],
        ['cases', 'Rescue cases', <Activity key="cases" />],
        ['vets', 'Vets & NGOs', <Stethoscope key="vets" />],
        ['ngo', 'NGO dashboard', <HandHeart key="ngo" />],
        ['adoption', 'Adoption', <Heart key="adoption" />],
        ['care', 'Community care', <Users key="care" />],
        ['profile', 'Profile', <UserRound key="profile" />],
      ];

  if (!authReady) {
    return (
      <div className="auth-gate-screen">
        <div className="auth-loading">
          <PawLoader label="Preparing your community..." />
        </div>
      </div>
    );
  }

  if (!user && !isLocalDevBypass) {
    return (
      <div className="auth-gate-screen">
        <SignInPage
          onSuccess={(message) => {
            notify(message);
            nav('home');
          }}
        />
        {toast && (
          <div className="toast">
            <CheckCircle2 size={18} />
            {toast}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`app ${petCareMode ? 'pet-care-mode' : ''}`}>
      {modeMorphing && (
        <div className={`magic-morph-overlay ${modeMorphing}`} aria-hidden="true">
          <div className="magic-wave" />
          <div className="magic-center">
            <span className="magic-sparkle s1">✨</span>
            <span className="magic-sparkle s2">🐾</span>
            <span className="magic-sparkle s3">✨</span>
            <div className="magic-badge">
              <PawPrint size={28} />
              <b>
                {modeMorphing === 'to-pet'
                  ? 'Opening Personal Pet Care...'
                  : 'Returning to Rescue Community...'}
              </b>
            </div>
          </div>
        </div>
      )}
      {menu && <div className="sidebar-backdrop" onClick={() => setMenu(false)} aria-hidden="true" />}
      <aside className={`sidebar ${menu ? 'opened' : ''}`}>
        <div className="sidebar-header">
          <button className="brand" onClick={() => nav('home')}>
            <span className="brandmark">
              <PawPrint size={29} />
            </span>
            <span>
              <b>
                I Am a <em>Pet</em>
              </b>
              <small>
                {petCareMode ? 'Personal Pet Care Sanctuary' : 'Every Life Deserves a Voice.'}
              </small>
            </span>
          </button>
          <button
            className="iconbtn mobile-sidebar-close"
            onClick={() => setMenu(false)}
            aria-label="Close menu"
          >
            <X size={21} />
          </button>
        </div>

        <nav>
          {side.map(([key, label, ico]) => (
            <button
              key={key}
              className={`navitem ${page === key ? 'active' : ''}`}
              onClick={() => {
                nav(key);
                if (key === 'sos') {
                  setSosStep(0);
                  setAssessment(null);
                }
              }}
            >
              {ico}
              <span>{label}</span>
              {key === 'cases' && cases.length > 0 && <i>{cases.length}</i>}
              {key === 'activity' && unreadNotifs > 0 && <i>{unreadNotifs}</i>}
            </button>
          ))}
        </nav>

        <div className="sidebar-note">
          {petCareMode ? (
            <>
              <span>✨</span>
              <b>Spotted a stray?</b>
              <p>Switch to Rescue SOS anytime to help an animal in need.</p>
              <button onClick={() => togglePetCareMode(false, 'sos')}>
                Open Rescue SOS <ArrowRight size={15} />
              </button>
            </>
          ) : (
            <>
              <span>🐾</span>
              <b>Be someone&apos;s hero</b>
              <p>One photo can start a rescue journey.</p>
              <button
                onClick={() => {
                  nav('sos');
                  setSosStep(0);
                }}
              >
                Report a rescue <ArrowRight size={15} />
              </button>
            </>
          )}
        </div>

        <div className="demo-note">
          <ShieldCheck size={16} />
          {petCareMode ? 'Personal pet wellness workspace' : 'Verified community rescue network'}
        </div>
      </aside>

      <div className="mainwrap">
        <header className="topbar">
          <button
            className="iconbtn mobile-menu"
            aria-label={menu ? 'Close menu' : 'Open menu'}
            onClick={() => setMenu(!menu)}
          >
            {menu ? <X size={22} /> : <Menu size={22} />}
          </button>
          <button className="top-brand" onClick={() => nav('home')}>
            <PawPrint size={23} />
            <b>
              I Am a <em>Pet</em>
            </b>
          </button>

          <div className="searchbox">
            <Search size={18} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search stories and communities..."
            />
          </div>

          <div className="top-actions">
            <button
              type="button"
              role="switch"
              aria-checked={petCareMode}
              className={`pet-mode-switch ${petCareMode ? 'on' : ''}`}
              onClick={() => togglePetCareMode()}
              title={petCareMode ? 'Switch back to Rescue Community' : 'Switch to Personal Pet Care'}
            >
              <span className="switch-track">
                <span className="switch-thumb">
                  <PawPrint size={12} />
                </span>
              </span>
              <span className="switch-label">
                {petCareMode ? 'My Pet' : 'I have a pet'}
              </span>
            </button>
            <button
              className={`iconbtn bell-btn ${notifOpen ? 'active' : ''}`}
              onClick={() => setNotifOpen((v) => !v)}
              aria-label="Notifications"
              aria-expanded={notifOpen}
            >
              <Bell size={20} />
              {unreadNotifs > 0 && <span className="bell-badge">{unreadNotifs}</span>}
            </button>
            <button
              className="avatar small"
              onClick={() => nav('profile')}
              title={`${displayName} (signed in)`}
            >
              {displayName.slice(0, 1).toUpperCase()}
            </button>
          </div>
        </header>

        <main className="content page-enter" key={`${petCareMode ? 'pet' : 'rescue'}-${page}`}>
          {petCareMode &&
            (page === 'home' ||
              page === 'pet_routine' ||
              page === 'pet_health' ||
              page === 'pet_coach') && (
              <PetCareHub
                section={
                  page === 'pet_routine'
                    ? 'routine'
                    : page === 'pet_health'
                      ? 'health'
                      : page === 'pet_coach'
                        ? 'coach'
                        : 'overview'
                }
                onOpenVets={() => nav('vets')}
                onSwitchToRescue={(target) => togglePetCareMode(false, target || 'home')}
              />
            )}

          {!petCareMode && page === 'home' && (
            <>
              <section className="hero">
                <div className="hero-copy">
                  <div className="eyebrow">🐾 A COMMUNITY THAT CARES</div>
                  <h1>
                    Every life deserves <em>a voice.</em>
                  </h1>
                  <p>
                    Discover heartwarming stories, hear what an animal may be experiencing, and
                    coordinate local rescue and care.
                  </p>
                  <div className="hero-actions">
                    <button
                      className="primary"
                      onClick={() => {
                        nav('sos');
                        setSosStep(0);
                      }}
                    >
                      <Siren size={17} /> Report a rescue
                    </button>
                    <button className="secondary" onClick={() => nav('vets')}>
                      Find nearby vets <ArrowRight size={16} />
                    </button>
                  </div>
                </div>
                <img src={stockPhotos.buddy} alt="Happy dog" />
              </section>

              <div className="section-heading">
                <div>
                  <span className="eyebrow">WELCOME TO PETVERSE</span>
                  <h2>
                    Stories that bring us together <span>🧡</span>
                  </h2>
                </div>
                <button
                  className="textlink"
                  onClick={() => {
                    if (requireSignedIn()) setNewPost(true);
                  }}
                >
                  <Plus size={17} /> Create post
                </button>
              </div>

              <div className="stories">
                <button
                  className="story story-add"
                  onClick={() => {
                    if (requireSignedIn()) setNewPost(true);
                  }}
                >
                  <span className="story-add-ring">
                    <Plus size={22} />
                  </span>
                  <span>Your story</span>
                </button>
                {stories.map((s) => (
                  <button
                    className="story"
                    key={s.id}
                    onClick={() => setActiveStory(s)}
                  >
                    <img src={s.image} alt={s.title} />
                    <span>{s.title}</span>
                  </button>
                ))}
              </div>

              <div className="searchbox mobile-searchbox">
                <Search size={17} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search stories and communities..."
                />
              </div>

              <div className="feed-layout">
                <div>
                  <div className="filter-row">
                    {(['All', 'Rescue story', 'Adoption', 'Community'] as const).map((x) => (
                      <button
                        key={x}
                        className={`chip ${filter === x ? 'selected' : ''}`}
                        onClick={() => setFilter(x)}
                      >
                        {x}
                      </button>
                    ))}
                  </div>

                  {visiblePosts.map((p) => (
                    <PostCard
                      key={p.id}
                      post={p}
                      currentUid={user?.uid || null}
                      currentUserName={displayName}
                      saved={savedIds.includes(p.id)}
                      onToggleLike={handleToggleLike}
                      onToggleSave={handleToggleSave}
                      onRequireAuth={() => notify('Please sign in first')}
                      onNotify={notify}
                    />
                  ))}

                  {visiblePosts.length === 0 && (
                    <div className="empty">No posts match your search.</div>
                  )}
                </div>

                <aside className="right-column">
                  <div className="side-card">
                    <div className="side-card-title">
                      <b>Rescue impact</b>
                      <span>Live updates</span>
                    </div>
                    <div className="impact-grid">
                      <div>
                        <b>{cases.length}</b>
                        <span>Active feed</span>
                      </div>
                      <div>
                        <b>{cases.filter((c) => c.status === 'Resolved').length}</b>
                        <span>Resolved</span>
                      </div>
                    </div>
                    <button className="outline-wide" onClick={() => nav('cases')}>
                      View rescue cases <ChevronRight size={17} />
                    </button>
                  </div>

                  <div className="side-card">
                    <b>Ways to make a difference</b>
                    <div className="help-option" onClick={() => nav('sos')}>
                      <span className="help-ico sos">
                        <Siren size={19} />
                      </span>
                      <div>
                        <b>Report an animal</b>
                        <small>AI-assisted rescue intake</small>
                      </div>
                      <ChevronRight size={16} />
                    </div>
                    <div className="help-option" onClick={() => nav('vets')}>
                      <span className="help-ico vets">
                        <Stethoscope size={19} />
                      </span>
                      <div>
                        <b>Find nearby vets</b>
                        <small>Search clinics &amp; NGOs</small>
                      </div>
                      <ChevronRight size={16} />
                    </div>
                    <div className="help-option" onClick={() => nav('adoption')}>
                      <span className="help-ico adopt">
                        <Heart size={19} />
                      </span>
                      <div>
                        <b>Adopt a friend</b>
                        <small>Apply for adoption</small>
                      </div>
                      <ChevronRight size={16} />
                    </div>
                    <div className="help-option" onClick={() => nav('care')}>
                      <span className="help-ico care">
                        <HandHeart size={19} />
                      </span>
                      <div>
                        <b>Join community care</b>
                        <small>RSVP to feeding drives</small>
                      </div>
                      <ChevronRight size={16} />
                    </div>
                  </div>
                </aside>
              </div>
            </>
          )}

          {page === 'explore' && (
            <>
              <PageTitle
                eyebrow="DISCOVER PETVERSE"
                title="Explore the community"
                subtitle="Meet wonderful animals, locate veterinary care, and find inspiring rescue stories."
              />
              <div className="explore-grid">
                {[
                  { title: 'Rescue cases', img: stockPhotos.puppy, to: 'cases' as Page },
                  { title: 'Vets & NGOs map', img: stockPhotos.dog, to: 'vets' as Page },
                  { title: 'Adoption', img: stockPhotos.cat, to: 'adoption' as Page },
                  { title: 'Community care', img: stockPhotos.buddy, to: 'care' as Page },
                ].map((x) => (
                  <button key={x.title} className="explore-card" onClick={() => nav(x.to)}>
                    <img src={x.img} alt="" />
                    <span>
                      {x.title}
                      <ArrowRight size={18} />
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          {page === 'vets' && (
            <>
              <PageTitle
                eyebrow="PAN-INDIA DIRECTORY"
                title="Vet hospitals, NGOs, shelters & pet shops"
                subtitle="Find veterinary hospitals, animal rescue NGOs, shelters, and pet shops across India."
              />
              <PlacesPanel defaultArea={profile?.city || ''} />
            </>
          )}

          {page === 'sos' && (
            <>
              <PageTitle
                eyebrow="PETSOS · RESCUE ASSISTANT"
                title="Be their voice when it matters"
                subtitle="Upload a photo, hear what happened in their voice, and report a live rescue case."
              />

              <div className="form-card">
                {sosStep === 0 && (
                  <>
                    <h3>Tell us about the animal</h3>
                    <p className="muted">
                      Upload a photo and describe what you see. Avoid putting yourself or the animal
                      at risk.
                    </p>
                    <label className="upload-box">
                      {photo ? (
                        <img src={photo} alt="Uploaded animal" />
                      ) : (
                        <>
                          <ImagePlus size={34} />
                          <b>Add animal photo</b>
                          <span>Tap camera or gallery · Max 6 MB</span>
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => void handleFilePick(e.target.files?.[0], setPhoto)}
                      />
                    </label>

                    <div className="camera-action-row">
                      <label className="secondary camera-btn">
                        <Camera size={17} /> Take photo (Camera)
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={(e) => void handleFilePick(e.target.files?.[0], setPhoto)}
                        />
                      </label>
                      <label className="secondary camera-btn">
                        <ImagePlus size={17} /> Upload from gallery
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => void handleFilePick(e.target.files?.[0], setPhoto)}
                        />
                      </label>
                    </div>

                    <div className="field-grid">
                      <label className="field">
                        Animal type
                        <select value={species} onChange={(e) => setSpecies(e.target.value)}>
                          <option>Dog</option>
                          <option>Cat</option>
                          <option>Bird</option>
                          <option>Other</option>
                          <option>Unknown</option>
                        </select>
                      </label>
                      <label className="field">
                        Approximate area
                        <div className="input-with-btn">
                          <input
                            value={area}
                            onChange={(e) => setArea(e.target.value)}
                            placeholder="e.g. Indiranagar, Bengaluru"
                          />
                          <button
                            type="button"
                            className="secondary compact-btn"
                            onClick={fillSosGps}
                            title="Use GPS location"
                          >
                            <LocateFixed size={15} /> GPS
                          </button>
                        </div>
                      </label>
                    </div>

                    <label className="field">
                      What&apos;s happening?
                      <textarea
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Describe what you noticed. Is the animal moving, breathing, or visibly injured?"
                        rows={4}
                      />
                    </label>

                    {error && (
                      <div className="error">
                        <AlertTriangle size={17} />
                        {error}
                      </div>
                    )}

                    {loading && <PawLoader compact label="Listening to their story..." />}

                    <div className="form-actions">
                      <button
                        className="secondary"
                        disabled={loading}
                        onClick={() => {
                          setAssessment(null);
                          setSosStep(2);
                        }}
                      >
                        Skip &amp; continue
                      </button>
                      <button className="primary" disabled={loading} onClick={analyze}>
                        <PawPrint size={18} />
                        {loading ? 'Listening to their story...' : 'What happened to me?'}
                      </button>
                    </div>
                  </>
                )}

                {sosStep === 1 && assessment && (
                  <>
                    <div className="assessment-head">
                      <div className="assessment-icon">
                        <PawPrint size={25} />
                      </div>
                      <div>
                        <h3>Hear their story</h3>
                        <span className="muted">
                          {assessment.species} speaking to you
                          {typeof assessment.confidence === 'number'
                            ? ` · Triage confidence ${Math.round(assessment.confidence * 100)}%`
                            : ''}
                        </span>
                      </div>
                    </div>

                    <div className="animal-voice-card">
                      {photo ? (
                        <img
                          className="animal-voice-avatar"
                          src={photo}
                          alt={assessment.species}
                        />
                      ) : (
                        <div className="animal-voice-avatar placeholder">
                          <PawPrint size={26} />
                        </div>
                      )}
                      <div className="animal-speech-bubble">
                        <div className="speech-head">
                          <b>{assessment.species} says:</b>
                          <button
                            type="button"
                            className="voice-speak-btn"
                            disabled={voiceLoading}
                            onClick={() =>
                              void handleSpeakAnimalVoice(
                                assessment.animalVoice ||
                                  assessment.observations.join('. ')
                              )
                            }
                          >
                            <Volume2 size={15} />{' '}
                            {voiceLoading
                              ? 'Generating voice...'
                              : voicePlaying
                                ? 'Stop'
                                : 'Listen'}
                          </button>
                        </div>
                        <p>
                          &ldquo;
                          {assessment.animalVoice ||
                            'Hi friend, thank you for stopping to check on me. Please approach gently and help connect me with a local vet or rescue team.'}
                          &rdquo;
                        </p>
                      </div>
                    </div>

                    {(assessment.careRoute ||
                      typeof assessment.severityScore === 'number' ||
                      typeof assessment.confidence === 'number' ||
                      assessment.escalatedToHuman) && (
                      <div className="triage-signals">
                        {assessment.careRoute && (
                          <span className="triage-chip route">
                            Care route:{' '}
                            {assessment.careRoute === 'emergency_vet'
                              ? 'Emergency vet'
                              : assessment.careRoute === 'ngo_rescue'
                                ? 'NGO rescue team'
                                : 'Community care'}
                          </span>
                        )}
                        {typeof assessment.severityScore === 'number' && (
                          <span className="triage-chip">
                            Severity: {assessment.severityScore}%
                          </span>
                        )}
                        {typeof assessment.confidence === 'number' && (
                          <span className="triage-chip">
                            Confidence: {Math.round(assessment.confidence * 100)}%
                          </span>
                        )}
                        {assessment.escalatedToHuman && (
                          <span className="triage-chip warn">
                            Volunteer review recommended
                          </span>
                        )}
                      </div>
                    )}

                    <div className="warning">
                      <AlertTriangle size={19} /> {assessment.disclaimer}
                    </div>
                    <h4>What you can notice</h4>
                    <ul className="checklist">
                      {assessment.observations.map((x, i) => (
                        <li key={i}>
                          <CheckCircle2 size={17} />
                          {x}
                        </li>
                      ))}
                    </ul>
                    <h4>Suggested urgency</h4>
                    <span className="urgency">{assessment.urgency.replace('_', ' ')}</span>
                    <h4>How you can help me safely</h4>
                    <ul className="checklist">
                      {assessment.guidance.map((x, i) => (
                        <li key={i}>
                          <CheckCircle2 size={17} />
                          {x}
                        </li>
                      ))}
                    </ul>
                    <LiveTriagePanel
                      assessment={assessment}
                      area={area}
                      onUpdateAssessment={(patch) =>
                        setAssessment((prev) => (prev ? { ...prev, ...patch } : prev))
                      }
                      onAppendDescription={(note) => {
                        const clean = note.trim();
                        if (!clean) return;
                        setDescription((prev) =>
                          prev.includes(clean)
                            ? prev
                            : prev.trim()
                              ? `${prev.trim()} ${clean}`
                              : clean
                        );
                      }}
                    />
                    <div className="form-actions">
                      <button className="secondary" onClick={() => setSosStep(0)}>
                        Edit report
                      </button>
                      <button className="primary" onClick={() => setSosStep(2)}>
                        Review &amp; continue <ArrowRight size={16} />
                      </button>
                    </div>
                  </>
                )}

                {sosStep === 2 && (
                  <>
                    <h3>Confirm your rescue report</h3>
                    <div className="summary">
                      {photo && <img src={photo} alt="Rescue animal" />}
                      <div>
                        <b>{species}</b>
                        <p>{description || 'No description provided'}</p>
                        <span>
                          <MapPin size={15} /> {area || 'Location not set'}
                        </span>
                      </div>
                    </div>
                    <div className="notice">
                      <ShieldCheck size={19} /> Submitting creates an active rescue report visible
                      to local responders.
                    </div>
                    <label className="field">
                      Approximate area (required)
                      <input
                        value={area}
                        onChange={(e) => setArea(e.target.value)}
                        placeholder="City, neighborhood"
                      />
                    </label>
                    <label className="field">
                      Description
                      <textarea
                        rows={3}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Describe what happened to the animal"
                      />
                    </label>
                    {error && <div className="error">{error}</div>}
                    <div className="form-actions">
                      <button
                        className="secondary"
                        onClick={() => setSosStep(assessment ? 1 : 0)}
                      >
                        Back
                      </button>
                      <button className="primary" disabled={loading} onClick={createCase}>
                        <Siren size={18} /> {loading ? 'Saving...' : 'Publish SOS case'}
                      </button>
                    </div>
                  </>
                )}

                {sosStep === 3 && (
                  <div className="success-screen">
                    <div className="success-icon">
                      <CheckCircle2 size={45} />
                    </div>
                    <h2>Rescue report submitted!</h2>
                    <p>Your report is live and visible in Rescue Cases.</p>
                    <div className="case-id">{createdCaseId.slice(0, 10).toUpperCase()}</div>
                    <div className="form-actions center">
                      <button
                        className="secondary"
                        onClick={() => {
                          setSosStep(0);
                          setPhoto('');
                          setDescription('');
                          setAssessment(null);
                          setArea('');
                          setSosCoords(null);
                          setError('');
                        }}
                      >
                        New report
                      </button>
                      <button className="primary" onClick={() => nav('cases')}>
                        Track case <ArrowRight size={16} />
                      </button>
                    </div>
                    {sosSuggestedNgos.length > 0 && (
                      <div className="suggested-ngos" style={{ textAlign: 'left', marginTop: 22 }}>
                        <h4>Nearby NGOs you can contact immediately</h4>
                        <div className="places-list">
                          {sosSuggestedNgos.map((ngo) => (
                            <div className="place-card" key={ngo.id}>
                              <div className="place-main">
                                <b>{ngo.name}</b>
                                <small className="place-type">
                                  {[ngo.city, ngo.state].filter(Boolean).join(', ')}
                                  {typeof ngo.distanceKm === 'number'
                                    ? ` · ${ngo.distanceKm.toFixed(1)} km away`
                                    : ''}
                                </small>
                                <div className="place-meta">
                                  {ngo.phone && <a href={`tel:${ngo.phone}`}>{ngo.phone}</a>}
                                  {ngo.mapsUrl && (
                                    <a href={ngo.mapsUrl} target="_blank" rel="noreferrer">
                                      Directions
                                    </a>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {page === 'cases' && (
            <>
              <PageTitle
                eyebrow="RESCUE CENTER"
                title="Rescue case tracking"
                subtitle="Follow rescue reports from first alert through care and recovery."
              />
              {cases.length === 0 ? (
                <EmptyState
                  title="No rescue cases yet"
                  text="Create a rescue report from PetSOS to track it in real time."
                  action="Create a rescue report"
                  onClick={() => nav('sos')}
                />
              ) : (
                <div className="case-grid">
                  {cases.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="case-card"
                      onClick={() => setSelectedCaseId(c.id)}
                    >
                      {c.photo ? (
                        <img src={c.photo} alt="Rescue report" />
                      ) : (
                        <div className="case-placeholder">
                          <PawPrint />
                        </div>
                      )}
                      <div>
                        <span className="case-tag">{c.urgency.replace('_', ' ')}</span>
                        <h3>
                          {c.id.slice(0, 10).toUpperCase()} · {c.species}
                        </h3>
                        <p>{c.description || 'Animal rescue report'}</p>
                        <small>
                          <MapPin size={13} /> {c.area}
                        </small>
                        <strong>{c.status}</strong>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {page === 'ngo' && (
            <>
              <PageTitle
                eyebrow="RESPONDER WORKSPACE"
                title="NGO & volunteer dashboard"
                subtitle="Click any rescue case to inspect full details, nearby NGOs, and update status."
              />
              <div className="notice responder-bar">
                <ShieldCheck size={18} />
                <div>
                  {user ? (
                    <>
                      Current role: <b>{profile?.role || 'member'}</b>{' '}
                      {profile?.verifiedNgo ? '· Verified NGO' : '· Self-serve responder toggle'}
                    </>
                  ) : isLocalDevBypass ? (
                    <>
                      Current role: <b>responder (local test mode)</b>
                    </>
                  ) : (
                    'Sign in to access responder controls.'
                  )}
                </div>
                {user && (
                  <button className="secondary compact-btn" onClick={handleToggleResponderRole}>
                    {profile?.role === 'responder'
                      ? 'Switch to Member'
                      : 'Enable Responder Role'}
                  </button>
                )}
              </div>

              <div className="stats">
                <div>
                  <span>New reports</span>
                  <b>{cases.filter((c) => c.status === 'Reported').length}</b>
                  <Siren />
                </div>
                <div>
                  <span>Active cases</span>
                  <b>
                    {cases.filter((c) => c.status !== 'Reported' && c.status !== 'Resolved').length}
                  </b>
                  <Activity />
                </div>
                <div>
                  <span>Resolved</span>
                  <b>{cases.filter((c) => c.status === 'Resolved').length}</b>
                  <CheckCircle2 />
                </div>
              </div>

              <div className="panel">
                <h3>Incoming rescue requests ({cases.length})</h3>
                {!user && !isLocalDevBypass ? (
                  <p className="muted">Sign in to view and manage incoming rescue requests.</p>
                ) : cases.length === 0 ? (
                  <p className="muted">No reports yet. Create one from PetSOS.</p>
                ) : (
                  cases.map((c) => {
                    const canUpdate =
                      isLocalDevBypass ||
                      profile?.role === 'responder' ||
                      c.reporterId === user?.uid;
                    return (
                      <div
                        className="ngo-row clickable"
                        key={c.id}
                        onClick={() => setSelectedCaseId(c.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') setSelectedCaseId(c.id);
                        }}
                      >
                        <div className="ngo-paw">
                          <PawPrint />
                        </div>
                        <div>
                          <b>
                            {c.id.slice(0, 10).toUpperCase()} · {c.species}
                          </b>
                          <small>
                            {c.area} · {c.status} · Reported by {c.reporterName}
                          </small>
                        </div>
                        <select
                          aria-label={`Update status for ${c.id}`}
                          disabled={!canUpdate}
                          value={c.status}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            e.stopPropagation();
                            void handleCaseStatusChange(c.id, e.target.value as CaseStatus);
                          }}
                        >
                          {(['Reported', 'Accepted', 'In transit', 'Under care', 'Resolved'] as CaseStatus[]).map(
                            (x) => (
                              <option key={x}>{x}</option>
                            )
                          )}
                        </select>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {page === 'adoption' && (
            <>
              <div className="section-heading">
                <PageTitle
                  eyebrow="FIND A FOREVER FRIEND"
                  title="Adopt love, change a life"
                  subtitle="Discover animals waiting for a loving, forever home."
                />
                <button
                  className="primary"
                  onClick={() => {
                    if (requireSignedIn()) setNewAdoptOpen(true);
                  }}
                >
                  <Plus size={17} /> Post for adoption
                </button>
              </div>
              <div className="adopt-grid">
                {adoptions.map((a) => (
                  <article className="adopt-card" key={a.id}>
                    <img src={a.image} alt={a.name} />
                    <div>
                      <h3>
                        {a.name} <Heart size={18} />
                      </h3>
                      <p>
                        {a.kind} · {a.age} · {a.city}
                      </p>
                      <p className="muted">{a.story}</p>
                      <button
                        onClick={() => {
                          if (requireSignedIn()) setAdoptTarget(a);
                        }}
                      >
                        Meet {a.name} <ArrowRight size={16} />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}

          {page === 'care' && (
            <>
              <PageTitle
                eyebrow="TOGETHER WE CARE"
                title="Community care"
                subtitle="Organize local feeding drives, vaccination camps, and care schedules."
              />
              <div className="care-hero">
                <img src={stockPhotos.dog} alt="Community animal" />
                <div>
                  <span className="eyebrow">COMMUNITY EVENTS</span>
                  <h2>Small actions. Big impact.</h2>
                  <p>
                    Organize feeding drives, support sterilization initiatives, and RSVP with your
                    neighborhood.
                  </p>
                  <button
                    className="primary"
                    onClick={() => {
                      if (requireSignedIn()) setNewCareOpen(true);
                    }}
                  >
                    Create an activity <Plus size={17} />
                  </button>
                </div>
              </div>

              <div className="care-grid">
                {[
                  {
                    icon: <HandHeart />,
                    name: 'Feeding drives',
                    text: 'Coordinate food and water support',
                  },
                  {
                    icon: <Stethoscope />,
                    name: 'Veterinary care',
                    text: 'Keep community animals healthy',
                  },
                  {
                    icon: <CalendarDays />,
                    name: 'Care schedules',
                    text: 'Plan neighborhood activities',
                  },
                ].map((x) => (
                  <div className="panel" key={x.name}>
                    <div className="care-icon">{x.icon}</div>
                    <h3>{x.name}</h3>
                    <p className="muted">{x.text}</p>
                  </div>
                ))}
              </div>

              <div className="panel">
                <h3>Upcoming community drives</h3>
                {careEvents.length === 0 ? (
                  <p className="muted">No drives scheduled yet.</p>
                ) : (
                  careEvents.map((ev) => {
                    const joined = Boolean(user && ev.participants?.includes(user.uid));
                    return (
                      <div className="ngo-row" key={ev.id}>
                        <div className="care-icon">
                          <CalendarDays />
                        </div>
                        <div>
                          <b>
                            {ev.title} · {ev.category}
                          </b>
                          <small>
                            {ev.area} · {ev.dateLabel} · {ev.participants?.length || 0} going
                          </small>
                        </div>
                        <button
                          className={joined ? 'secondary compact-btn' : 'primary compact-btn'}
                          onClick={() => {
                            if (requireSignedIn() && user) {
                              void toggleJoinCareEvent(ev, user.uid);
                            }
                          }}
                        >
                          {joined ? 'Joined ✓' : 'Join drive'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {page === 'profile' && (
            <>
              <PageTitle
                eyebrow="YOUR SPACE"
                title="My profile"
                subtitle="Your community identity, responder status, and saved stories."
              />
                  <div className="profile-card">
                    <div className="profile-avatar">
                      {displayName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="profile-meta">
                      <h2>{displayName}</h2>
                      <p>{profile?.bio || 'Here for every paw 🧡'}</p>
                      <span>
                        {user?.email || 'Local test mode'}
                        {profile?.city ? ` · ${profile.city}` : ''} ·{' '}
                        {profile?.role === 'responder'
                          ? profile.orgName || 'Volunteer / Responder'
                          : 'Community member'}
                      </span>
                    </div>
                    {user && (
                      <button
                        className="secondary compact-btn"
                        onClick={() => void logout().then(() => notify('Signed out'))}
                      >
                        <LogOut size={15} /> Sign out
                      </button>
                    )}
                  </div>

                  <div className="stats">
                    <div>
                      <span>Rescue reports</span>
                      <b>{user ? cases.filter((c) => c.reporterId === user.uid).length : 0}</b>
                      <Siren />
                    </div>
                    <div>
                      <span>My posts</span>
                      <b>{user ? posts.filter((p) => p.authorId === user.uid).length : 0}</b>
                      <MessageCircle />
                    </div>
                    <div>
                      <span>Saved posts</span>
                      <b>{savedIds.length}</b>
                      <Heart />
                    </div>
                  </div>

                  <div className="panel">
                    <h3>Quick actions</h3>
                    <button className="profile-link" onClick={() => setEditProfileOpen(true)}>
                      Complete / edit profile details <ChevronRight />
                    </button>
                    <button className="profile-link" onClick={() => nav('cases')}>
                      My rescue reports <ChevronRight />
                    </button>
                    <button className="profile-link" onClick={() => setNewPost(true)}>
                      Create a community post <ChevronRight />
                    </button>
                    <button className="profile-link" onClick={handleToggleResponderRole}>
                      {profile?.role === 'responder'
                        ? 'Disable responder dashboard role'
                        : 'Enable responder dashboard role'}{' '}
                      <ChevronRight />
                    </button>
                    <button className="profile-link" onClick={() => nav('vets')}>
                      Find nearby vets &amp; NGOs <ChevronRight />
                    </button>
                  </div>
                </>
              )}
        </main>

        <nav className="bottomnav">
          {tabs.map(([key, label, ico]) => (
            <button
              key={key}
              className={page === key ? 'active' : ''}
              onClick={() => {
                nav(key);
                if (key === 'sos') setSosStep(0);
              }}
            >
              {ico}
              <span>{label}</span>
              {key === 'activity' && unreadNotifs > 0 && <em className="tab-dot" />}
            </button>
          ))}
        </nav>
      </div>

      {/* Notifications Popup */}
      {notifOpen && (
        <>
          <div
            className="notif-backdrop"
            onClick={() => setNotifOpen(false)}
            aria-hidden="true"
          />
          <div className="notif-popover" role="dialog" aria-label="Notifications">
            <div className="notif-popover-head">
              <div>
                <h3>Notifications</h3>
                {unreadNotifs > 0 && <small>{unreadNotifs} unread</small>}
              </div>
              <div className="notif-popover-actions">
                {unreadNotifs > 0 && (
                  <button
                    type="button"
                    className="textlink"
                    onClick={() => void handleMarkAllRead()}
                  >
                    Mark all read
                  </button>
                )}
                <button
                  type="button"
                  className="iconbtn"
                  onClick={() => setNotifOpen(false)}
                  aria-label="Close notifications"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="notif-popover-list">
              {notifications.length === 0 && cases.length === 0 ? (
                <p className="muted" style={{ padding: '16px 6px', textAlign: 'center' }}>
                  You&apos;re all caught up!
                </p>
              ) : (
                <>
                  {notifications.map((n) => {
                    const isRead = Boolean(user && n.readBy?.includes(user.uid));
                    return (
                      <button
                        key={n.id}
                        className={`activity-row activity-btn ${isRead ? '' : 'unread'}`}
                        onClick={() => {
                          if (user && !isRead) void markNotificationRead(n.id, user.uid);
                          setNotifOpen(false);
                          nav(n.targetPage);
                        }}
                      >
                        <div className="care-icon">
                          <Bell size={16} />
                        </div>
                        <div className="activity-body">
                          <div className="activity-top">
                            <b>{n.title}</b>
                            <small>{n.timeLabel}</small>
                          </div>
                          <p className="muted">{n.body}</p>
                        </div>
                        {!isRead && <span className="unread-dot" aria-label="Unread" />}
                      </button>
                    );
                  })}
                  {cases.slice(0, 4).map((c) => (
                    <button
                      key={`case-${c.id}`}
                      className="activity-row activity-btn"
                      onClick={() => {
                        setNotifOpen(false);
                        nav('cases');
                        setSelectedCaseId(c.id);
                      }}
                    >
                      <div className="care-icon">
                        <Siren size={16} />
                      </div>
                      <div className="activity-body">
                        <div className="activity-top">
                          <b>
                            {c.species} · {c.status}
                          </b>
                          <small>Rescue</small>
                        </div>
                        <p className="muted">{c.area}</p>
                      </div>
                    </button>
                  ))}
                </>
              )}
            </div>
          </div>
        </>
      )}

      {/* Story Viewer Modal */}
      {activeStory && (
        <div className="modal-backdrop" onClick={() => setActiveStory(null)}>
          <div className="modal story-modal" onClick={(e) => e.stopPropagation()}>
            <div className="story-progress">
              <span />
            </div>
            <div className="modal-head">
              <div>
                <b>{activeStory.author}</b>
                <small className="story-loc">
                  {activeStory.tag} · {activeStory.location}
                </small>
              </div>
              <button
                className="iconbtn"
                onClick={() => setActiveStory(null)}
                aria-label="Close story"
              >
                <X />
              </button>
            </div>
            <img className="story-modal-img" src={activeStory.image} alt={activeStory.title} />
            <h3>{activeStory.title}</h3>
            <p>{activeStory.caption}</p>
            {activeStory.ctaPage && (
              <button
                className="primary full"
                onClick={() => {
                  const target = activeStory.ctaPage!;
                  setActiveStory(null);
                  nav(target);
                }}
              >
                {activeStory.ctaLabel || 'Explore'} <ArrowRight size={16} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Create Post Modal */}
      {newPost && (
        <div className="modal-backdrop" onClick={() => setNewPost(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Create a post</h3>
              <button className="iconbtn" onClick={() => setNewPost(false)}>
                <X />
              </button>
            </div>
            <p className="muted">Share a rescue story or a moment with your animal community.</p>
            <label className="upload-box compact">
              {postPhoto ? (
                <img src={postPhoto} alt="Post preview" />
              ) : (
                <>
                  <Camera />
                  <span>Add a photo</span>
                </>
              )}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void handleFilePick(e.target.files?.[0], setPostPhoto)}
              />
            </label>
            <div className="camera-action-row compact">
              <label className="secondary camera-btn">
                <Camera size={16} /> Camera
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => void handleFilePick(e.target.files?.[0], setPostPhoto)}
                />
              </label>
              <label className="secondary camera-btn">
                <ImagePlus size={16} /> Gallery
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => void handleFilePick(e.target.files?.[0], setPostPhoto)}
                />
              </label>
            </div>
            <label className="field">
              Category
              <select
                value={postTag}
                onChange={(e) => setPostTag(e.target.value as Post['tag'])}
              >
                <option value="Community">Community</option>
                <option value="Rescue story">Rescue story</option>
                <option value="Adoption">Adoption</option>
              </select>
            </label>
            <textarea
              value={postText}
              onChange={(e) => setPostText(e.target.value)}
              placeholder="What's happening in your animal world?"
              rows={4}
            />
            {posting && <PawLoader compact label="Publishing your story..." />}
            <button
              className="primary full"
              disabled={posting || !postText.trim()}
              onClick={handlePublishPost}
            >
              <Send size={17} /> {posting ? 'Publishing...' : 'Publish post'}
            </button>
          </div>
        </div>
      )}

      {/* Adoption Inquiry Modal */}
      {adoptTarget && (
        <div className="modal-backdrop" onClick={() => setAdoptTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Meet {adoptTarget.name}</h3>
              <button className="iconbtn" onClick={() => setAdoptTarget(null)}>
                <X />
              </button>
            </div>
            <p className="muted">
              Send an adoption inquiry to {adoptTarget.ownerName} ({adoptTarget.city}).
            </p>
            <form onSubmit={handleSubmitAdoption}>
              <label className="field">
                Phone or email
                <input
                  required
                  value={adoptContact}
                  onChange={(e) => setAdoptContact(e.target.value)}
                  placeholder="How can the shelter reach you?"
                />
              </label>
              <label className="field">
                Tell us about your home
                <textarea
                  required
                  rows={4}
                  value={adoptMsg}
                  onChange={(e) => setAdoptMsg(e.target.value)}
                  placeholder="Experience with pets, living space, family members..."
                />
              </label>
              <button type="submit" className="primary full">
                Submit adoption inquiry
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Create Adoption Listing Modal */}
      {newAdoptOpen && (
        <div className="modal-backdrop" onClick={() => setNewAdoptOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Post animal for adoption</h3>
              <button className="iconbtn" onClick={() => setNewAdoptOpen(false)}>
                <X />
              </button>
            </div>
            <form onSubmit={handleCreateAdoptionListing}>
              <label className="upload-box compact">
                {adoptPhoto ? (
                  <img src={adoptPhoto} alt="Adoption preview" />
                ) : (
                  <>
                    <Camera />
                    <span>Add photo</span>
                  </>
                )}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => void handleFilePick(e.target.files?.[0], setAdoptPhoto)}
                />
              </label>
              <div className="field-grid">
                <label className="field">
                  Name
                  <input required value={adoptName} onChange={(e) => setAdoptName(e.target.value)} />
                </label>
                <label className="field">
                  Age
                  <input
                    required
                    value={adoptAge}
                    onChange={(e) => setAdoptAge(e.target.value)}
                    placeholder="e.g. 8 months"
                  />
                </label>
              </div>
              <div className="field-grid">
                <label className="field">
                  Species
                  <select value={adoptKind} onChange={(e) => setAdoptKind(e.target.value)}>
                    <option>Dog</option>
                    <option>Cat</option>
                    <option>Other</option>
                  </select>
                </label>
                <label className="field">
                  City
                  <input required value={adoptCity} onChange={(e) => setAdoptCity(e.target.value)} />
                </label>
              </div>
              <label className="field">
                Story &amp; health notes
                <textarea
                  required
                  rows={3}
                  value={adoptStory}
                  onChange={(e) => setAdoptStory(e.target.value)}
                />
              </label>
              <button type="submit" className="primary full">
                Publish listing
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Create Care Event Modal */}
      {newCareOpen && (
        <div className="modal-backdrop" onClick={() => setNewCareOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>Create care activity</h3>
              <button className="iconbtn" onClick={() => setNewCareOpen(false)}>
                <X />
              </button>
            </div>
            <form onSubmit={handleCreateCareEvent}>
              <label className="field">
                Activity title
                <input
                  required
                  value={careTitle}
                  onChange={(e) => setCareTitle(e.target.value)}
                  placeholder="e.g. Sunday Morning Feeding Drive"
                />
              </label>
              <div className="field-grid">
                <label className="field">
                  Category
                  <select
                    value={careCat}
                    onChange={(e) => setCareCat(e.target.value as CareEvent['category'])}
                  >
                    <option>Feeding drive</option>
                    <option>Veterinary care</option>
                    <option>Care schedule</option>
                  </select>
                </label>
                <label className="field">
                  When
                  <input
                    required
                    value={careDate}
                    onChange={(e) => setCareDate(e.target.value)}
                    placeholder="e.g. Sunday · 8:00 AM"
                  />
                </label>
              </div>
              <label className="field">
                Area
                <input
                  required
                  value={careArea}
                  onChange={(e) => setCareArea(e.target.value)}
                  placeholder="Neighborhood, City"
                />
              </label>
              <label className="field">
                Details
                <textarea
                  required
                  rows={3}
                  value={careDesc}
                  onChange={(e) => setCareDesc(e.target.value)}
                />
              </label>
              <button type="submit" className="primary full">
                Create activity
              </button>
            </form>
          </div>
        </div>
      )}

      {profile && (!profile.onboardingCompleted || editProfileOpen) && (
        <CompleteSignUpModal
          profile={profile}
          onDone={(msg) => {
            setEditProfileOpen(false);
            notify(msg);
          }}
        />
      )}

      {currentCase && (
        <CaseDetailPanel
          rescueCase={currentCase}
          onClose={() => setSelectedCaseId(null)}
          canUpdate={
            isLocalDevBypass ||
            profile?.role === 'responder' ||
            currentCase.reporterId === user?.uid
          }
          onStatusChange={(status) => void handleCaseStatusChange(currentCase.id, status)}
        />
      )}

      {toast && (
        <div className="toast">
          <CheckCircle2 size={18} />
          {toast}
        </div>
      )}
    </div>
  );
}
