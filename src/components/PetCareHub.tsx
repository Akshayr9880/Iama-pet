import React, { useEffect, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  Heart,
  PawPrint,
  Plus,
  Send,
  Sparkles,
  Stethoscope,
  Syringe,
  Trash2,
} from 'lucide-react';
import { triageFollowUp } from '../lib/api';
import { stockPhotos } from '../lib/seedData';
import type { Page } from '../types';
import { PawLoader } from './PawLoader';

interface PetProfile {
  id: string;
  name: string;
  species: 'Dog' | 'Cat' | 'Bird' | 'Rabbit' | 'Other';
  breed: string;
  age: string;
  weight: string;
  photo: string;
}

interface CareTask {
  id: string;
  label: string;
  time: string;
  done: boolean;
}

interface HealthReminder {
  id: string;
  title: string;
  due: string;
  done: boolean;
}

const DEFAULT_PETS: PetProfile[] = [
  {
    id: 'pet-1',
    name: 'Sheru',
    species: 'Dog',
    breed: 'Indian Pariah (Indie)',
    age: '2 yrs',
    weight: '14 kg',
    photo: stockPhotos.dog,
  },
];

const DEFAULT_TASKS: CareTask[] = [
  { id: 't1', label: 'Morning meal & fresh water', time: '8:00 AM', done: true },
  { id: 't2', label: 'Morning walk / stretch', time: '8:30 AM', done: false },
  { id: 't3', label: 'Midday cool water refill', time: '2:00 PM', done: false },
  { id: 't4', label: 'Evening play & coat check', time: '6:00 PM', done: false },
  { id: 't5', label: 'Dinner & calm bedtime check', time: '8:30 PM', done: false },
];

const DEFAULT_REMINDERS: HealthReminder[] = [
  { id: 'r1', title: 'Annual Anti-Rabies Booster', due: 'Due next month', done: false },
  { id: 'r2', title: 'DHPPi / 7-in-1 Vaccine', due: 'Up to date', done: true },
  { id: 'r3', title: 'Quarterly Deworming', due: 'In 12 days', done: false },
  { id: 'r4', title: 'Tick & Flea Spot-On Check', due: 'This weekend', done: false },
];

