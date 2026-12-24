import http from './http';
export const login = (data) => http.post('/auth/login', data);
export const logout = () => http.post('/auth/logout');
export const me = () => http.get('/auth/me');
export const getPasswordPolicy = () => http.get('/auth/password-policy');
