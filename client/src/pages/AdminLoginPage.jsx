import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Shield, AlertCircle, Loader2, ArrowLeft } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useApp } from '../context/AppContext';

export default function AdminLoginPage() {
  const { institution, setAdmin } = useApp();
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Examiner Login — Lab Examination Portal';
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/admin/login', { username: username.trim(), password });
      setAdmin(res.data.admin);
      navigate('/admin');
    } catch (err) {
      setError(getApiError(err, 'Invalid username or password.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        <div className="text-center space-y-1.5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-lg bg-navy text-white shadow-sm">
            <Shield className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-navy">Examiner / Admin Login</h1>
          <p className="text-xs text-slate-600">
            {institution?.college_name} · {institution?.department_name}
          </p>
        </div>

        <div className="card overflow-hidden">
          <div className="h-1 bg-navy" />
          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-crimsonErr"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label htmlFor="adminUsername" className="form-label">
                Username
              </label>
              <input
                id="adminUsername"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoFocus
                placeholder="admin"
                className="form-input"
                required
              />
            </div>

            <div>
              <label htmlFor="adminPassword" className="form-label">
                Password
              </label>
              <input
                id="adminPassword"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="Enter Examiner password"
                className="form-input"
                required
              />
            </div>

            <button type="submit" disabled={loading} className="btn-primary w-full py-2.5">
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Authenticating...
                </>
              ) : (
                'Sign In to Examiner Console'
              )}
            </button>
          </form>
        </div>

        <div className="text-center">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-academic hover:text-navy"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Return to Student Examination Login
          </Link>
        </div>
      </div>
    </div>
  );
}
