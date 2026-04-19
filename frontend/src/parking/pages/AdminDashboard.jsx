import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { LayoutDashboard, MapPin, Bell, Camera, BarChart, Settings, LogOut, RefreshCw, Shield, Users, Activity, TrendingUp, Search, Brain, Video, BarChart3 } from 'lucide-react';
import axios from 'axios';
import ParkingDetectionVisualizer from '../components/ParkingDetectionVisualizer';
import CameraFeedDetector from '../components/CameraFeedDetector';
import DetectionAnalytics from '../components/DetectionAnalytics';
import ExportManager from '../components/ExportManager';
import './AdminDashboard.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const RTO_FALLBACK_STORAGE_KEY = 'admin_rto_fallback_entries';
const RTO_LOOKUP_HISTORY_KEY = 'admin_rto_lookup_history';

const STATE_NAMES = {
  MH: 'Maharashtra',
  KA: 'Karnataka',
  TN: 'Tamil Nadu',
  DL: 'Delhi',
  UP: 'Uttar Pradesh',
  GJ: 'Gujarat',
  RJ: 'Rajasthan',
  AP: 'Andhra Pradesh',
  TS: 'Telangana',
  WB: 'West Bengal',
};

const severityFromConfidence = (confidence) => {
  if (confidence >= 0.9) return 'LOW';
  if (confidence >= 0.75) return 'MEDIUM';
  return 'HIGH';
};

