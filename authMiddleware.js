import { verifyToken } from './auth.js';

export function jwtAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return res.status(401).json({ error: 'Autenticación requerida' });
  }

  const token = authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ error: 'Token no proporcionado' });
  }

  try {
    const payload = verifyToken(token);
    req.user = payload;
    next();
  } catch (error) {
    return res.status(401).json({ error: error.message || 'Token inválido' });
  }
}

export function socketJwtAuth(socket, next) {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error('Autenticación con token requerida')); 
  }

  try {
    const payload = verifyToken(token);
    socket.data.user = payload;
    next();
  } catch (error) {
    next(new Error(error.message || 'Token inválido'));
  }
}

export function adminAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Autenticación requerida' });
  const role = (req.user.role || '').toString().toUpperCase();
  if (role !== 'ADMIN') return res.status(403).json({ error: 'Acceso denegado: solo ADMIN' });
  next();
}
