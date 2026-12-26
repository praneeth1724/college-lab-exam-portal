import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { ToastProvider } from './context/ToastContext';

import StudentLoginPage from './pages/StudentLoginPage';
import StudentExamPage from './pages/StudentExamPage';
import AdminLoginPage from './pages/AdminLoginPage';
import AdminMonitorPage from './pages/AdminMonitorPage';
import AdminBatchesPage from './pages/AdminBatchesPage';
import AdminStudentsPage from './pages/AdminStudentsPage';
import AdminQuestionsPage from './pages/AdminQuestionsPage';
import AdminArchivesPage from './pages/AdminArchivesPage';
import AdminSettingsPage from './pages/AdminSettingsPage';

function RequireAdminRoute({ children }) {
  const { admin, adminChecked, refreshAdmin } = useApp();

  useEffect(() => {
    if (!adminChecked) refreshAdmin();
  }, [adminChecked, refreshAdmin]);

  if (!adminChecked) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center text-sm text-slate-600 gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-navy" /> Verifying Examiner Session...
      </div>
    );
  }

  if (!admin) {
    return <Navigate to="/admin/login" replace />;
  }

  return children;
}

export default function App() {
  return (
    <ToastProvider>
      <AppProvider>
        <BrowserRouter>
          <Routes>
            {/* Student Portal */}
            <Route path="/" element={<StudentLoginPage />} />
            <Route path="/exam" element={<StudentExamPage />} />

            {/* Examiner / Admin Portal */}
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route
              path="/admin"
              element={
                <RequireAdminRoute>
                  <AdminMonitorPage />
                </RequireAdminRoute>
              }
            />
            <Route
              path="/admin/batches"
              element={
                <RequireAdminRoute>
                  <AdminBatchesPage />
                </RequireAdminRoute>
              }
            />
            <Route
              path="/admin/students"
              element={
                <RequireAdminRoute>
                  <AdminStudentsPage />
                </RequireAdminRoute>
              }
            />
            <Route
              path="/admin/questions"
              element={
                <RequireAdminRoute>
                  <AdminQuestionsPage />
                </RequireAdminRoute>
              }
            />
            <Route
              path="/admin/archives"
              element={
                <RequireAdminRoute>
                  <AdminArchivesPage />
                </RequireAdminRoute>
              }
            />
            <Route
              path="/admin/settings"
              element={
                <RequireAdminRoute>
                  <AdminSettingsPage />
                </RequireAdminRoute>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AppProvider>
    </ToastProvider>
  );
}
