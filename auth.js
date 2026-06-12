import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'default_jwt_secret';
const JWT_EXPIRES_IN = '1h';

// Almacenamiento en memoria de usuarios para esta fase inicial.
const users = new Map();

// Roles permitidos
export const ROLES = new Set(['ADMIN', 'USER', 'OPERATOR', 'COORDINADOR']);

// Inicializar usuario admin por defecto (admin:admin)
function ensureDefaultAdmin() {
  if (users.has('admin')) return;
  const passwordHash = bcrypt.hashSync('admin', 10);
  users.set('admin', { username: 'admin', passwordHash, role: 'ADMIN', active: true, tokenVersion: 0 });
}

ensureDefaultAdmin();

export async function registerUser({ username, password, role = 'USER' }) {
  if (!username || !password) {
    throw new Error('Usuario y contraseña son obligatorios');
  }

  if (users.has(username)) {
    throw new Error('El usuario ya existe');
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const normalizedRole = (role || 'USER').toString().toUpperCase();
  if (!ROLES.has(normalizedRole)) throw new Error('Role no válido');
  const user = { username, passwordHash, role: normalizedRole, active: true, tokenVersion: 0 };
  users.set(username, user);

  return { username: user.username, role: user.role };
}

export async function loginUser({ username, password }) {
  if (!username || !password) {
    throw new Error('Usuario y contraseña son obligatorios');
  }

  const user = users.get(username);
  if (!user) {
    throw new Error('Usuario o contraseña incorrectos');
  }

  if (user.active === false) {
    throw new Error('Cuenta desactivada');
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw new Error('Usuario o contraseña incorrectos');
  }

  const token = jwt.sign(
    { username: user.username, role: user.role, version: user.tokenVersion },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );

  return { user: { username: user.username, role: user.role }, token };
}

export function verifyToken(token) {
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = users.get(payload.username);
    if (!user) throw new Error('Token inválido');
    if (payload.version !== user.tokenVersion) throw new Error('Token inválido');
    if (user.active === false) throw new Error('Cuenta desactivada');
    return { username: user.username, role: user.role, version: user.tokenVersion };
  } catch (error) {
    throw new Error(error.message === 'Cuenta desactivada' ? error.message : 'Token inválido');
  }
}

export function getUser(username) {
  return users.get(username);
}

// Administración de usuarios (en memoria)
export function listUsers() {
  const arr = [];
  for (const [username, u] of users.entries()) {
    arr.push({ username: u.username, role: u.role, active: u.active ?? true });
  }
  return arr;
}

export function setUserRole(username, newRole) {
  const u = users.get(username);
  if (!u) throw new Error('Usuario no encontrado');
  const normalizedRole = (newRole || '').toString().toUpperCase();
  if (!ROLES.has(normalizedRole)) throw new Error('Role no válido');
  u.role = normalizedRole;
  users.set(username, u);
  return { username: u.username, role: u.role };
}

export function deactivateUser(username, deactivate = true) {
  const u = users.get(username);
  if (!u) throw new Error('Usuario no encontrado');
  const newActiveState = !deactivate;
  if (u.active !== newActiveState) {
    u.active = newActiveState;
    u.tokenVersion = (u.tokenVersion || 0) + 1;
    users.set(username, u);
  }
  return { username: u.username, active: u.active };
}

export function deleteUser(username) {
  if (!users.has(username)) throw new Error('Usuario no encontrado');
  users.delete(username);
  return true;
}
