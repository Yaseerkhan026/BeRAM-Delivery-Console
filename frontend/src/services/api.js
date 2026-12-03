import axios from 'axios';

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';

/**
 * Shared Axios instance configured with the centralized backend API base URL.
 */
const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

const TOKEN_KEY = 'beram.accessToken';
let accessToken = null;
try { accessToken = sessionStorage.getItem(TOKEN_KEY); } catch { /* Memory-only session when storage is disabled. */ }
let onUnauthorized = null;
export const getAccessToken = () => accessToken;
export function setAccessToken(token) {
  accessToken = token;
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* Storage availability must not prevent login/logout. */ }
}
export function setUnauthorizedHandler(handler) { onUnauthorized = handler; }
api.interceptors.request.use((config) => {
  if (accessToken && config.url !== '/auth/login') {
    config.headers.Authorization = `Bearer ${accessToken}`;
    config._authToken = accessToken;
  }
  return config;
});
api.interceptors.response.use((response) => response, (error) => {
  // A stale response must not log out a newer session.
  if (error.response?.status === 401 && error.config?._authToken
    && error.config._authToken === accessToken) onUnauthorized?.();
  return Promise.reject(error);
});

export default api;
export { API_BASE_URL };
