import React, { useEffect, useRef, useState } from 'react';
import { PhoneCall, PhoneOff, Video } from 'lucide-react';
import io from 'socket.io-client';
import { BACKEND_URL } from '../../config';

function playRingChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [523.25, 659.25].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.16);
      gain.gain.setValueAtTime(0.08, now + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.16 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.16);
      osc.stop(now + i * 0.16 + 0.36);
    });
    setTimeout(() => ctx.close().catch(() => {}), 900);
  } catch {
    // Ignore autoplay audio restrictions
  }
}

export function useIncomingCall({ roomId, username, isCallActive, enabled = true }) {
  const [incomingCall, setIncomingCall] = useState(null);
  const socketRef = useRef(null);
  const isCallActiveRef = useRef(isCallActive);
  isCallActiveRef.current = isCallActive;

  useEffect(() => {
    if (isCallActive) {
      setIncomingCall(null);
    }
  }, [isCallActive]);

  useEffect(() => {
    if (!enabled || !roomId) return;

    const socket = io(BACKEND_URL);
    socketRef.current = socket;

    const joinPresence = () => {
      socket.emit('join-room-presence', { roomId, username, color: '#10b981' });
    };
    socket.on('connect', joinPresence);
    if (socket.connected) joinPresence();

    socket.on('incoming-call', (callInfo) => {
      if (!isCallActiveRef.current && callInfo?.callerSocketId !== socket.id) {
        setIncomingCall(callInfo);
        playRingChime();
      }
    });

    socket.on('call-ended', () => {
      setIncomingCall(null);
    });

    return () => {
      socket.off('connect', joinPresence);
      socket.off('incoming-call');
      socket.off('call-ended');
      socket.disconnect();
    };
  }, [roomId, username, enabled]);

  const declineCall = () => {
    if (incomingCall && socketRef.current) {
      socketRef.current.emit('decline-call', {
        roomId,
        callerSocketId: incomingCall.callerSocketId,
        username
      });
    }
    setIncomingCall(null);
  };

  const clearIncomingCall = () => setIncomingCall(null);

  return { incomingCall, declineCall, clearIncomingCall };
}

export default function IncomingCallBanner({ incomingCall, onAccept, onDecline }) {
  if (!incomingCall) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: '1.25rem',
        right: '1.25rem',
        zIndex: 10050,
        width: '340px',
        maxWidth: '92vw',
        background: 'rgba(15, 18, 28, 0.97)',
        border: '1px solid rgba(16, 185, 129, 0.55)',
        borderRadius: '16px',
        padding: '1rem 1.15rem',
        boxShadow: '0 20px 50px rgba(0, 0, 0, 0.75), 0 0 24px rgba(16, 185, 129, 0.25)',
        backdropFilter: 'blur(16px)',
        animation: 'slideUp 0.2s ease-out'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', marginBottom: '0.9rem' }}>
        <div
          style={{
            width: '44px',
            height: '44px',
            borderRadius: '50%',
            background: 'linear-gradient(135deg, #10B981, #059669)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#FFFFFF',
            flexShrink: 0,
            boxShadow: '0 0 18px rgba(16, 185, 129, 0.55)'
          }}
        >
          <Video size={20} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#FFFFFF', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {incomingCall.callerName || 'Participant'} is calling...
          </div>
          <div style={{ fontSize: '0.78rem', color: '#94A3B8', marginTop: '2px' }}>
            Incoming video &amp; audio call ({incomingCall.callerRole || 'peer'})
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
        <button
          onClick={onAccept}
          style={{
            background: 'linear-gradient(135deg, #10B981, #059669)',
            border: 'none',
            color: '#FFFFFF',
            padding: '0.6rem 0.85rem',
            borderRadius: '10px',
            fontWeight: 600,
            fontSize: '0.84rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px'
          }}
        >
          <PhoneCall size={15} /> Pick Up
        </button>
        <button
          onClick={onDecline}
          style={{
            background: 'rgba(239, 68, 68, 0.16)',
            border: '1px solid rgba(239, 68, 68, 0.45)',
            color: '#F87171',
            padding: '0.6rem 0.85rem',
            borderRadius: '10px',
            fontWeight: 600,
            fontSize: '0.84rem',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px'
          }}
        >
          <PhoneOff size={15} /> Decline
        </button>
      </div>
    </div>
  );
}
