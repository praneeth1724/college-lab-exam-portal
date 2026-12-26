import axios from 'axios';

export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  timeout: 0, // Allow large LAN file uploads and streaming exports
});

export function getApiError(err, fallback = 'An unexpected error occurred.') {
  if (err?.response?.data?.error) {
    return String(err.response.data.error);
  }
  if (typeof err?.response?.data === 'string' && err.response.data.length < 300) {
    return err.response.data;
  }
  if (err?.message) {
    return err.message;
  }
  return fallback;
}

export function triggerFileDownload(url) {
  const link = document.createElement('a');
  link.href = url;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
