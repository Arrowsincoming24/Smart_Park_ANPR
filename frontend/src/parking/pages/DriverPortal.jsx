import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Home, MapPin, Leaf, User, Target, ArrowLeft, Search, Filter, Clock, Shield, ParkingCircle, Route } from 'lucide-react';
import axios from 'axios';
import AdvancedFilter from '../components/AdvancedFilter';
import './DriverPortal.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

function DriverPortal() {
  const navigate = useNavigate();
  const [spots, setSpots] = useState([]);
  const [statistics, setStatistics] = useState({});
  const [reservation, setReservation] = useState(null);
  const [vehicleNumber, setVehicleNumber] = useState(localStorage.getItem('vehicleNumber') || '');
  const [prebookVehicle, setPrebookVehicle] = useState(localStorage.getItem('vehicleNumber') || '');
  const [prebookEta, setPrebookEta] = useState(30);
  const [prebookPreferEco, setPrebookPreferEco] = useState(true);
  const [prebookBusy, setPrebookBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupMessage, setLookupMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [darkMode, setDarkMode] = useState(false);

  const routeSpot = reservation
    ? spots.find((spot) => spot.spotId === reservation.spotId)
    : null;

  const routePoints = reservation?.pathPoints || [];
  const routeDomain = (() => {
    const allX = spots.map((s) => s.x || 0);
    const allY = spots.map((s) => s.y || 0);
    return {
      minX: Math.min(...allX, 0),
      maxX: Math.max(...allX, 900),
      minY: Math.min(...allY, 0),
      maxY: Math.max(...allY, 600),
    };
  })();

  const mapPoint = (pt) => {
    const width = 260;
    const height = 180;
    const xRange = Math.max(1, routeDomain.maxX - routeDomain.minX);
    const yRange = Math.max(1, routeDomain.maxY - routeDomain.minY);
    return {
      x: 12 + (((pt.x - routeDomain.minX) / xRange) * (width - 24)),
      y: 12 + (((pt.y - routeDomain.minY) / yRange) * (height - 24)),
    };
  };

  useEffect(() => {
    let intervalId;

    const bootstrap = async () => {
      const seededVehicle = await hydrateVehicleFromAnpr();
      await loadData(seededVehicle || undefined);

      intervalId = setInterval(() => {
        loadData();
      }, 5000); // Refresh every 5 seconds
    };

    bootstrap();
    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    setPrebookVehicle(vehicleNumber);
  }, [vehicleNumber]);

  const hydrateVehicleFromAnpr = async () => {
    if (vehicleNumber) return vehicleNumber;

    try {
      const historyRes = await axios.get(`${API_BASE}/history?limit=30`);
      const entries = historyRes.data?.entries || [];

      for (const entry of entries) {
        const matchedPlate = (entry.plates || []).find((p) => p.text && p.assigned_spot);
        if (matchedPlate?.text) {
          const normalized = matchedPlate.text.toUpperCase();
          setVehicleNumber(normalized);
          localStorage.setItem('vehicleNumber', normalized);
          return normalized;
        }
      }
    } catch (error) {
      console.error('ANPR bootstrap failed:', error);
    }

    return null;
  };

  const loadData = async (overrideVehicleNumber) => {
    try {
      const [spotsRes, statsRes] = await Promise.all([
        axios.get('/api/driver/spots'),
        axios.get('/api/driver/statistics')
      ]);
      
      setSpots(spotsRes.data);
      setStatistics(statsRes.data);
      setLoading(false);

      // Load reservation if vehicle number exists
      const lookupVehicle = (overrideVehicleNumber || vehicleNumber || '').trim().toUpperCase();
      if (lookupVehicle) {
        try {
          const resRes = await axios.get(`/api/driver/reservations/${lookupVehicle}`);
          setReservation(resRes.data);
        } catch (err) {
          setReservation(null);
        }
      }
    } catch (error) {
      console.error('Error loading data:', error);
      // Load mock data when API fails
      const mockSpots = [];
      const zones = ['A', 'B', 'C', 'D'];
      for (let i = 1; i <= 32; i++) {
        const zone = zones[Math.floor((i - 1) / 8)];
        mockSpots.push({
          id: i,
          spotId: `${zone}${((i - 1) % 8) + 1}`,
          zone: `Zone ${zone}`,
          occupied: Math.random() > 0.6,
          reserved: Math.random() > 0.85,
          evCharging: Math.random() > 0.8,
          handicap: Math.random() > 0.9,
          shaded: Math.random() > 0.7,
          ecoScore: Math.floor(Math.random() * 100)
        });
      }
      setSpots(mockSpots);
      setStatistics({
        total: 32,
        free: mockSpots.filter(s => !s.occupied && !s.reserved).length,
        occupied: mockSpots.filter(s => s.occupied).length,
        reserved: mockSpots.filter(s => s.reserved).length
      });
      setLoading(false);
    }
  };

  const findNearestSpot = async () => {
    try {
      const res = await axios.get('/api/driver/spots/nearest');
      if (res.data) {
        alert(`Nearest spot found: ${res.data.spotId} in ${res.data.zone}`);
        highlightSpot(res.data.spotId);
      }
    } catch (error) {
      alert('No available spots found');
    }
  };

  const findEcoSpot = async () => {
    try {
      const res = await axios.get('/api/driver/spots/eco');
      if (res.data) {
        alert(`Eco-friendly spot: ${res.data.spotId} (Eco Score: ${res.data.ecoScore})`);
        highlightSpot(res.data.spotId);
      }
    } catch (error) {
      alert('No eco-friendly spots available');
    }
  };

  const reserveSpot = async (spotId) => {
    if (reservation?.spotId === spotId) {
      alert(`You already have ${spotId} reserved.`);
      return;
    }

    if (reservation && reservation.spotId && reservation.spotId !== spotId) {
      alert(`You already have ${reservation.spotId} reserved. Cancel it first to reserve a different spot.`);
      return;
    }

    let activeVehicleNumber = vehicleNumber;

    if (!vehicleNumber) {
      const vehicle = prompt('Enter your vehicle number:');
      if (!vehicle) return;
      activeVehicleNumber = vehicle.toUpperCase();
      setVehicleNumber(activeVehicleNumber);
      localStorage.setItem('vehicleNumber', activeVehicleNumber);
    }

    try {
      const res = await axios.post('/api/driver/reserve', {
        spotId,
        vehicleNumber: activeVehicleNumber
      });
      
      setReservation(res.data);
      alert(`Spot ${spotId} reserved successfully! Valid for 2 hours.`);
      loadData(activeVehicleNumber);
    } catch (error) {
      const detail = error?.response?.data?.detail;
      if (detail) {
        alert(detail);
      } else {
        alert('Failed to reserve spot. It may already be taken.');
      }
    }
  };

  const cancelReservation = async () => {
    if (!reservation) return;
    
    if (window.confirm('Cancel your reservation?')) {
      try {
        await axios.delete(`/api/driver/reservations/${reservation.reservationId}`);
        setReservation(null);
        alert('Reservation cancelled');
        loadData();
      } catch (error) {
        alert('Failed to cancel reservation');
      }
    }
  };

  const prebookReservation = async () => {
    const candidateVehicle = (prebookVehicle || vehicleNumber || '').trim().toUpperCase();
    if (!candidateVehicle) {
      alert('Enter your vehicle number to pre-book');
      return;
    }

    try {
      setPrebookBusy(true);
      const res = await axios.post('/api/driver/reserve/prebook', {
        vehicleNumber: candidateVehicle,
        etaMinutes: prebookEta,
        preferEco: prebookPreferEco,
        applyPolicy: true,
      });

      setReservation(res.data);
      setVehicleNumber(candidateVehicle);
      localStorage.setItem('vehicleNumber', candidateVehicle);
      loadData(candidateVehicle);
    } catch (error) {
      alert(error.response?.data?.detail || 'Failed to pre-book smart spot');
    } finally {
      setPrebookBusy(false);
    }
  };

  const lookupReservationForVehicle = async () => {
    const candidateVehicle = (prebookVehicle || vehicleNumber || '').trim().toUpperCase();
    if (!candidateVehicle) {
      alert('Enter your vehicle number first');
      return;
    }

    try {
      setLookupBusy(true);
      setLookupMessage('');
      const res = await axios.get(`/api/driver/reservations/${candidateVehicle}`);
      const found = res.data;
      setReservation(found);
      setVehicleNumber(candidateVehicle);
      localStorage.setItem('vehicleNumber', candidateVehicle);
      setSearchQuery(found.spotId || '');

      if (found.spotId) {
        setTimeout(() => highlightSpot(found.spotId), 100);
      }

      setLookupMessage(`Go to ${found.spotId}. Best path is ${found.routeMeters || 'n/a'} m.`);
    } catch (error) {
      setReservation(null);
      setLookupMessage('No active reservation for this vehicle yet. Pre-book or reserve a spot first.');
    } finally {
      setLookupBusy(false);
    }
  };

  const highlightSpot = (spotId) => {
    const element = document.getElementById(`spot-${spotId}`);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      element.classList.add('highlight');
      setTimeout(() => element.classList.remove('highlight'), 2000);
    }
  };

  if (loading) {
    return <div className="loading-container"><div className="loading"></div></div>;
  }

  return (
    <div className={`driver-portal ${darkMode ? 'dark-mode' : ''}`}>
      {/* Top Bar */}
      <div className="top-bar gradient-purple">
        <div className="top-bar-left">
          <div className="logo-container">
            <div className="logo-icon logo-stationary">
              <ParkingCircle size={32} strokeWidth={2.5} />
            </div>
            <div className="logo-text">
              <h2>SmartPark</h2>
              <span>Driver Portal</span>
            </div>
          </div>
        </div>
        <div className="top-bar-center">
          <div className="search-bar glass">
            <Search size={18} />
            <input 
              type="text" 
              placeholder="Search parking spots..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>
        <div className="top-bar-right">
          <div className="stats-summary">
            <div className="stat-item glass">
              <span className="stat-value">{statistics.free || 0}</span>
              <span className="stat-label">Free</span>
            </div>
            <div className="stat-item glass">
              <span className="stat-value">{statistics.occupied || 0}</span>
              <span className="stat-label">Occupied</span>
            </div>
          </div>
          <div className="top-actions">
            <button 
              className="icon-btn glass" 
              onClick={() => setDarkMode(!darkMode)}
              title="Toggle Dark Mode"
            >
              {darkMode ? '☀️' : '🌙'}
            </button>
            <button className="btn-back glass" onClick={() => navigate('/')}>
              <ArrowLeft size={20} />
            </button>
          </div>
        </div>
      </div>

      <div className="portal-content">
        {/* Sidebar */}
        <div className="sidebar">
          {/* Reservation Panel */}
          {reservation && (
            <div className="panel reservation-panel gradient-purple glass">
              <div className="panel-icon">
                <Shield size={24} />
              </div>
              <h3>My Reservation</h3>
              <div className="reservation-info">
                <div className="info-row">
                  <MapPin size={16} />
                  <span><strong>Spot:</strong> {reservation.spotId}</span>
                </div>
                <div className="info-row">
                  <User size={16} />
                  <span><strong>Vehicle:</strong> {reservation.vehicleNumber}</span>
                </div>
                <div className="info-row">
                  <Clock size={16} />
                  <span><strong>Expires:</strong> {new Date(reservation.expiryTime).toLocaleTimeString()}</span>
                </div>
                <div className="info-row">
                  <Route size={16} />
                  <span><strong>Best Path:</strong> {reservation.routeMeters || 'n/a'} m • {reservation.estimatedWalkMinutes || 'n/a'} min walk</span>
                </div>
                {reservation.etaMinutes && <div className="info-row"><span><strong>Arrival ETA:</strong> {reservation.etaMinutes} min</span></div>}
              </div>
              <button className="btn btn-warning" onClick={cancelReservation}>
                Cancel Reservation
              </button>

              {routeSpot && routePoints.length >= 2 && (
                <div className="route-preview">
                  <div className="route-title">Mapped Route Preview</div>
                  <svg viewBox="0 0 260 180" className="route-map-svg" role="img" aria-label="Route preview map">
                    <rect x="0" y="0" width="260" height="180" rx="12" className="route-bg" />

                    {spots.slice(0, 32).map((spot) => {
                      const p = mapPoint({ x: spot.x || 0, y: spot.y || 0 });
                      const active = spot.spotId === reservation.spotId;
                      return (
                        <g key={spot.spotId}>
                          <circle
                            cx={p.x}
                            cy={p.y}
                            r={active ? 4 : 2.5}
                            className={active ? 'route-spot-active' : 'route-spot'}
                          />
                        </g>
                      );
                    })}

                    <polyline
                      points={routePoints.map((pt) => {
                        const p = mapPoint(pt);
                        return `${p.x},${p.y}`;
                      }).join(' ')}
                      className="route-line"
                    />

                    {routePoints.map((pt, idx) => {
                      const p = mapPoint(pt);
                      return (
                        <circle
                          key={`route-point-${idx}`}
                          cx={p.x}
                          cy={p.y}
                          r={idx === 0 ? 4 : 3}
                          className={idx === 0 ? 'route-entry' : 'route-waypoint'}
                        />
                      );
                    })}

                    <text x="10" y="18" className="route-label">ENTRY</text>
                    <text x="192" y="18" className="route-label">{reservation.spotId}</text>
                  </svg>
                </div>
              )}
            </div>
          )}

          <div className="panel prebook-panel glass">
            <div className="panel-icon">
              <Route size={24} />
            </div>
            <h3>Pre-Book Before Arrival</h3>
            <p className="panel-helper">Reserve now. ANPR gate check will match this vehicle to the shortest smart path automatically.</p>
            <div className="prebook-form">
              <input
                type="text"
                className="prebook-input"
                placeholder="Vehicle number"
                value={prebookVehicle}
                onChange={(e) => setPrebookVehicle(e.target.value.toUpperCase())}
              />
              <div className="prebook-row">
                <label htmlFor="prebook-eta-input">ETA (minutes)</label>
                <input
                  id="prebook-eta-input"
                  type="number"
                  min="5"
                  max="360"
                  value={prebookEta}
                  onChange={(e) => setPrebookEta(Math.max(5, Math.min(360, Number(e.target.value) || 5)))}
                />
              </div>
              <label className="prebook-check">
                <input
                  type="checkbox"
                  checked={prebookPreferEco}
                  onChange={(e) => setPrebookPreferEco(e.target.checked)}
                />
                Prefer eco-friendly route/spot
              </label>
              <button className="btn btn-primary" onClick={prebookReservation} disabled={prebookBusy}>
                {prebookBusy ? 'Booking...' : 'Pre-Book Best Spot'}
              </button>
              <button className="btn btn-info" onClick={lookupReservationForVehicle} disabled={lookupBusy}>
                {lookupBusy ? 'Finding...' : 'Find My Reserved Spot'}
              </button>
              {lookupMessage && <p className="lookup-message">{lookupMessage}</p>}
              <button className="btn btn-success" onClick={() => navigate('/anpr-hub')}>
                Go To ANPR Gate Matching
              </button>
            </div>
          </div>

        </div>

        {/* Main Content */}
        <div className="main-content">
          <div className="action-bar glass">
            <div className="filter-group">
              <div className="filter-dropdown glass">
                <Filter size={18} />
                <select value={filterType} onChange={(e) => setFilterType(e.target.value)}>
                  <option value="all">All Spots</option>
                  <option value="free">Free Only</option>
                  <option value="ev">EV Charging</option>
                  <option value="handicap">Handicap</option>
                </select>
              </div>
              <button className="btn btn-success" onClick={findEcoSpot}>
                <Leaf size={18} /> Eco Mode
              </button>
              <button className="btn btn-primary" onClick={findNearestSpot}>
                <Target size={18} /> Find Nearest
              </button>
            </div>
          </div>

          {/* Map View - Only View for Drivers */}
          <AdvancedFilter 
            spots={spots}
            onFilterChange={(filteredSpots, stats) => {
              console.log('Filtered spots:', filteredSpots);
            }}
            onSearchChange={(query) => {
              setSearchQuery(query);
            }}
          />
          <div className="parking-map">
                {reservation && routeSpot && (
                  <div className="driver-guidance-banner">
                    <strong>Drive To:</strong> {reservation.spotId} in {routeSpot.zone}.
                    <span> Follow best path ({reservation.routeMeters || 'n/a'} m, ~{reservation.estimatedWalkMinutes || 'n/a'} min walk).</span>
                  </div>
                )}
                <div className="map-legend">
                  <span><div className="legend-box spot-free"></div> Free</span>
                  <span><div className="legend-box spot-occupied"></div> Occupied</span>
                  <span><div className="legend-box spot-reserved"></div> Reserved</span>
                  <span><div className="legend-box spot-ev"></div> EV Charging</span>
                </div>
                
                <div className="spots-grid">
                  {spots
                    .filter(spot => {
                      if (filterType === 'free') return !spot.occupied && !spot.reserved;
                      if (filterType === 'ev') return spot.evCharging;
                      if (filterType === 'handicap') return spot.handicap;
                      return true;
                    })
                    .filter(spot => searchQuery === '' || spot.spotId.toLowerCase().includes(searchQuery.toLowerCase()) || spot.zone.toLowerCase().includes(searchQuery.toLowerCase()))
                    .map(spot => (
                    <div
                      key={spot.id}
                      id={`spot-${spot.spotId}`}
                      className={`parking-spot ${
                        spot.occupied ? 'spot-occupied' : 
                        spot.reserved ? 'spot-reserved' : 
                        'spot-free'
                      } ${reservation?.spotId === spot.spotId ? 'my-reserved-spot' : ''}`}
                      title={`${spot.spotId} - ${spot.zone}`}
                    >
                      <div onClick={() => !spot.occupied && !spot.reserved && reserveSpot(spot.spotId)}>
                        <span className="spot-id">{spot.spotId}</span>
                        <div className="spot-features">
                          {spot.shaded && <span className="spot-icon" title="Shaded">{'\u2600\uFE0F'}</span>}
                          {spot.evCharging && <span className="spot-icon" title="EV Charging">{'\u26A1'}</span>}
                          {spot.handicap && <span className="spot-icon" title="Handicap">{'\u267F'}</span>}
                        </div>
                        {spot.occupied ? (
                          <button className="btn btn-danger btn-sm" disabled>
                            Occupied
                          </button>
                        ) : spot.reserved ? (
                          <button className="btn btn-warning btn-sm" disabled>
                            {reservation?.spotId === spot.spotId ? 'Go Here' : 'Reserved'}
                          </button>
                        ) : (
                          <button className="btn btn-success btn-sm">
                            Quick Reserve
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

      {/* Bottom Navigation */}
      <div className="bottom-nav">
        <button 
          className="nav-btn active"
        >
          <Home size={24} />
          <span>Home</span>
        </button>
        <button 
          className="nav-btn active"
        >
          <MapPin size={24} />
          <span>Map</span>
        </button>
        <button className="nav-btn"><User size={24} /><span>Profile</span></button>
      </div>
    </div>
  );
}

export default DriverPortal;






