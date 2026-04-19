import { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { Activity, Camera, Car, ParkingCircle, Radar, ShieldAlert, Sparkles, Zap } from 'lucide-react';
import './SmartParkingHub.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const WS_BASE = API_BASE.replace(/^http/, 'ws');

function SmartParkingHub() {
  const [spots, setSpots] = useState([]);
  const [stats, setStats] = useState({ total: 0, free: 0, occupied: 0, reserved: 0 });
  const [reservations, setReservations] = useState([]);
  const [historyEntries, setHistoryEntries] = useState([]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [imageUrl, setImageUrl] = useState('https://images.pexels.com/photos/210019/pexels-photo-210019.jpeg?auto=compress&cs=tinysrgb&w=1280');
  const [uploadPreview, setUploadPreview] = useState('');
  const [annotatedPreview, setAnnotatedPreview] = useState('');
  const [detectResult, setDetectResult] = useState(null);
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [preferEco, setPreferEco] = useState(true);
  const [nearestSpot, setNearestSpot] = useState(null);
  const [ecoSpot, setEcoSpot] = useState(null);
  const [policyRules, setPolicyRules] = useState({ priorityZone: 'A', vipPrefixes: [], blocklist: [] });
  const [policyCheck, setPolicyCheck] = useState(null);
  const [liveMode, setLiveMode] = useState(false);
  const [wsState, setWsState] = useState('disconnected');
  const [loading, setLoading] = useState(false);
  const [anprHealth, setAnprHealth] = useState('checking');
  const [toast, setToast] = useState('');
  const fileInputRef = useRef(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const wsRef = useRef(null);
  const captureTimerRef = useRef(null);
  const streamRef = useRef(null);

  const activeReservations = useMemo(() => {
    return reservations
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 8);
  }, [reservations]);

  const anprAssignments = useMemo(() => {
    return historyEntries
      .flatMap((entry) =>
        (entry.plates || []).map((plate) => ({
          id: `${entry.id}-${plate.text}-${entry.timestamp}`,
          timestamp: entry.timestamp,
          plateText: plate.text,
          confidence: plate.confidence,
          assignedSpot: plate.assigned_spot,
          city: plate.city,
          state: plate.state,
        }))
      )
      .filter((event) => Boolean(event.assignedSpot))
      .slice(0, 10);
  }, [historyEntries]);

  const loadHubData = async () => {
    try {
      const [spotsRes, statsRes, reservationsRes, historyRes, rulesRes] = await Promise.all([
        axios.get('/api/driver/spots'),
        axios.get('/api/driver/statistics'),
        axios.get('/api/driver/reservations'),
        axios.get(`${API_BASE}/history?limit=40`),
        axios.get('/api/driver/rules'),
      ]);

      setSpots(spotsRes.data || []);
      setStats(statsRes.data || { total: 0, free: 0, occupied: 0, reserved: 0 });
      setReservations(reservationsRes.data || []);
      setHistoryEntries(historyRes.data?.entries || []);
      setPolicyRules(rulesRes.data || { priorityZone: 'A', vipPrefixes: [], blocklist: [] });
    } catch (error) {
      console.error('Smart hub data load failed:', error);
      setToast('Could not refresh live data from backend');
    }
  };

  const loadSuggestions = async () => {
    try {
      const [nearestRes, ecoRes] = await Promise.all([
        axios.get('/api/driver/spots/nearest'),
        axios.get('/api/driver/spots/eco'),
      ]);
      setNearestSpot(nearestRes.data);
      setEcoSpot(ecoRes.data);
    } catch (error) {
      console.error('Suggestion lookup failed:', error);
      setNearestSpot(null);
      setEcoSpot(null);
    }
  };

  const checkAnprHealth = async () => {
    try {
      const res = await fetch(`${API_BASE}/health`);
      if (!res.ok) {
        setAnprHealth('offline');
        return;
      }
      const data = await res.json();
      if (data?.status === 'ok') {
        setAnprHealth('online');
      } else {
        setAnprHealth('offline');
      }
    } catch (error) {
      console.error('ANPR health check failed:', error);
      setAnprHealth('offline');
    }
  };

  const getSpotStatusClass = (spot) => {
    if (spot.occupied) return 'occupied';
    if (spot.reserved) return 'reserved';
    return 'free';
  };

  useEffect(() => {
    loadHubData();
    loadSuggestions();
    checkAnprHealth();
    const id = setInterval(() => {
      loadHubData();
      loadSuggestions();
      checkAnprHealth();
    }, 6000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    return () => {
      stopLiveMode();
    };
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const id = setTimeout(() => setToast(''), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  const onPickFile = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    setUploadPreview(URL.createObjectURL(file));
  };

  const applyDetectionPayload = async (data) => {
    const plates = [...(data?.plates || [])];
    let syncedCount = 0;

    for (const plate of plates) {
      const normalized = plate?.text?.trim()?.toUpperCase();
      if (!normalized || plate.assigned_spot) continue;

      try {
        const res = await axios.post('/api/driver/reserve/auto', {
          vehicleNumber: normalized,
          preferEco,
          applyPolicy: true,
        });

        const assigned = res.data?.spotId;
        if (assigned) {
          plate.assigned_spot = assigned;
          syncedCount += 1;
        }
      } catch (error) {
        // Keep detection visible even if parking sync cannot reserve right now.
        console.warn('Auto-sync reservation skipped:', error?.response?.data?.detail || error.message);
      }
    }

    const hydrated = {
      ...data,
      plates,
    };

    setDetectResult(hydrated);
    setAnnotatedPreview(data?.annotated_image || '');
    const firstPlate = hydrated?.plates?.[0]?.text;
    if (firstPlate) setVehicleNumber(firstPlate.toUpperCase());
    await loadHubData();
    await loadSuggestions();

    return {
      found: hydrated?.plates?.length || 0,
      synced: syncedCount,
    };
  };

  const runAnprDetection = async () => {
    if (!selectedFile) {
      setToast('Select an image first');
      return;
    }

    setLoading(true);
    setDetectResult(null);

    try {
      const form = new FormData();
      form.append('file', selectedFile);

      const res = await fetch(`${API_BASE}/detect`, { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.detail || 'ANPR detection failed');
      }

      const result = await applyDetectionPayload(data);
      if (result.found === 0) {
        setToast('ANPR ran, but no plate was detected in this image');
      } else {
        setToast(`ANPR found ${result.found} plate(s), synced ${result.synced} reservation(s)`);
      }
    } catch (error) {
      console.error('ANPR detect failed:', error);
      setToast(`ANPR detection failed: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const runAnprFromUrl = async () => {
    if (!imageUrl.trim()) {
      setToast('Paste an image URL first');
      return;
    }

    setLoading(true);
    setDetectResult(null);

    try {
      const res = await fetch(`${API_BASE}/detect/url`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url: imageUrl.trim() }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.detail || 'URL detection failed');
      }

      const result = await applyDetectionPayload(data);
      if (result.found === 0) {
        setToast('ANPR URL scan completed: no plates found');
      } else {
        setToast(`ANPR URL scan found ${result.found} plate(s), synced ${result.synced}`);
      }
    } catch (error) {
      console.error('ANPR URL detect failed:', error);
      setToast(`ANPR URL detection failed: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const sendLiveFrame = () => {
    const ws = wsRef.current;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (ws?.readyState !== WebSocket.OPEN || !video || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = video.videoWidth || 640;
    const height = video.videoHeight || 360;
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(video, 0, 0, width, height);

    canvas.toBlob(async (blob) => {
      if (!blob || wsRef.current?.readyState !== WebSocket.OPEN) return;
      const buffer = await blob.arrayBuffer();
      wsRef.current.send(buffer);
    }, 'image/jpeg', 0.76);
  };

  const liveStatusClass = (() => {
    if (wsState === 'connected') return 'ok';
    if (wsState === 'error') return 'bad';
    return '';
  })();

  let anprStatusClass = '';
  if (anprHealth === 'online') {
    anprStatusClass = 'ok';
  } else if (anprHealth === 'offline') {
    anprStatusClass = 'bad';
  }

  const startLiveMode = async () => {
    if (liveMode) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const ws = new WebSocket(`${WS_BASE}/ws/detect`);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        setWsState('connected');
        setLiveMode(true);
        setToast('Live ANPR stream connected');
        captureTimerRef.current = setInterval(sendLiveFrame, 1200);
      };

      ws.onmessage = async (event) => {
        try {
          const payload = JSON.parse(event.data);
          await applyDetectionPayload(payload);
        } catch (error) {
          console.error('WS payload parse failed:', error);
        }
      };

      ws.onerror = () => {
        setWsState('error');
      };

      ws.onclose = () => {
        setWsState('disconnected');
      };
    } catch (error) {
      console.error('Start live mode failed:', error);
      setToast('Could not start live camera mode');
      stopLiveMode();
    }
  };

  const stopLiveMode = () => {
    if (captureTimerRef.current) {
      clearInterval(captureTimerRef.current);
      captureTimerRef.current = null;
    }

    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    setLiveMode(false);
    setWsState('disconnected');
  };

  const evaluatePolicy = async () => {
    const plate = vehicleNumber.trim().toUpperCase();
    if (!plate) {
      setToast('Enter vehicle number to evaluate rules');
      return;
    }

    try {
      const res = await axios.post('/api/driver/rules/evaluate', { vehicleNumber: plate });
      setPolicyCheck(res.data);
    } catch (error) {
      console.error('Rule evaluation failed:', error);
      setToast('Rule evaluation failed');
    }
  };

  const reserveAuto = async (plateOverride) => {
    const plate = (plateOverride || vehicleNumber).trim().toUpperCase();
    if (!plate) {
      setToast('Enter a vehicle number first');
      return;
    }

    try {
      await axios.post('/api/driver/reserve/auto', {
        vehicleNumber: plate,
        preferEco,
        applyPolicy: true,
      });
      setVehicleNumber(plate);
      await loadHubData();
      await loadSuggestions();
      setToast(`Smart reservation created for ${plate}`);
    } catch (error) {
      console.error('Auto reserve failed:', error);
      const detail = error.response?.data?.detail;
      setToast(detail || 'Could not reserve a smart spot');
    }
  };

  const cancelReservation = async (reservationId) => {
    try {
      await axios.delete(`/api/driver/reservations/${reservationId}`);
      await loadHubData();
      await loadSuggestions();
      setToast('Reservation cancelled');
    } catch (error) {
      console.error('Cancel reservation failed:', error);
      setToast('Could not cancel reservation');
    }
  };

  return (
    <div className="smart-hub fade-up">
      <div className="smart-hub-header glass-card">
        <div>
          <div className="smart-hub-title">ANPR x Smart Parking Command Deck</div>
          <div className="smart-hub-subtitle">Left: ANPR detection input. Right: parking intelligence + reservations.</div>
        </div>
        <div className="smart-kpis">
          <div className="smart-kpi">
            <span>Free</span>
            <strong>{stats.free || 0}</strong>
          </div>
          <div className="smart-kpi">
            <span>Reserved</span>
            <strong>{stats.reserved || 0}</strong>
          </div>
          <div className="smart-kpi">
            <span>ANPR Auto</span>
            <strong>{anprAssignments.length}</strong>
          </div>
        </div>
      </div>

      <div className={`live-status ${anprStatusClass}`}>
        ANPR Engine: {anprHealth.toUpperCase()}
      </div>

      <div className="smart-hub-grid">
        <section className="glass-card smart-panel">
          <div className="smart-panel-title"><Radar size={18} /> ANPR Intake</div>
          <div className="smart-upload-area">
            <button className="smart-btn" onClick={() => fileInputRef.current?.click()}>
              <Camera size={16} /> Choose Image
            </button>
            <button className="smart-btn smart-btn-primary" onClick={runAnprDetection} disabled={loading}>
              <Sparkles size={16} /> {loading ? 'Detecting...' : 'Run ANPR + Sync Parking'}
            </button>
            {liveMode ? (
              <button className="smart-btn" onClick={stopLiveMode}>
                <Activity size={16} /> Stop Live Camera
              </button>
            ) : (
              <button className="smart-btn" onClick={startLiveMode}>
                <Activity size={16} /> Start Live Camera
              </button>
            )}
            <input ref={fileInputRef} hidden type="file" accept="image/*" onChange={onPickFile} />
          </div>

          <div className="url-detect-row">
            <input
              className="search-input"
              value={imageUrl}
              onChange={(event) => setImageUrl(event.target.value)}
              placeholder="Or paste image URL and run ANPR"
            />
            <button className="smart-btn" onClick={runAnprFromUrl} disabled={loading}>
              <Sparkles size={16} /> Detect From URL
            </button>
          </div>

          <div className={`live-status ${liveStatusClass}`}>
            Live WS: {wsState.toUpperCase()}
          </div>

          <div className="smart-live-wrap">
            <video ref={videoRef} className="smart-video" muted playsInline />
            <canvas ref={canvasRef} style={{ display: 'none' }} />
          </div>

          <div className="smart-preview-wrap">
            {uploadPreview ? (
              <img src={uploadPreview} alt="ANPR upload preview" className="smart-preview" />
            ) : (
              <div className="smart-empty">Upload a gate/camera image to detect vehicle plates</div>
            )}
          </div>

          <div className="smart-preview-wrap">
            {annotatedPreview ? (
              <img src={annotatedPreview} alt="ANPR detection result" className="smart-preview" />
            ) : (
              <div className="smart-empty">Detected ANPR overlay image appears here after a run</div>
            )}
          </div>

          {detectResult && (
            <div className="detection-summary-card">
              <div className="plate-meta">
                Source: {detectResult.source || 'unknown'}
              </div>
              <div className="plate-meta">
                Total plates: {detectResult.total_found || 0} • Pipeline time: {Math.round(detectResult.total_ms || 0)} ms
              </div>
              <div className="plate-meta">
                Timestamp: {detectResult.timestamp ? new Date(detectResult.timestamp).toLocaleString() : 'n/a'}
              </div>
            </div>
          )}

          <div className="smart-detections">
            {detectResult && (detectResult.plates || []).length === 0 && (
              <div className="smart-empty">ANPR ran successfully, but no plate matched in this frame.</div>
            )}
            {(detectResult?.plates || []).map((plate) => (
              <div key={`${plate.text}-${plate.confidence}`} className="smart-detect-row">
                <div>
                  <div className="plate-id">{plate.text}</div>
                  <div className="plate-meta">{plate.city || plate.state || 'Unknown region'}</div>
                  {plate.text === 'UNREADABLE' && (
                    <details className="unreadable-help">
                      <summary>Why marked unreadable?</summary>
                      <div>{plate.unreadable_reason || 'The OCR output did not match a valid Indian plate structure with enough confidence.'}</div>
                    </details>
                  )}
                </div>
                <div className="smart-actions-inline">
                  <span className={`spot-badge ${plate.assigned_spot ? 'spot-live' : 'spot-pending'}`}>
                    {plate.assigned_spot ? `Assigned ${plate.assigned_spot}` : 'Not Assigned'}
                  </span>
                  {!plate.assigned_spot && (
                    <button className="smart-btn mini" onClick={() => reserveAuto(plate.text)}>
                      Auto Reserve
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="glass-card smart-panel">
          <div className="smart-panel-title"><ParkingCircle size={18} /> Smart Parking Side</div>

          <div className="smart-control-row">
            <input
              className="search-input"
              placeholder="Vehicle number (e.g. MH12AB1234)"
              value={vehicleNumber}
              onChange={(event) => setVehicleNumber(event.target.value.toUpperCase())}
            />
            <label className="eco-toggle">
              <input type="checkbox" checked={preferEco} onChange={(event) => setPreferEco(event.target.checked)} />
              <span>Prefer Eco</span>
            </label>
            <button className="smart-btn smart-btn-primary" onClick={() => reserveAuto()}>
              <Zap size={16} /> Smart Reserve
            </button>
          </div>

          <div className="policy-row">
            <button className="smart-btn mini" onClick={evaluatePolicy}>
              <ShieldAlert size={14} /> Evaluate Rules
            </button>
            <div className="policy-text">
              Priority zone: {policyRules.priorityZone} • VIP prefixes: {policyRules.vipPrefixes.join(', ') || 'None'}
            </div>
          </div>

          {policyCheck && (
            <div className={`policy-check ${policyCheck.decision === 'deny' ? 'deny' : ''}`}>
              <div className="plate-id">Decision: {policyCheck.decision}</div>
              <div className="plate-meta">{policyCheck.reason}</div>
            </div>
          )}

          <div className="smart-suggestions">
            <div className="hint-card">
              <div className="hint-title">Nearest Free</div>
              <div>{nearestSpot ? `${nearestSpot.spotId} • ${nearestSpot.zone}` : 'No free spot'}</div>
            </div>
            <div className="hint-card">
              <div className="hint-title">Best Eco Spot</div>
              <div>{ecoSpot ? `${ecoSpot.spotId} • Eco ${ecoSpot.ecoScore}` : 'No eco spot'}</div>
            </div>
          </div>

          <div className="smart-spots-grid">
            {spots.map((spot) => {
              const reservation = reservations.find((entry) => entry.spotId === spot.spotId);
              const statusClass = getSpotStatusClass(spot);
              return (
                <div key={spot.spotId} className={`mini-spot ${statusClass}`}>
                  <div>{spot.spotId}</div>
                  <small>{reservation ? reservation.vehicleNumber : 'open'}</small>
                </div>
              );
            })}
          </div>

          <div className="reservation-list">
            <div className="reservation-title"><Car size={16} /> Active Reservations</div>
            {activeReservations.length === 0 && <div className="smart-empty">No active reservations</div>}
            {activeReservations.map((reservation) => (
              <div key={reservation.reservationId} className="reservation-row">
                <div>
                  <div className="plate-id">{reservation.vehicleNumber}</div>
                  <div className="plate-meta">{reservation.spotId} • {reservation.source || 'manual'}</div>
                </div>
                <button className="smart-btn mini" onClick={() => cancelReservation(reservation.reservationId)}>
                  Cancel
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="glass-card smart-panel assignment-feed">
        <div className="smart-panel-title"><Sparkles size={16} /> Recent ANPR-to-Parking Assignments</div>
        {anprAssignments.length === 0 && <div className="smart-empty">No ANPR assignments yet</div>}
        {anprAssignments.map((event) => (
          <div key={event.id} className="assignment-row">
            <div className="plate-id">{event.plateText}</div>
            <div className="plate-meta">{event.city || event.state || 'Unknown'} • {new Date(event.timestamp).toLocaleTimeString()}</div>
            <span className="spot-badge spot-live">{event.assignedSpot}</span>
          </div>
        ))}
      </div>

      {toast && <div className="smart-toast">{toast}</div>}
    </div>
  );
}

export default SmartParkingHub;
