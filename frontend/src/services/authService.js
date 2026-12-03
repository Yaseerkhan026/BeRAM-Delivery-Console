import api from './api';

export async function signIn(email, password) {
  return (await api.post('/auth/login', { email: email.trim().toLowerCase(), password })).data;
}
export async function getCurrentUser() {
  return (await api.get('/auth/me')).data.user;
}
