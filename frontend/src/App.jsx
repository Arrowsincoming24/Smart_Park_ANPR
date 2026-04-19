import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import HomePage from './parking/pages/HomePage';
import DriverPortal from './parking/pages/DriverPortal';
import AdminLogin from './parking/pages/AdminLogin';
import AdminDashboard from './parking/pages/AdminDashboard';
import SmartParkingHub from './parking/pages/SmartParkingHub';
import './App.css';

function App() {
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(
    localStorage.getItem('parking_admin_auth') === '1'
  );

  useEffect(() => {
    localStorage.setItem('parking_admin_auth', isAdminAuthenticated ? '1' : '0');
  }, [isAdminAuthenticated]);

  return (
    <div className="App">
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/driver" element={<DriverPortal />} />
        <Route path="/anpr-hub" element={<SmartParkingHub />} />
        <Route path="/admin/login" element={<AdminLogin setAuth={setIsAdminAuthenticated} />} />
        <Route
          path="/admin/dashboard"
          element={isAdminAuthenticated ? <AdminDashboard /> : <Navigate to="/admin/login" replace />}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}

export default App;
