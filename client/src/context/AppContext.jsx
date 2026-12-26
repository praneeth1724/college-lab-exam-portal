import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from '../api/client';
import { syncServerClock, applyServerEpoch } from '../utils/timeSync';

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [institution, setInstitution] = useState({
    college_name: 'Institute of Engineering & Technology',
    department_name: 'Department of Computer Science & Engineering',
    default_reg_prefix: '2609',
    default_max_upload_mb: 250,
  });
  const [activeBatch, setActiveBatch] = useState(null);
  const [publicLoading, setPublicLoading] = useState(true);

  const [admin, setAdmin] = useState(null);
  const [adminChecked, setAdminChecked] = useState(false);

  const [student, setStudent] = useState(null);
  const [studentBatch, setStudentBatch] = useState(null);
  const [studentChecked, setStudentChecked] = useState(false);

  const refreshPublicStatus = useCallback(async () => {
    try {
      const res = await api.get('/public/status');
      if (res.data?.institution) setInstitution(res.data.institution);
      setActiveBatch(res.data?.activeBatch || null);
      if (res.data?.epochMs) applyServerEpoch(res.data.epochMs);
    } catch {
      // Keep previous state on brief LAN hiccup
    } finally {
      setPublicLoading(false);
    }
  }, []);

  const refreshAdmin = useCallback(async () => {
    try {
      const res = await api.get('/admin/me');
      setAdmin(res.data?.admin || null);
    } catch {
      setAdmin(null);
    } finally {
      setAdminChecked(true);
    }
  }, []);

  const refreshStudent = useCallback(async () => {
    try {
      const res = await api.get('/student/me');
      setStudent(res.data?.student || null);
      setStudentBatch(res.data?.batch || null);
      if (res.data?.epochMs) applyServerEpoch(res.data.epochMs);
      return { ok: true, data: res.data };
    } catch (err) {
      setStudent(null);
      setStudentBatch(null);
      return { ok: false, error: err?.response?.data?.error };
    } finally {
      setStudentChecked(true);
    }
  }, []);

  useEffect(() => {
    syncServerClock();
    refreshPublicStatus();

    const syncInterval = setInterval(syncServerClock, 60000);
    const onFocus = () => {
      syncServerClock();
      refreshPublicStatus();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(syncInterval);
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshPublicStatus]);

  return (
    <AppContext.Provider
      value={{
        institution,
        setInstitution,
        activeBatch,
        setActiveBatch,
        publicLoading,
        refreshPublicStatus,
        admin,
        setAdmin,
        adminChecked,
        refreshAdmin,
        student,
        setStudent,
        studentBatch,
        setStudentBatch,
        studentChecked,
        refreshStudent,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  return useContext(AppContext);
}
