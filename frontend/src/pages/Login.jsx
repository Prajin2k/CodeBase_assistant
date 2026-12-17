import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AuthLayout from '../components/AuthLayout';
import BrandLogo from '../components/BrandLogo';

const Login = () => {
  const [emailOrUsername, setEmailOrUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!emailOrUsername || !password) {
      setError('Please fill in all fields');
      return;
    }

    setLoading(true);
    try {
      await login(emailOrUsername, password);
      navigate('/dashboard');
    } catch (err) {
      setError(err.message || 'Invalid credentials');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout variant="login">
      <div className="text-center mb-4">
        <div className="d-flex justify-content-center mb-3">
          <BrandLogo variant="full" size="md" animated />
        </div>
        <h2 className="auth-heading text-white mb-2">Welcome Back</h2>
        <p className="auth-subtitle text-secondary mb-0">
          Sign in to continue exploring your RepoDecode workspace.
        </p>
      </div>

      {error && (
        <div className="alert alert-danger py-2 px-3 border-0 bg-danger bg-opacity-10 text-danger small rounded mb-3" role="alert">
          <i className="bi bi-exclamation-triangle-fill me-2"></i>
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="mb-3">
          <label className="form-label-custom" htmlFor="email-input">
            Username or Email
          </label>
          <input
            type="text"
            id="email-input"
            className="form-control form-control-custom auth-input"
            placeholder="Enter username or email"
            value={emailOrUsername}
            onChange={(e) => setEmailOrUsername(e.target.value)}
            required
          />
        </div>

        <div className="mb-4">
          <label className="form-label-custom" htmlFor="password-input">
            Password
          </label>
          <div className="position-relative">
            <input
              type={showPassword ? 'text' : 'password'}
              id="password-input"
              className="form-control form-control-custom auth-input pe-5"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="btn btn-link position-absolute top-50 end-0 translate-middle-y text-secondary px-3 text-decoration-none"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              <i className={`bi ${showPassword ? 'bi-eye-slash' : 'bi-eye'}`}></i>
            </button>
          </div>
        </div>

        <button
          type="submit"
          className="btn btn-primary-glow w-100 auth-submit-btn"
          disabled={loading}
          id="login-submit-btn"
        >
          {loading ? (
            <>
              <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
              Authenticating...
            </>
          ) : (
            'Sign In'
          )}
        </button>

        <p className="text-center text-secondary small mt-3 mb-0">
          Secure authentication powered by JWT session management.
        </p>
      </form>

      <div className="text-center mt-4 pt-3 border-top" style={{ borderColor: 'var(--border-color)' }}>
        <p className="text-secondary small mb-0">
          New to RepoDecode?{' '}
          <Link to="/register" className="text-gradient-primary fw-semibold text-decoration-none">
            Create an account
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
};

export default Login;
