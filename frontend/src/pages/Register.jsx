import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AuthLayout from '../components/AuthLayout';
import BrandLogo from '../components/BrandLogo';

const Register = () => {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { register } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!username || !email || !password) {
      setError('Please fill in all fields');
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters long');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setLoading(true);
    try {
      await register(username, email, password);
      navigate('/dashboard');
    } catch (err) {
      setError(err.message || 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout variant="register">
      <div className="text-center mb-4">
        <div className="d-flex justify-content-center mb-3">
          <BrandLogo variant="full" size="md" animated />
        </div>
        <h2 className="auth-heading text-white mb-2">Create Account</h2>
        <p className="auth-subtitle text-secondary mb-0">
          Create your AI-powered repository intelligence workspace.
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
          <label className="form-label-custom" htmlFor="username-input">
            Username
          </label>
          <input
            type="text"
            id="username-input"
            className="form-control form-control-custom auth-input"
            placeholder="dev_prajin"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </div>

        <div className="mb-3">
          <label className="form-label-custom" htmlFor="email-input">
            Email Address
          </label>
          <input
            type="email"
            id="email-input"
            className="form-control form-control-custom auth-input"
            placeholder="you@domain.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>

        <div className="mb-3">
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

        <div className="mb-4">
          <label className="form-label-custom" htmlFor="confirm-password-input">
            Confirm Password
          </label>
          <input
            type={showPassword ? 'text' : 'password'}
            id="confirm-password-input"
            className="form-control form-control-custom auth-input"
            placeholder="••••••••"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />
        </div>

        <button
          type="submit"
          className="btn btn-primary-glow w-100 auth-submit-btn"
          disabled={loading}
          id="register-submit-btn"
        >
          {loading ? (
            <>
              <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
              Creating Account...
            </>
          ) : (
            'Create Workspace'
          )}
        </button>
      </form>

      <div className="text-center mt-4 pt-3 border-top" style={{ borderColor: 'var(--border-color)' }}>
        <p className="text-secondary small mb-0">
          Already have a RepoDecode account?{' '}
          <Link to="/login" className="text-gradient-primary fw-semibold text-decoration-none">
            Sign In
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
};

export default Register;
