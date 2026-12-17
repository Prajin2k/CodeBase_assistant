import React, { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import Home from './pages/Home';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import Workspace from './pages/Workspace';
import BrandLogo from './components/BrandLogo';

const ProtectedRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="d-flex justify-content-center align-items-center vh-100" style={{ backgroundColor: '#050816' }}>
        <div className="text-center">
          <div className="d-flex justify-content-center" role="status" aria-label="Securing session">
            <BrandLogo variant="symbol" size="lg" loading />
          </div>
          <p className="mt-3 text-secondary">Securing session...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return children;
};

const AuthRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="d-flex justify-content-center align-items-center vh-100" style={{ backgroundColor: '#050816' }}>
        <div className="text-center" role="status" aria-label="Loading">
          <BrandLogo variant="symbol" size="lg" loading />
        </div>
      </div>
    );
  }

  if (user) {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
};

const RouteSeo = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    const isPublicLanding = pathname === '/';
    const titles = {
      '/': 'RepoDecode — AI Codebase Intelligence',
      '/login': 'Sign In — RepoDecode',
      '/register': 'Create Account — RepoDecode',
      '/dashboard': 'Dashboard — RepoDecode',
    };
    document.title = pathname.startsWith('/workspace')
      ? 'Workspace — RepoDecode'
      : titles[pathname] || 'RepoDecode — AI Codebase Intelligence';

    let robotsMeta = document.querySelector('meta[name="robots"]');
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta');
      robotsMeta.setAttribute('name', 'robots');
      document.head.appendChild(robotsMeta);
    }
    robotsMeta.setAttribute('content', isPublicLanding ? 'index, follow' : 'noindex, nofollow');

    let canonical = document.querySelector('link[rel="canonical"]');
    if (isPublicLanding) {
      if (!canonical) {
        canonical = document.createElement('link');
        canonical.setAttribute('rel', 'canonical');
        document.head.appendChild(canonical);
      }
      canonical.setAttribute('href', 'https://repodecode.vercel.app/');
    } else if (canonical) {
      canonical.remove();
    }
  }, [pathname]);

  return null;
};

function App() {
  return (
    <AuthProvider>
      <Toaster position="top-right" />
      <Router>
        <RouteSeo />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route
            path="/login"
            element={
              <AuthRoute>
                <Login />
              </AuthRoute>
            }
          />
          <Route
            path="/register"
            element={
              <AuthRoute>
                <Register />
              </AuthRoute>
            }
          />
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <Dashboard />
              </ProtectedRoute>
            }
          />
          <Route
            path="/workspace/:repoId"
            element={
              <ProtectedRoute>
                <Workspace />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Router>
    </AuthProvider>
  );
}

export default App;
