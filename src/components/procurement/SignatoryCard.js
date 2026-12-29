import React, { useEffect, useState } from 'react';
import './SignatoryCard.css';

/**
 * Signature images are never public: they are streamed by the session-checked API, so an <img src>
 * pointing straight at them would not carry our auth headers. Fetch as a blob instead.
 */
export function useAuthImage(url, headers) {
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  const hdrKey = JSON.stringify(headers || {});
  useEffect(() => {
    let objectUrl = null;
    let cancelled = false;
    setSrc(null); setFailed(false);
    if (!url) return undefined;
    (async () => {
      try {
        const r = await fetch(url, { credentials: 'include', headers: headers || {} });
        if (!r.ok) throw new Error();
        const b = await r.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(b);
        setSrc(objectUrl);
      } catch { if (!cancelled) setFailed(true); }
    })();
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, hdrKey]);
  return { src, failed };
}

/** Read-only preview of an authorized signatory: details + signature. */
export default function SignatoryCard({ detail, imageUrl, headers, note }) {
  const { src, failed } = useAuthImage(imageUrl, headers);
  if (!detail) return null;
  return (
    <div>
      <div className="sig-card">
        <div className="sig-card-info">
          <div className="sig-name">{detail.fullName}</div>
          <div>{detail.designation}</div>
          <div><span className="sig-muted">Mobile: </span>{detail.mobile}</div>
          <div><span className="sig-muted">Email: </span>{detail.email}</div>
        </div>
        <div className="sig-card-img">
          {src ? <img src={src} alt="Signature" /> : <span>{failed ? 'Signature unavailable' : 'Loading signature…'}</span>}
        </div>
      </div>
      {note && <div className="sig-card-note">{note}</div>}
    </div>
  );
}
