import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Globe,
  LocateFixed,
  MapPin,
  Phone,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import { geocodeLocation, searchNearbyPlaces } from '../lib/api';
import { getNgoStates, searchLocalNgos, type DirectoryKind } from '../lib/ngoDirectory';
import type { NearbyPlace } from '../types';
import { PawLoader } from './PawLoader';

interface PlacesPanelProps {
  defaultArea?: string;
}

export function PlacesPanel({ defaultArea = '' }: PlacesPanelProps) {
  const [query, setQuery] = useState(defaultArea);
  const [tab, setTab] = useState<DirectoryKind>('all');
  const [selectedState, setSelectedState] = useState('All India');
  const [states, setStates] = useState<string[]>([]);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locationLabel, setLocationLabel] = useState('');
  const [places, setPlaces] = useState<NearbyPlace[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [billingRequired, setBillingRequired] = useState(false);

  useEffect(() => {
    void getNgoStates().then(setStates);
  }, []);

  const runLocalSearch = async (overrideCoords?: { lat: number; lng: number } | null) => {
    setLoading(true);
    setError('');
    setBillingRequired(false);
    try {
      const c = overrideCoords === undefined ? coords : overrideCoords;
      const result = await searchLocalNgos({
        query,
        state: selectedState,
        kind: tab,
        lat: c?.lat,
        lng: c?.lng,
        limit: 40,
      });
      setPlaces(result.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load directory.');
    } finally {
      setLoading(false);
    }
  };

  const runLivePlacesSearch = async (overrideCoords?: { lat: number; lng: number } | null) => {
    setLoading(true);
    setError('');
    setBillingRequired(false);
    try {
      const c = overrideCoords === undefined ? coords : overrideCoords;
      const result = await searchNearbyPlaces({
        query:
          query.trim() ||
          (selectedState !== 'All India' ? selectedState : 'Bengaluru, India'),
        lat: c?.lat,
        lng: c?.lng,
        kind: tab === 'vet' ? 'vet' : tab === 'shelter' ? 'shelter' : 'ngo',
      });
      setPlaces(result.places);
      setBillingRequired(Boolean(result.billingRequired));
      if (result.error) setError(result.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to query online directory.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runLocalSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, selectedState, query]);

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported in this browser.');
      return;
    }
    setLoading(true);
    setError('');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const nextCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCoords(nextCoords);
        setSelectedState('All India');
        setQuery('');
        try {
          const geo = await geocodeLocation(nextCoords);
          if (geo.formattedAddress) setLocationLabel(geo.formattedAddress);
        } catch {
          setLocationLabel('Current GPS location');
        }
        await runLocalSearch(nextCoords);
      },
      (geoErr) => {
        setLoading(false);
        setError(geoErr.message || 'Location permission denied.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <div className="panel">
      <div className="places-header">
        <div>
          <h3>Pan-India Vets, NGOs, Shelters &amp; Pet Shops</h3>
          <p className="muted">
            Find veterinary hospitals, rescue NGOs, shelters &amp; pet shops across India.
          </p>
        </div>
        <div className="filter-row compact-filters">
          {(
            [
              ['all', 'All'],
              ['vet', 'Vet Hospitals'],
              ['ngo', 'Rescue NGOs'],
              ['shelter', 'Shelters'],
              ['shop', 'Pet Shops'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`chip ${tab === value ? 'selected' : ''}`}
              onClick={() => setTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <form
        className="places-searchbar"
        onSubmit={(e) => {
          e.preventDefault();
          void runLocalSearch(coords);
        }}
      >
        <div className="searchbox full-search">
          <Search size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clinic, NGO, pet shop, city, or area..."
          />
        </div>

        <select
          className="state-select"
          aria-label="Filter by state"
          value={selectedState}
          onChange={(e) => setSelectedState(e.target.value)}
        >
          <option value="All India">All India</option>
          {states.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>

        <button
          type="button"
          className="secondary"
          disabled={loading}
          onClick={useMyLocation}
          title="Find nearest places using GPS"
        >
          <LocateFixed size={16} /> Near me
        </button>

        <button
          type="button"
          className="secondary"
          disabled={loading}
          onClick={() => void runLivePlacesSearch()}
          title="Search online directory"
        >
          <Sparkles size={15} /> Search online
        </button>
      </form>

      {(locationLabel || query || selectedState !== 'All India') && (
        <div className="directory-status-bar">
          <span>
            {locationLabel ? `Near ${locationLabel}` : selectedState !== 'All India' ? selectedState : 'Filtered results'}
          </span>
          <button
            type="button"
            className="textlink"
            onClick={() => {
              setCoords(null);
              setLocationLabel('');
              setQuery('');
              setSelectedState('All India');
            }}
          >
            Reset filters
          </button>
        </div>
      )}

      {billingRequired && (
        <div className="warning">
          <AlertTriangle size={18} />
          <div>
            <b>Online search is currently unavailable.</b> Browse the directory tabs above, or{' '}
            <a
              href={`https://www.google.com/maps/search/${encodeURIComponent(
                `veterinary clinic near ${query || locationLabel || selectedState}`
              )}`}
              target="_blank"
              rel="noreferrer"
            >
              open Google Maps <ExternalLink size={13} />
            </a>
          </div>
        </div>
      )}

      {error && !billingRequired && (
        <div className="error">
          <AlertTriangle size={17} /> {error}
        </div>
      )}

      {loading && <PawLoader compact label="Searching nearby care centers..." />}

      {places.length === 0 && !loading ? (
        <div className="empty">
          <h3>No places matched</h3>
          <p>Try clearing your filters or searching another city.</p>
          <button
            type="button"
            className="primary"
            onClick={() => void runLivePlacesSearch()}
          >
            Search online
          </button>
        </div>
      ) : (
        <div className="places-list">
          {places.map((p) => (
            <div className="place-card" key={p.id}>
              <div className="place-main">
                <div className="place-title-row">
                  <b>{p.name}</b>
                  {typeof p.distanceKm === 'number' && (
                    <span className="status-badge open">{p.distanceKm.toFixed(1)} km away</span>
                  )}
                  {typeof p.openNow === 'boolean' && (
                    <span className={`status-badge ${p.openNow ? 'open' : 'closed'}`}>
                      {p.openNow ? 'Open now' : 'Closed'}
                    </span>
                  )}
                </div>
                <small className="place-type">
                  {p.type}
                  {p.city || p.state ? ` · ${[p.city, p.state].filter(Boolean).join(', ')}` : ''}
                </small>
                <p>
                  <MapPin size={14} /> {p.address}
                </p>
                <div className="place-meta">
                  {p.rating && (
                    <span>
                      <Star size={14} /> {p.rating} ({p.ratingCount || 0})
                    </span>
                  )}
                  {p.phone && (
                    <a href={`tel:${p.phone}`}>
                      <Phone size={14} /> {p.phone}
                    </a>
                  )}
                  {p.website && (
                    <a href={p.website} target="_blank" rel="noreferrer">
                      <Globe size={14} /> Website
                    </a>
                  )}
                </div>
              </div>
              {p.mapsUrl && (
                <a className="secondary" href={p.mapsUrl} target="_blank" rel="noreferrer">
                  Directions <ExternalLink size={14} />
                </a>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
