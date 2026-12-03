import api from './api.js';

/**
 * Call the Express GET /api/health endpoint to verify backend connectivity.
 */
export async function checkBackendHealth() {
  const response = await api.get('/health');
  return response.data;
}
