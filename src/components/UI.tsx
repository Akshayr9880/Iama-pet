import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Clock,
  ExternalLink,
  Heart,
  MapPin,
  MessageCircle,
  PawPrint,
  Phone,
  Send,
  Share2,
  X,
} from 'lucide-react';
import { addComment, subscribeComments } from '../lib/firestoreService';
import { searchLocalNgos } from '../lib/ngoDirectory';
import type { CaseStatus, NearbyPlace, Post, PostComment, RescueCase } from '../types';

export function PageTitle({
  eyebrow,
  title,
  subtitle,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="page-title">
      <span className="eyebrow">{eyebrow}</span>
      <h1>{title}</h1>
      <p>{subtitle}</p>
    </div>
  );
}

export function EmptyState({
  title,
  text,
  action,
  onClick,
}: {
  title: string;
  text: string;
  action: string;
  onClick: () => void;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <PawPrint size={30} />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      <button className="primary" onClick={onClick}>
        {action}
        <ArrowRight size={16} />
      </button>
    </div>
  );
}

export function PostCard({
  post,
  currentUid,
  currentUserName,
  saved,
  onToggleLike,
  onToggleSave,
  onRequireAuth,
  onNotify,
}: {
  post: Post;
  currentUid: string | null;
  currentUserName: string;
  saved: boolean;
  onToggleLike: (post: Post) => void;
  onToggleSave: (postId: string) => void;
  onRequireAuth: () => void;
  onNotify: (msg: string) => void;
}) {
  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [sending, setSending] = useState(false);

  const liked = Boolean(currentUid && post.likedBy?.includes(currentUid));

  useEffect(() => {
    if (!showComments) return;
    return subscribeComments(post.id, setComments);
  }, [showComments, post.id]);

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUid) {
      onRequireAuth();
      return;
    }
    if (!commentText.trim()) return;
    setSending(true);
    try {
      await addComment({
        postId: post.id,
        authorId: currentUid,
        author: currentUserName,
        text: commentText,
      });
      setCommentText('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post comment');
    } finally {
      setSending(false);
    }
  };

  return (
    <article className="post">
      <div className="post-head">
        <div className="avatar">
          <PawPrint size={20} />
        </div>
        <div>
          <b>{post.author}</b>
          <small>
            {post.time} · {post.tag}
          </small>
        </div>
      </div>

      <img className="post-image" src={post.image} alt="Animal community post" />

      <div className="post-actions">
        <button onClick={() => onToggleLike(post)}>
          <Heart
            size={21}
            fill={liked ? '#ff704f' : 'none'}
            color={liked ? '#ff704f' : 'currentColor'}
          />
          {post.likes.toLocaleString()}
        </button>
        <button onClick={() => setShowComments((v) => !v)}>
          <MessageCircle size={21} /> {showComments ? 'Hide comments' : 'Comments'}
        </button>
        <button
          onClick={() => {
            void navigator.clipboard?.writeText(window.location.href);
            onNotify('Page link copied');
          }}
        >
          <Share2 size={20} /> Share
        </button>
        <button
          className="push"
          onClick={() => onToggleSave(post.id)}
          aria-label="Save post"
        >
          <Bookmark
            size={20}
            fill={saved ? '#ff704f' : 'none'}
            color={saved ? '#ff704f' : 'currentColor'}
          />
        </button>
      </div>

      <p className="caption">
        <b>{post.author}</b> {post.caption}
      </p>

      {showComments && (
        <div className="comments-box">
          {comments.length === 0 ? (
            <p className="muted">No comments yet. Be the first to leave a kind note.</p>
          ) : (
            <ul className="comments-list">
              {comments.map((c) => (
                <li key={c.id}>
                  <b>{c.author}</b> <span>{c.text}</span>
                </li>
              ))}
            </ul>
          )}
          <form className="comment-form" onSubmit={handleAddComment}>
            <input
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder={currentUid ? 'Write a comment...' : 'Sign in to comment...'}
            />
            <button type="submit" className="primary" disabled={sending || !commentText.trim()}>
              <Send size={15} />
            </button>
          </form>
        </div>
      )}
    </article>
  );
}