const QUICK_CARE_PROMPTS = [
  'Safe homemade Indian foods for my pet?',
  'How to keep my pet cool in summer heat?',
  'My pet is eating less than usual today',
  'Vaccination & deworming schedule',
];

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function PetCareHub({
  section = 'overview',
  onOpenVets,
  onSwitchToRescue,
}: {
  section?: 'overview' | 'routine' | 'health' | 'coach';
  onOpenVets: () => void;
  onSwitchToRescue: (target?: Page) => void;
}) {
  const [pets, setPets] = useState<PetProfile[]>(() => loadJson('iamapet-my-pets', DEFAULT_PETS));
  const [activePetId, setActivePetId] = useState<string>(() => pets[0]?.id || 'pet-1');
  const [tasks, setTasks] = useState<CareTask[]>(() => loadJson('iamapet-my-tasks', DEFAULT_TASKS));
  const [reminders, setReminders] = useState<HealthReminder[]>(() =>
    loadJson('iamapet-my-reminders', DEFAULT_REMINDERS)
  );

  // Add pet form
  const [addingPet, setAddingPet] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSpecies, setNewSpecies] = useState<PetProfile['species']>('Dog');
  const [newBreed, setNewBreed] = useState('');
  const [newAge, setNewAge] = useState('');
  const [newWeight, setNewWeight] = useState('');

  // Add reminder form
  const [newRemTitle, setNewRemTitle] = useState('');
  const [newRemDue, setNewRemDue] = useState('');

  // Pet Care AI Coach
  const [coachInput, setCoachInput] = useState('');
  const [coachBusy, setCoachBusy] = useState(false);
  const [coachError, setCoachError] = useState('');
  const [coachAnswer, setCoachAnswer] = useState<{
    question: string;
    doNow: string;
    avoid: string;
    tips: string[];
  } | null>(null);

  useEffect(() => {
    localStorage.setItem('iamapet-my-pets', JSON.stringify(pets));
  }, [pets]);

  useEffect(() => {
    localStorage.setItem('iamapet-my-tasks', JSON.stringify(tasks));
  }, [tasks]);

  useEffect(() => {
    localStorage.setItem('iamapet-my-reminders', JSON.stringify(reminders));
  }, [reminders]);

  const activePet = pets.find((p) => p.id === activePetId) || pets[0];
  const completedCount = tasks.filter((t) => t.done).length;
  const progressPct = tasks.length ? Math.round((completedCount / tasks.length) * 100) : 0;

  const handleAddPet = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const photo =
      newSpecies === 'Cat'
        ? stockPhotos.cat
        : newSpecies === 'Dog'
          ? stockPhotos.puppy
          : stockPhotos.buddy;
    const created: PetProfile = {
      id: `pet-${Date.now()}`,
      name: newName.trim(),
      species: newSpecies,
      breed: newBreed.trim() || `${newSpecies} companion`,
      age: newAge.trim() || '1 yr',
      weight: newWeight.trim() || '—',
      photo,
    };
    setPets((prev) => [...prev, created]);
    setActivePetId(created.id);
    setNewName('');
    setNewBreed('');
    setNewAge('');
    setNewWeight('');
    setAddingPet(false);
  };

  const handleAddReminder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRemTitle.trim()) return;
    setReminders((prev) => [
      {
        id: `rem-${Date.now()}`,
        title: newRemTitle.trim(),
        due: newRemDue.trim() || 'Upcoming',
        done: false,
      },
      ...prev,
    ]);
    setNewRemTitle('');
    setNewRemDue('');
  };

  const askCoach = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || coachBusy) return;
    setCoachBusy(true);
    setCoachError('');
    setCoachInput('');
    try {
      const res = await triageFollowUp({
        species: `${activePet.species} (${activePet.breed}, ${activePet.age})`,
        observations: [`Personal pet care question for ${activePet.name}`],
        urgency: 'routine',
        history: [{ question: `Personal pet care for ${activePet.name}`, answer: q }],
      });
      setCoachAnswer({
        question: q,
        doNow: res.immediateAction || res.assistantReply,
        avoid: res.whatNotToDo,
        tips: res.guidance.slice(0, 4),
      });
    } catch (err) {
      setCoachError(err instanceof Error ? err.message : 'Could not fetch pet care tip right now.');
    } finally {
      setCoachBusy(false);
    }
  };

  return (
    <div className="petcare-hub">
      {section === 'overview' && (
        <section className="petcare-hero">
          <div className="petcare-hero-copy">
            <div className="petcare-eyebrow">
              <Sparkles size={14} /> PERSONAL PET CARE SPACE
            </div>
            <h1>
              Caring for <em>{activePet.name}</em>, made effortless.
            </h1>
            <p>
              Track daily routines, stay ahead of vaccines, and get instant safe guidance tailored to
              your pet—all in one calm space.
            </p>
            <div className="petcare-hero-actions">
              <button type="button" className="primary petcare-btn" onClick={onOpenVets}>
                <Stethoscope size={17} /> Find nearby vets &amp; shops
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => onSwitchToRescue('sos')}
              >
                <PawPrint size={16} /> Spotted a stray? Rescue SOS
              </button>
            </div>
          </div>
          <div className="petcare-profile-card">
            <img src={activePet.photo} alt={activePet.name} />
            <div className="petcare-profile-meta">
              <b>{activePet.name}</b>
              <span>
                {activePet.breed} · {activePet.age}
              </span>
              <small>Weight: {activePet.weight}</small>
            </div>
          </div>
        </section>
      )}

      <div className="petcare-pet-strip">
        {pets.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`pet-pill ${p.id === activePet.id ? 'active' : ''}`}
            onClick={() => setActivePetId(p.id)}
          >
            <img src={p.photo} alt="" />
            <span>{p.name}</span>
          </button>
        ))}
        <button
          type="button"
          className="pet-pill add"
          onClick={() => setAddingPet((v) => !v)}
        >
          <Plus size={15} /> Add pet
        </button>
      </div>

      {addingPet && (
        <form className="card petcare-add-form" onSubmit={handleAddPet}>
          <h4>Add your pet</h4>
          <div className="field-grid">
            <label className="field">
              Pet name
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Chiku, Bruno, Milo"
                required
              />
            </label>
            <label className="field">
              Species
              <select
                value={newSpecies}
                onChange={(e) => setNewSpecies(e.target.value as PetProfile['species'])}
              >
                <option value="Dog">Dog</option>
                <option value="Cat">Cat</option>
                <option value="Bird">Bird</option>
                <option value="Rabbit">Rabbit</option>
                <option value="Other">Other</option>
              </select>
            </label>
            <label className="field">
              Breed
              <input
                value={newBreed}
                onChange={(e) => setNewBreed(e.target.value)}
                placeholder="e.g. Indie, Labrador, Persian"
              />
            </label>
            <label className="field">
              Age &amp; Weight
              <div className="input-with-btn">
                <input
                  value={newAge}
                  onChange={(e) => setNewAge(e.target.value)}
                  placeholder="2 yrs"
                />
                <input
                  value={newWeight}
                  onChange={(e) => setNewWeight(e.target.value)}
                  placeholder="12 kg"
                />
              </div>
            </label>
          </div>
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setAddingPet(false)}>
              Cancel
            </button>
            <button type="submit" className="primary petcare-btn">
              <Heart size={15} /> Save pet profile
            </button>
          </div>
        </form>
      )}

      {(section === 'overview' || section === 'routine' || section === 'health') && (
        <div className={section === 'overview' ? 'petcare-grid' : 'petcare-single'}>
          {(section === 'overview' || section === 'routine') && (
            <section className="card petcare-panel">
              <div className="petcare-panel-head">
                <div>
                  <h3>
                    <CalendarDays size={18} /> Today&apos;s care routine for {activePet.name}
                  </h3>
                  <span className="muted">
                    {completedCount} of {tasks.length} completed ({progressPct}%)
                  </span>
                </div>
                <span className="petcare-progress-badge">{progressPct}%</span>
              </div>
              <div className="petcare-progress-bar">
                <div style={{ width: `${progressPct}%` }} />
              </div>
              <div className="petcare-task-list">
                {tasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`petcare-task ${t.done ? 'done' : ''}`}
                    onClick={() =>
                      setTasks((prev) =>
                        prev.map((item) => (item.id === t.id ? { ...item, done: !item.done } : item))
                      )
                    }
                  >
                    <CheckCircle2 size={18} />
                    <div>
                      <b>{t.label}</b>
                      <small>{t.time}</small>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {(section === 'overview' || section === 'health') && (
            <section className="card petcare-panel">
              <div className="petcare-panel-head">
                <div>
                  <h3>
                    <Syringe size={18} /> Vaccines &amp; health schedule
                  </h3>
                  <span className="muted">Tap to mark complete or add a reminder</span>
                </div>
              </div>
              <div className="petcare-task-list">
                {reminders.map((r) => (
                  <div key={r.id} className={`petcare-reminder ${r.done ? 'done' : ''}`}>
                    <button
                      type="button"
                      className="petcare-reminder-main"
                      onClick={() =>
                        setReminders((prev) =>
                          prev.map((item) => (item.id === r.id ? { ...item, done: !item.done } : item))
                        )
                      }
                    >
                      <CheckCircle2 size={17} />
                      <div>
                        <b>{r.title}</b>
                        <small>{r.due}</small>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="iconbtn"
                      aria-label="Remove reminder"
                      onClick={() => setReminders((prev) => prev.filter((item) => item.id !== r.id))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
              <form className="petcare-inline-form" onSubmit={handleAddReminder}>
                <input
                  value={newRemTitle}
                  onChange={(e) => setNewRemTitle(e.target.value)}
                  placeholder="Add vaccine or vet visit..."
                />
                <input
                  value={newRemDue}
                  onChange={(e) => setNewRemDue(e.target.value)}
                  placeholder="When?"
                  className="due-input"
                />
                <button type="submit" className="primary petcare-btn compact-btn">
                  <Plus size={15} />
                </button>
              </form>
            </section>
          )}
        </div>
      )}

      {(section === 'overview' || section === 'coach') && (
        <section className="card petcare-coach">
        <div className="petcare-panel-head">
          <div>
            <h3>
              <Sparkles size={18} /> Personal Pet Care Coach
            </h3>
            <span className="muted">
              Ask anything about {activePet.name}&apos;s food, habits, heat safety, or daily care.
            </span>
          </div>
        </div>

        <div className="qa-chips">
          {QUICK_CARE_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              className="qa-chip petcare-chip"
              disabled={coachBusy}
              onClick={() => void askCoach(q)}
            >
              {q}
            </button>
          ))}
        </div>

        <form
          className="qa-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            void askCoach(coachInput);
          }}
        >
          <input
            value={coachInput}
            onChange={(e) => setCoachInput(e.target.value)}
            placeholder={`Ask about ${activePet.name}'s care...`}
            disabled={coachBusy}
          />
          <button
            type="submit"
            className="primary petcare-btn compact-btn"
            disabled={coachBusy || !coachInput.trim()}
          >
            <Send size={15} />
          </button>
        </form>

        {coachBusy && <PawLoader compact label={`Thinking about ${activePet.name}...`} />}
        {coachError && <div className="error">{coachError}</div>}

        {coachAnswer && (
          <div className="petcare-coach-answer">
            <div className="action-step-card">
              <div className="action-step-title">Recommended for {activePet.name}</div>
              <p>{coachAnswer.doNow}</p>
              {coachAnswer.avoid && (
                <div className="action-avoid">
                  <b>Avoid:</b> {coachAnswer.avoid}
                </div>
              )}
            </div>
            {coachAnswer.tips.length > 0 && (
              <ul className="checklist">
                {coachAnswer.tips.map((tip, i) => (
                  <li key={i}>
                    <CheckCircle2 size={16} />
                    {tip}
                  </li>
                ))}
              </ul>
            )}
            <p className="muted">
              Care tips are for daily wellness only and not a veterinary diagnosis. Consult a vet
              for medical symptoms.
            </p>
          </div>
        )}
      </section>
      )}
    </div>
  );
}
