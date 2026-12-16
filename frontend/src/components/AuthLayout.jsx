import React from 'react';
import Navbar from './Navbar';

const AuthLayout = ({ children, variant = 'login' }) => {
  return (
    <div className="auth-page bg-dark-primary">
      <Navbar />
      <main className="auth-main">
        <div
          className="auth-glow"
          aria-hidden="true"
        />
        <section
          className={`glass-card glow-card auth-card auth-card--${variant} animate-slide-up`}
        >
          {children}
        </section>
      </main>
    </div>
  );
};

export default AuthLayout;