const CASE_STAGES: CaseStatus[] = ['Reported', 'Accepted', 'In transit', 'Under care', 'Resolved'];

export function CaseDetailPanel({
  rescueCase,
  onClose,
  canUpdate = false,
  onStatusChange,
}: {
  rescueCase: RescueCase;
  onClose: () => void;
  canUpdate?: boolean;
  onStatusChange?: (status: CaseStatus) => void;
}) {
  const currentIndex = CASE_STAGES.indexOf(rescueCase.status);
  const [nearbyNgos, setNearbyNgos] = useState<NearbyPlace[]>([]);

  useEffect(() => {
    void searchLocalNgos({
      query: typeof rescueCase.lat === 'number' ? '' : rescueCase.area,
      lat: rescueCase.lat,
      lng: rescueCase.lng,
      limit: 3,
    }).then((res) => setNearbyNgos(res.items));
  }, [rescueCase.id, rescueCase.area, rescueCase.lat, rescueCase.lng]);

  return (
    <div className="modal-bg" onClick={onClose} role="dialog" aria-modal="true">
      <div className="case-detail case-detail-modal" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Close case details">
          <X />
        </button>

        {rescueCase.photo && (
          <img
            className="case-detail-photo"
            src={rescueCase.photo}
            alt={`${rescueCase.species} rescue`}
          />
        )}

        <div className="case-detail-head">
          <span className="case-tag">{rescueCase.urgency.replace('_', ' ')}</span>
          <span className="case-status-pill">{rescueCase.status}</span>
        </div>

        <h3>
          {rescueCase.species} rescue · {rescueCase.id.slice(0, 10).toUpperCase()}
        </h3>
        <p className="muted">
          <MapPin size={14} /> {rescueCase.area} · Reported {rescueCase.createdAt}
          {rescueCase.assignedTo ? ` · Responder: ${rescueCase.assignedTo}` : ''}
        </p>

        {rescueCase.description && <p className="case-desc">{rescueCase.description}</p>}

        {canUpdate && onStatusChange && (
          <div className="case-detail-updater">
            <label>
              <b>Update rescue status:</b>
              <select
                value={rescueCase.status}
                onChange={(e) => onStatusChange(e.target.value as CaseStatus)}
              >
                {CASE_STAGES.map((stage) => (
                  <option key={stage} value={stage}>
                    {stage}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {rescueCase.assessment && (
          <div className="notice">
            <div>
              <b>What was observed:</b> {rescueCase.assessment.observations.join(' • ')}
            </div>
          </div>
        )}

        <div className="timeline">
          {CASE_STAGES.map((stage, i) => {
            const entry = rescueCase.history?.find((h) => h.status === stage);
            const reached = i <= currentIndex;
            return (
              <div className={`timeline-item ${reached ? 'complete' : ''}`} key={stage}>
                <span>{reached ? <CheckCircle2 size={19} /> : <Clock size={19} />}</span>
                <div>
                  <b>{stage}</b>
                  <small>
                    {entry
                      ? `${entry.note} (${entry.byName})`
                      : reached
                        ? 'Completed'
                        : 'Pending'}
                  </small>
                </div>
              </div>
            );
          })}
        </div>

        {nearbyNgos.length > 0 && (
          <div className="suggested-ngos">
            <h4>Nearby NGOs &amp; shelters you can contact</h4>
            <div className="places-list">
              {nearbyNgos.map((ngo) => (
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
                      {ngo.phone && (
                        <a href={`tel:${ngo.phone}`}>
                          <Phone size={13} /> {ngo.phone}
                        </a>
                      )}
                      {ngo.mapsUrl && (
                        <a href={ngo.mapsUrl} target="_blank" rel="noreferrer">
                          Maps <ExternalLink size={13} />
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
    </div>
  );
}