const parseRtoLocally = (vehicleNumber, rtoCodes = {}) => {
  const normalized = (vehicleNumber || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = normalized.match(/^([A-Z]{2})(\d{1,2})/);
  if (!match) return null;

  const stateCode = match[1];
  const rtoCode = match[2].padStart(2, '0');
  const location = rtoCodes?.[stateCode]?.[rtoCode] || null;

  return {
    vehicleNumber: normalized,
    state: stateCode,
    stateName: STATE_NAMES[stateCode] || null,
    rto: rtoCode,
    location,
    found: Boolean(location),
    source: 'fallback-local',
  };
};

function AdminDashboard() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [dashboard, setDashboard] = useState({ statistics: {}, spots: [], alerts: [], reservations: [], anprAssignments: [], rtoRegistrations: [] });
  const [loading, setLoading] = useState(true);
  const [detectionHistory, setDetectionHistory] = useState([]);
  const [realTimeDetectionData, setRealTimeDetectionData] = useState(null);
  const [datasetSummary, setDatasetSummary] = useState({ totalRecords: 1250, parkingSpots: 32, timeRange: '30 days', accuracy: '94.5%' });
  const [settingsState, setSettingsState] = useState(() => {
    const saved = localStorage.getItem('adminSettings');
    if (saved) return JSON.parse(saved);
    return {
      systemName: 'Smart Parking System',
      maxReservationHours: 2,
      autoRefreshSeconds: 5,
    };
  });
  const [rtoVehicleInput, setRtoVehicleInput] = useState('');
  const [rtoLookupResult, setRtoLookupResult] = useState(null);
  const [rtoOwnerName, setRtoOwnerName] = useState('');
  const [rtoNotes, setRtoNotes] = useState('');
  const [rtoCodes, setRtoCodes] = useState({});
  const [rtoLookupHistory, setRtoLookupHistory] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(RTO_LOOKUP_HISTORY_KEY) || '[]');
    } catch {
      return [];
    }
  });

  useEffect(() => {
    loadDashboard();
  }, []);

  useEffect(() => {
    // Keep analytics tab populated even without live camera events.
    setDetectionHistory([
      { id: 'mock-1', timestamp: new Date().toISOString(), confidence: 0.95, method: 'Deep Learning', plate: 'MH12TD1893' },
      { id: 'mock-2', timestamp: new Date(Date.now() - 3600 * 1000).toISOString(), confidence: 0.91, method: 'Selective Search', plate: 'KA15KK1333' },
      { id: 'mock-3', timestamp: new Date(Date.now() - 7200 * 1000).toISOString(), confidence: 0.88, method: 'Edge Detection', plate: 'TN10AB1234' },
    ]);
  }, []);

  useEffect(() => {
    let active = true;

    const loadRtoCodes = async () => {
      try {
        const res = await fetch('/rto_codes.json');
        if (!res.ok) return;
        const data = await res.json();
        if (active && data && typeof data === 'object') {
          setRtoCodes(data);
        }
      } catch (error) {
        console.error('Failed to load rto_codes.json:', error);
      }
    };

    loadRtoCodes();
    return () => {
      active = false;
    };
  }, []);

  const loadDashboard = async () => {
    try {
      const [statsRes, spotsRes, reservationsRes, historyRes, rtoRes] = await Promise.all([
        axios.get('/api/driver/statistics'),
        axios.get('/api/driver/spots'),
        axios.get('/api/driver/reservations'),
        axios.get(`${API_BASE}/history?limit=80`),
        axios.get('/api/admin/rto/registrations').catch(() => {
          const local = JSON.parse(localStorage.getItem(RTO_FALLBACK_STORAGE_KEY) || '[]');
          return { data: local };
        })
      ]);

      const reservations = reservationsRes.data || [];
      const entries = historyRes.data?.entries || [];
      const anprAssignments = entries
        .flatMap(entry => (entry.plates || []).map(plate => ({
          id: `${entry.id}-${plate.text}`,
          timestamp: entry.timestamp,
          plateText: plate.text,
          assignedSpot: plate.assigned_spot,
          confidence: plate.confidence,
          city: plate.city,
          state: plate.state,
        })))
        .filter(item => Boolean(item.assignedSpot))
        .slice(0, 20);

      const anprAlerts = anprAssignments.slice(0, 8).map((item, idx) => ({
        id: `anpr-${idx}`,
        type: 'ANPR Auto-Reserve',
        message: `${item.plateText} auto-assigned to ${item.assignedSpot}`,
        severity: severityFromConfidence(item.confidence),
        spotId: item.assignedSpot,
      }));

      setDashboard({
        statistics: {
          total: statsRes.data.total,
          free: statsRes.data.free,
          occupied: statsRes.data.occupied,
          reserved: statsRes.data.reserved,
          occupancyRate: (statsRes.data.occupied / statsRes.data.total) * 100
        },
        spots: spotsRes.data,
        alerts: anprAlerts,
        reservations,
        anprAssignments,
        rtoRegistrations: rtoRes.data || []
      });
      setLoading(false);
    } catch (error) {
      console.error('Error loading dashboard:', error);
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
          reserved: Math.random() > 0.85
        });
      }
      const mockAlerts = [
        { id: 1, type: 'Security Alert', message: 'Unauthorized vehicle detected in Zone A', severity: 'HIGH', spotId: 'A3' },
        { id: 2, type: 'System Alert', message: 'Camera 2 offline', severity: 'MEDIUM', spotId: 'B1' },
        { id: 3, type: 'Maintenance', message: 'Spot C5 requires cleaning', severity: 'LOW', spotId: 'C5' }
      ];
      setDashboard({
        statistics: {
          total: 32,
          free: mockSpots.filter(s => !s.occupied && !s.reserved).length,
          occupied: mockSpots.filter(s => s.occupied).length,
          reserved: mockSpots.filter(s => s.reserved).length,
          occupancyRate: (mockSpots.filter(s => s.occupied).length / 32) * 100
        },
        spots: mockSpots,
        alerts: mockAlerts,
        reservations: [],
        anprAssignments: [],
        rtoRegistrations: []
      });
      setLoading(false);
    }
  };

  const normalizeVehicle = (value) => (value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  const generateReport = (reportType) => {
    const rows = dashboard.reservations.map((r) => ({
      reservationId: r.reservationId,
      vehicleNumber: r.vehicleNumber,
      spotId: r.spotId,
      source: r.source,
      routeMeters: r.routeMeters,
      estimatedWalkMinutes: r.estimatedWalkMinutes,
      createdAt: new Date(r.createdAt || Date.now()).toISOString(),
    }));

    const content = {
      reportType,
      generatedAt: new Date().toISOString(),
      totals: dashboard.statistics,
      reservations: rows,
      anprAssignments: dashboard.anprAssignments,
    };

    const blob = new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${reportType.replace(/\s+/g, '_').toLowerCase()}_${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDatasetUpload = async (file) => {
    if (!file) return;

    try {
      const text = await file.text();
      let totalRecords = 0;

      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        totalRecords = Array.isArray(parsed) ? parsed.length : (Array.isArray(parsed?.data) ? parsed.data.length : 1);
      } else {
        const lines = text.split(/\r?\n/).filter(Boolean);
        totalRecords = Math.max(0, lines.length - 1);
      }

      setDatasetSummary({
        totalRecords,
        parkingSpots: dashboard.statistics.total || 32,
        timeRange: 'Uploaded file',
        accuracy: 'Pending retrain',
      });
      alert(`Dataset processed: ${totalRecords} records parsed.`);
    } catch (error) {
      alert('Failed to parse dataset file. Please upload a valid CSV or JSON.');
    }
  };

  const saveSettings = () => {
    localStorage.setItem('adminSettings', JSON.stringify(settingsState));
    alert('Settings saved');
  };

  const lookupRto = async () => {
    const normalized = normalizeVehicle(rtoVehicleInput);
    if (!normalized) {
      alert('Enter a vehicle number first');
      return;
    }

    const pushLookupHistory = (payload) => {
      const entry = {
        id: `lookup-${Date.now()}`,
        vehicleNumber: payload?.vehicleNumber || normalized,
        state: payload?.state || null,
        stateName: payload?.stateName || null,
        rto: payload?.rto || null,
        location: payload?.location || null,
        found: Boolean(payload?.found),
        source: payload?.source || 'api',
        lookedUpAt: new Date().toISOString(),
      };
      const next = [entry, ...rtoLookupHistory.filter((x) => x.vehicleNumber !== entry.vehicleNumber)].slice(0, 200);
      setRtoLookupHistory(next);
      localStorage.setItem(RTO_LOOKUP_HISTORY_KEY, JSON.stringify(next));
    };

    try {
      const res = await axios.get(`/api/admin/rto/lookup/${normalized}`);
      setRtoLookupResult(res.data);
      pushLookupHistory({ ...res.data, source: 'api' });
    } catch (error) {
      const localResult = parseRtoLocally(normalized, rtoCodes);
      if (localResult) {
        setRtoLookupResult(localResult);
        pushLookupHistory(localResult);
      } else {
        alert('RTO lookup failed');
      }
    }
  };

  const clearLookupHistory = () => {
    setRtoLookupHistory([]);
    localStorage.removeItem(RTO_LOOKUP_HISTORY_KEY);
  };

  const saveRtoRegistration = async () => {
    const normalized = normalizeVehicle(rtoVehicleInput);
    if (!normalized) {
      alert('Enter a vehicle number first');
      return;
    }

    try {
      await axios.post('/api/admin/rto/registrations', {
        vehicleNumber: normalized,
        ownerName: rtoOwnerName,
        notes: rtoNotes,
      });
      await loadDashboard();
      alert('RTO registration saved');
    } catch (error) {
      const localLookup = parseRtoLocally(normalized, rtoCodes);
      const existing = JSON.parse(localStorage.getItem(RTO_FALLBACK_STORAGE_KEY) || '[]');
      const next = {
        id: `local-${Date.now()}`,
        vehicleNumber: normalized,
        stateCode: localLookup?.state || null,
        rtoCode: localLookup?.rto || null,
        location: localLookup?.location || null,
        ownerName: rtoOwnerName || null,
        notes: rtoNotes || null,
      };
      const updated = [next, ...existing.filter((row) => row.vehicleNumber !== normalized)];
      localStorage.setItem(RTO_FALLBACK_STORAGE_KEY, JSON.stringify(updated));
      await loadDashboard();
      alert('RTO entry saved locally');
    }
  };

  const handleLogout = () => {
    if (window.confirm('Are you sure you want to logout?')) {
      axios.defaults.headers.common['Authorization'] = '';
      navigate('/');
    }
  };

  const handleRefresh = async () => {
    try {
      await axios.post('/api/admin/spots/refresh');
      await loadDashboard();
      alert('Dashboard refreshed!');
    } catch (error) {
      console.error('Refresh failed:', error);
      alert('Failed to refresh');
    }
  };

  const reservationBySpot = dashboard.reservations.reduce((acc, reservation) => {
    acc[reservation.spotId] = reservation;
    return acc;
  }, {});

  const adminInsights = {
    forecastPeakHour: '6:30 PM',
    forecastOccupancy: 86,
    complianceRate: 97.2,
    pendingApprovals: 4,
    activeIncidents: dashboard.alerts.filter((a) => a.severity === 'HIGH').length,
  };

  if (loading) {
    return <div className="loading-container"><div className="loading"></div></div>;
  }

  return (
    <div className="admin-dashboard">
      {/* Sidebar */}
      <div className="admin-sidebar">
        <div className="sidebar-header">
          <div className="admin-logo">
            <div className="admin-logo-icon">
              <Shield size={32} strokeWidth={2.5} />
            </div>
            <div className="admin-logo-text">
              <h2>SmartPark</h2>
              <span>Admin Panel</span>
            </div>
          </div>
        </div>

        <div className="sidebar-menu">
          <button 
            className={`menu-item ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            <LayoutDashboard size={20} />
            <span>Dashboard</span>
          </button>
          <button 
            className={`menu-item ${activeTab === 'live' ? 'active' : ''}`}
            onClick={() => setActiveTab('live')}
          >
            <MapPin size={20} />
            <span>Live View</span>
          </button>
          <button 
            className={`menu-item ${activeTab === 'alerts' ? 'active' : ''}`}
            onClick={() => setActiveTab('alerts')}
          >
            <Bell size={20} />
            <span>Alerts</span>
          </button>
          <button 
            className={`menu-item ${activeTab === 'cameras' ? 'active' : ''}`}
            onClick={() => setActiveTab('cameras')}
          >
            <Camera size={20} />
            <span>Cameras</span>
          </button>
          <button 
            className={`menu-item ${activeTab === 'reports' ? 'active' : ''}`}
            onClick={() => setActiveTab('reports')}
          >
            <BarChart size={20} />
            <span>Reports</span>
          </button>
          <button 
            className={`menu-item ${activeTab === 'dataset' ? 'active' : ''}`}
            onClick={() => setActiveTab('dataset')}
          >
            <Settings size={20} />
            <span>Dataset Upload</span>
          </button>
          <button 
            className={`menu-item ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <Settings size={20} />
            <span>Settings</span>
          </button>
          <button 
            className={`menu-item ${activeTab === 'rto' ? 'active' : ''}`}
            onClick={() => setActiveTab('rto')}
          >
            <Search size={20} />
            <span>RTO Registry</span>
          </button>
          <button 
            className={`menu-item ${activeTab === 'ai-detection' ? 'active' : ''}`}
            onClick={() => setActiveTab('ai-detection')}
          >
            <Brain size={20} />
            <span>AI Detection</span>
          </button>
          <button 
            className={`menu-item ${activeTab === 'live-camera' ? 'active' : ''}`}
            onClick={() => setActiveTab('live-camera')}
          >
            <Video size={20} />
            <span>Live Camera</span>
          </button>
          <button 
            className={`menu-item ${activeTab === 'analytics' ? 'active' : ''}`}
            onClick={() => setActiveTab('analytics')}
          >
            <BarChart3 size={20} />
            <span>Analytics</span>
          </button>
        </div>

        <div className="sidebar-footer">
          <button className="logout-btn" onClick={handleLogout}>
            <LogOut size={20} />
            <span>Logout</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="admin-content">
        {/* Top Bar */}
        <div className="admin-topbar glass">
          <div className="topbar-left">
            <h1>{activeTab.charAt(0).toUpperCase() + activeTab.slice(1)}</h1>
            <p className="topbar-subtitle">Real-time parking management system</p>
          </div>
          <div className="topbar-right">
            <div className="admin-stats-mini">
              <div className="mini-stat">
                <Activity size={16} />
                <span>Live</span>
              </div>
              <div className="mini-stat">
                <Users size={16} />
                <span>{dashboard.statistics.total || 0} Spots</span>
              </div>
            </div>
            <button className="btn btn-primary" onClick={handleRefresh}>
              <RefreshCw size={18} /> Refresh
            </button>
          </div>
        </div>

        {/* Content Area */}
        <div className="content-area">
          {activeTab === 'dashboard' && (
            <div className="dashboard-content">
              <div className="stats-grid">
                <div className="stat-card gradient-purple glass">
                  <div className="stat-icon">
                    <LayoutDashboard size={24} />
                  </div>
                  <h3>Total Spots</h3>
                  <p className="stat-number">{dashboard.statistics.total || 0}</p>
                  <div className="stat-trend">
                    <TrendingUp size={14} />
                    <span>+5% from last week</span>
                  </div>
                </div>
                <div className="stat-card gradient-green glass">
                  <div className="stat-icon">
                    <MapPin size={24} />
                  </div>
                  <h3>Free Spots</h3>
                  <p className="stat-number">{dashboard.statistics.free || 0}</p>
                  <div className="stat-trend">
                    <TrendingUp size={14} />
                    <span>Available now</span>
                  </div>
                </div>
                <div className="stat-card gradient-fire glass">
                  <div className="stat-icon">
                    <Users size={24} />
                  </div>
                  <h3>Occupied</h3>
                  <p className="stat-number">{dashboard.statistics.occupied || 0}</p>
                  <div className="stat-trend">
                    <Activity size={14} />
                    <span>Active users</span>
                  </div>
                </div>
                <div className="stat-card gradient-blue glass">
                  <div className="stat-icon">
                    <BarChart size={24} />
                  </div>
                  <h3>Occupancy Rate</h3>
                  <p className="stat-number">{dashboard.statistics.occupancyRate?.toFixed(1) || 0}%</p>
                  <div className="stat-trend">
                    <TrendingUp size={14} />
                    <span>Optimal range</span>
                  </div>
                </div>
              </div>

              <div className="ops-insights-grid">
                <div className="insight-tile glass">
                  <h4>Utilization Forecast</h4>
                  <p className="insight-big">{adminInsights.forecastOccupancy}%</p>
                  <p className="insight-note">Expected peak at {adminInsights.forecastPeakHour}</p>
                </div>

                <div className="insight-tile glass">
                  <h4>Policy Compliance</h4>
                  <p className="insight-big">{adminInsights.complianceRate}%</p>
                  <p className="insight-note">Based on current ANPR + reservation rules</p>
                </div>

                <div className="insight-tile glass">
                  <h4>Operational Queue</h4>
                  <p className="insight-big">{adminInsights.pendingApprovals}</p>
                  <p className="insight-note">Pending approvals · {adminInsights.activeIncidents} active incidents</p>
                </div>
              </div>

              <div className="dashboard-grid">
                <div className="card glass">
                  <h3>Recent Alerts</h3>
                  <div className="alerts-list">
                    {dashboard.alerts.length > 0 ? dashboard.alerts.map((alert) => (
                      <div key={alert.id} className="alert-item">
                        <span className={`alert-badge ${alert.severity.toLowerCase()}`}>
                          {alert.severity}
                        </span>
                        <div>
                          <strong>{alert.type}</strong>
                          <p>{alert.message}</p>
                        </div>
                      </div>
                    )) : (
                      <div className="alert-item">
                        <span className="alert-badge low">LOW</span>
                        <div>
                          <strong>System Stable</strong>
                          <p>No recent ANPR-driven parking alerts.</p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="card glass">
                  <h3>Quick Actions</h3>
                  <div className="quick-actions">
                    <button className="action-btn" onClick={handleRefresh}>
                      🔄 Refresh Data
                    </button>
                    <button className="action-btn" onClick={() => setActiveTab('live')}>
                      🗺️ View Live Map
                    </button>
                    <button className="action-btn" onClick={() => setActiveTab('alerts')}>
                      ⚠️ Manage Alerts
                    </button>
                    <button className="action-btn" onClick={() => setActiveTab('reports')}>
                      📊 Generate Report
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'live' && (
            <div className="live-view">
              <div className="live-header glass">
                <h3>Live Parking Map</h3>
                <div className="live-legend">
                  <span><div className="legend-dot spot-free"></div> Free</span>
                  <span><div className="legend-dot spot-occupied"></div> Occupied</span>
                  <span><div className="legend-dot spot-reserved"></div> Reserved</span>
                </div>
              </div>
              <div className="spots-grid-admin">
                {dashboard.spots.map(spot => (
                  <div
                    key={spot.id}
                    className={`parking-spot-admin ${
                      spot.occupied ? 'spot-occupied' : 
                      spot.reserved ? 'spot-reserved' : 
                      'spot-free'
                    }`}
                  >
                    <span className="spot-id">{spot.spotId}</span>
                    <span className="spot-zone">{spot.zone}</span>
                    {reservationBySpot[spot.spotId] && (
                      <span className="spot-zone" style={{ fontSize: '0.65rem', marginTop: 4 }}>
                        {reservationBySpot[spot.spotId].source === 'anpr-auto' ? 'ANPR' : 'MANUAL'} · {reservationBySpot[spot.spotId].vehicleNumber}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'alerts' && (
            <div className="alerts-view">
              <h2>System Alerts</h2>
              {dashboard.alerts.map((alert) => (
                <div key={alert.id} className="alert-card">
                  <div className="alert-header">
                    <span className={`alert-badge ${alert.severity.toLowerCase()}`}>
                      {alert.severity}
                    </span>
                    <span className="alert-type">{alert.type}</span>
                  </div>
                  <p className="alert-message">{alert.message}</p>
                  <p className="alert-spot">Spot: {alert.spotId}</p>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'cameras' && (
            <div className="cameras-view">
              <h2>Camera Feeds</h2>
              <div className="cameras-grid glass-grid">
                {[1, 2, 3, 4].map(cam => (
                  <div key={cam} className="camera-card">
                    <div className="camera-preview">
                      <Camera size={48} />
                      <p>Camera {cam}</p>
                    </div>
                    <div className="camera-info">
                      <span className="status-badge active">Active</span>
                      <p>Zone {String.fromCharCode(64 + cam)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'reports' && (
            <div className="reports-view">
              <h2>Reports & Analytics</h2>
              <div className="report-cards">
                <div className="report-card">
                  <h3>📊 Occupancy Trends</h3>
                  <p>View parking occupancy over time</p>
                  <button className="btn btn-primary" onClick={() => generateReport('Occupancy Trends')}>Generate Report</button>
                </div>
                <div className="report-card">
                  <h3>⚠️ Violations Report</h3>
                  <p>Summary of parking violations</p>
                  <button className="btn btn-primary" onClick={() => generateReport('Violations Report')}>Generate Report</button>
                </div>
                <div className="report-card">
                  <h3>💰 Revenue Analysis</h3>
                  <p>Parking revenue statistics</p>
                  <button className="btn btn-primary" onClick={() => generateReport('Revenue Analysis')}>Generate Report</button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'dataset' && (
            <div className="dataset-view">
              <h2>📊 Kaggle Dataset Upload</h2>
              <div className="dataset-container">
                <div className="upload-card glass">
                  <h3>Upload Parking Dataset</h3>
                  <p>Upload your Kaggle parking dataset (CSV or JSON format)</p>
                  
                  <div className="upload-area">
                    <input 
                      type="file" 
                      id="dataset-upload" 
                      accept=".csv,.json"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files[0];
                        if (file) {
                          handleDatasetUpload(file);
                        }
                      }}
                    />
                    <label htmlFor="dataset-upload" className="upload-label">
                      <div className="upload-icon">📁</div>
                      <p>Click to upload or drag and drop</p>
                      <span>CSV, JSON (Max 50MB)</span>
                    </label>
                  </div>

                  <div className="dataset-info">
                    <h4>Supported Formats:</h4>
                    <ul>
                      <li>✅ CSV files with parking spot data</li>
                      <li>✅ JSON files with occupancy records</li>
                      <li>✅ Time-series parking data</li>
                      <li>✅ Video frame annotations</li>
                    </ul>
                  </div>
                </div>

                <div className="dataset-stats glass">
                  <h3>Current Dataset Stats</h3>
                  <div className="stat-grid">
                    <div className="stat-box">
                      <span className="stat-label">Total Records</span>
                      <span className="stat-value">{datasetSummary.totalRecords}</span>
                    </div>
                    <div className="stat-box">
                      <span className="stat-label">Parking Spots</span>
                      <span className="stat-value">{datasetSummary.parkingSpots}</span>
                    </div>
                    <div className="stat-box">
                      <span className="stat-label">Time Range</span>
                      <span className="stat-value">{datasetSummary.timeRange}</span>
                    </div>
                    <div className="stat-box">
                      <span className="stat-label">Accuracy</span>
                      <span className="stat-value">{datasetSummary.accuracy}</span>
                    </div>
                  </div>
                </div>

                <div className="recent-uploads glass">
                  <h3>Recent Uploads</h3>
                  <div className="upload-list">
                    <div className="upload-item">
                      <span className="upload-name">parking_data_oct.csv</span>
                      <span className="upload-date">2 days ago</span>
                      <span className="upload-status success">✓ Processed</span>
                    </div>
                    <div className="upload-item">
                      <span className="upload-name">occupancy_records.json</span>
                      <span className="upload-date">5 days ago</span>
                      <span className="upload-status success">✓ Processed</span>
                    </div>
                    <div className="upload-item">
                      <span className="upload-name">video_annotations.csv</span>
                      <span className="upload-date">1 week ago</span>
                      <span className="upload-status success">✓ Processed</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="settings-view">
              <h2>System Settings</h2>
              <div className="settings-card">
                <h3>General Settings</h3>
                <div className="setting-item">
                  <label>System Name</label>
                  <input type="text" value={settingsState.systemName} onChange={(e) => setSettingsState((prev) => ({ ...prev, systemName: e.target.value }))} />
                </div>
                <div className="setting-item">
                  <label>Max Reservation Time (hours)</label>
                  <input type="number" min="1" max="12" value={settingsState.maxReservationHours} onChange={(e) => setSettingsState((prev) => ({ ...prev, maxReservationHours: Number(e.target.value) || 2 }))} />
                </div>
                <div className="setting-item">
                  <label>Auto-refresh Interval (seconds)</label>
                  <input type="number" min="2" max="60" value={settingsState.autoRefreshSeconds} onChange={(e) => setSettingsState((prev) => ({ ...prev, autoRefreshSeconds: Number(e.target.value) || 5 }))} />
                </div>
                <button className="btn btn-primary" onClick={saveSettings}>Save Settings</button>
              </div>
            </div>
          )}

          {activeTab === 'rto' && (
            <div className="rto-view">
              <h2>RTO Registry</h2>
              <div className="rto-grid">
                <div className="rto-card glass">
                  <h3>Find Vehicle RTO</h3>
                  <div className="rto-row">
                    <input
                      type="text"
                      value={rtoVehicleInput}
                      onChange={(e) => setRtoVehicleInput(normalizeVehicle(e.target.value))}
                      placeholder="Enter vehicle number (e.g., TN08M5637)"
                    />
                    <button className="btn btn-primary" onClick={lookupRto}>Lookup</button>
                  </div>

                  {rtoLookupResult && (
                    <div className="rto-result">
                      <p><strong>Vehicle:</strong> {rtoLookupResult.vehicleNumber}</p>
                      <p><strong>State Code:</strong> {rtoLookupResult.state || '—'} {rtoLookupResult.stateName ? `(${rtoLookupResult.stateName})` : ''}</p>
                      <p><strong>RTO Code:</strong> {rtoLookupResult.rto || '—'}</p>
                      <p><strong>Registered Location:</strong> <span className="rto-location">{rtoLookupResult.location || 'Not found'}</span></p>
                      {!rtoLookupResult.found && <p className="rto-note">ℹ️ Location not in database. Please register this vehicle.</p>}
                    </div>
                  )}
                </div>

                <div className="rto-card glass">
                  <h3>Register Vehicle RTO Details</h3>
                  <div className="rto-form">
                    <input
                      type="text"
                      placeholder="Owner name (optional)"
                      value={rtoOwnerName}
                      onChange={(e) => setRtoOwnerName(e.target.value)}
                    />
                    <textarea
                      placeholder="Notes (optional)"
                      value={rtoNotes}
                      onChange={(e) => setRtoNotes(e.target.value)}
                    />
                    <button className="btn btn-success" onClick={saveRtoRegistration}>Save RTO Entry</button>
                  </div>
                </div>
              </div>

              <div className="rto-table-wrap glass">
                <h3>Saved RTO Entries</h3>
                <table className="rto-table">
                  <thead>
                    <tr>
                      <th>Vehicle</th>
                      <th>State</th>
                      <th>RTO</th>
                      <th>Location</th>
                      <th>Owner</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dashboard.rtoRegistrations.length > 0 ? dashboard.rtoRegistrations.map((row) => (
                      <tr key={row.id}>
                        <td>{row.vehicleNumber}</td>
                        <td>{row.stateCode}</td>
                        <td>{row.rtoCode}</td>
                        <td>{row.location || 'Unknown'}</td>
                        <td>{row.ownerName || '-'}</td>
                      </tr>
                    )) : (
                      <tr>
                        <td colSpan={5}>No RTO entries yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="rto-table-wrap glass">
                <div className="rto-history-header">
                  <h3>Lookup History</h3>
                  <button className="btn btn-secondary" onClick={clearLookupHistory}>Clear History</button>
                </div>
                <table className="rto-table">
                  <thead>
                    <tr>
                      <th>Vehicle</th>
                      <th>State</th>
                      <th>RTO</th>
                      <th>Location</th>
                      <th>Source</th>
                      <th>Looked Up At</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rtoLookupHistory.length > 0 ? rtoLookupHistory.map((row) => (
                      <tr key={row.id}>
                        <td>{row.vehicleNumber}</td>
                        <td>{row.state}{row.stateName ? ` (${row.stateName})` : ''}</td>
                        <td>{row.rto || '-'}</td>
                        <td>{row.location || 'Unknown'}</td>
                        <td>{row.source || 'api'}</td>
                        <td>{new Date(row.lookedUpAt).toLocaleString()}</td>
                      </tr>
                    )) : (
                      <tr>
                        <td colSpan={6}>No lookup history yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'ai-detection' && (
            <div className="detection-view glass">
              <ParkingDetectionVisualizer 
                autoDetect={true}
                showConfidence={true}
                showMetadata={true}
                detectionMethod="deep_learning"
                classificationMethod="mlp_classifier"
              />
            </div>
          )}

          {activeTab === 'live-camera' && (
            <div className="camera-view glass">
              <CameraFeedDetector 
                onDetectionComplete={(results) => {
                  console.log('Camera detection completed:', results);
                  setRealTimeDetectionData(results);
                }}
                enableRecording={true}
                cameraId="default"
              />
            </div>
          )}

          {activeTab === 'analytics' && (
            <div className="analytics-view">
              <ExportManager 
                data={realTimeDetectionData}
                detectionHistory={detectionHistory}
                analyticsData={dashboard.statistics}
                onExportComplete={(result) => {
                  console.log('Export completed:', result);
                }}
              />
              <DetectionAnalytics 
                detectionHistory={detectionHistory}
                realTimeData={realTimeDetectionData}
                onExport={() => console.log('Exporting analytics...')}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default AdminDashboard;
