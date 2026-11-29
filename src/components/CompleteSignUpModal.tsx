import React, { useEffect, useState } from 'react';
import { PawPrint, Sparkles } from 'lucide-react';
import { updateUserProfile } from '../lib/firestoreService';
import type { UserProfile, UserRole } from '../types';

interface CompleteSignUpModalProps {
  profile: UserProfile;
  onDone: (message: string) => void;
}

export function CompleteSignUpModal({ profile, onDone }: CompleteSignUpModalProps) {
  const [displayName, setDisplayName] = useState(profile.displayName || '');
  const [city, setCity] = useState(profile.city || '');
  const [bio, setBio] = useState(profile.bio || '');
  const [role, setRole] = useState<UserRole>(profile.role || 'member');
  const [orgName, setOrgName] = useState(profile.orgName || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDisplayName(profile.displayName || '');
    setCity(profile.city || '');
    setBio(profile.bio || '');
    setRole(profile.role || 'member');
    setOrgName(profile.orgName || '');
  }, [profile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateUserProfile(profile.uid, {
        displayName: displayName.trim() || profile.displayName || 'Animal Lover',
        city: city.trim(),
        bio: bio.trim() || 'Here for every paw',
        role,
        ...(role === 'responder' && orgName.trim() ? { orgName: orgName.trim() } : {}),
        onboardingCompleted: true,
      });
      onDone('Sign up completed! Welcome to I Am a Pet.');
    } finally {
      setSaving(false);
    }
  };

  const handleSkip = async () => {
    setSaving(true);
    try {
      await updateUserProfile(profile.uid, {
        onboardingCompleted: true,
      });
      onDone('You can update your profile anytime from My Profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal onboarding-modal">
        <div className="onboarding-head">
          <span className="brandmark">
            <PawPrint size={24} />
          </span>
          <div>
            <span className="eyebrow">OPTIONAL · 1 STEP</span>
            <h3>Complete your sign up</h3>
          </div>
        </div>
        <p className="muted">
          Add a few optional details to personalize your community profile, or skip for now and
          jump right in.
        </p>

        <form onSubmit={handleSave}>
          <label className="field">
            Display name
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="How should the community see your name?"
            />
          </label>

          <div className="field-grid">
            <label className="field">
              City / area (optional)
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. Indiranagar, Bengaluru"
              />
            </label>
            <label className="field">
              How will you participate?
              <select value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
                <option value="member">Community member</option>
                <option value="responder">Volunteer / NGO responder</option>
              </select>
            </label>
          </div>

          {role === 'responder' && (
            <label className="field">
              Organization / rescue group (optional)
              <input
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g. StreetPaws Volunteers"
              />
            </label>
          )}

          <label className="field">
            Short bio (optional)
            <textarea
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Animal lover, foster parent, or local feeder..."
            />
          </label>

          <div className="form-actions onboarding-actions">
            <button
              type="button"
              className="secondary"
              disabled={saving}
              onClick={handleSkip}
            >
              Skip for now
            </button>
            <button type="submit" className="primary" disabled={saving}>
              <Sparkles size={16} /> {saving ? 'Saving...' : 'Complete sign up'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
