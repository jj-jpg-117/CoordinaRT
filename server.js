import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import * as mediasoup from 'mediasoup';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { registerUser, loginUser, verifyToken, listUsers, setUserRole, deactivateUser, deleteUser } from './auth.js';
import { jwtAuth, socketJwtAuth, adminAuth } from './authMiddleware.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: "*" }
});

io.use(socketJwtAuth);

// Socket.IO authentication middleware is available via socketJwtAuth,
// and ahora se aplica globalmente para proteger la sala en tiempo real.

app.use(express.json());
app.use(cors({
  origin: function(origin, callback) {
    // Permitir orígenes desde cualquier interfaz local / privada.
    if (!origin) return callback(null, true);
    callback(null, true);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));
app.use(express.static(path.join(__dirname, 'dist')));

// ==========================================
// ENDPOINTS DE AUTENTICACIÓN
// ==========================================
app.post('/api/register', async (req, res) => {
  try {
    const { username, password } = req.body;
    const user = await registerUser({ username, password, role: 'USER' });
    res.json({ ok: true, user });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const { user, token } = await loginUser({ username, password });
    res.json({ ok: true, user, token });
  } catch (error) {
    res.status(401).json({ error: error.message });
  }
});

app.get('/api/me', jwtAuth, (req, res) => {
  res.json({ ok: true, user: req.user });
});

// ==========================================
// ENDPOINTS DE ADMINISTRACIÓN (PROTEGIDOS)
// ==========================================
app.get('/admin/users', jwtAuth, adminAuth, (req, res) => {
  try {
    const users = listUsers();
    res.json({ ok: true, users });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.patch('/admin/users/:username/role', jwtAuth, adminAuth, async (req, res) => {
  try {
    const { username } = req.params;
    const { role } = req.body;
    if (!role) return res.status(400).json({ error: 'Role requerido' });
    const updated = setUserRole(username, role);
    notifyUserSockets(username, 'role-updated', {
      newRole: updated.role,
      message: `Tu rol ha sido actualizado a ${updated.role}. Refresca tu sesión para ver los nuevos permisos.`
    });
    res.json({ ok: true, user: updated });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.patch('/admin/users/:username/deactivate', jwtAuth, adminAuth, async (req, res) => {
  try {
    const { username } = req.params;
    const { deactivate } = req.body;
    if (username === req.user.username) {
      return res.status(400).json({ error: 'No puedes desactivar tu propia cuenta' });
    }
    const updated = deactivateUser(username, deactivate);
    if (deactivate) {
      notifyUserSockets(username, 'account-deactivated', {
        message: 'Tu cuenta ha sido desactivada por un administrador. Contacta al soporte para más información.'
      });
      disconnectUserSockets(username);
    }
    res.json({ ok: true, user: updated });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/admin/users/:username', jwtAuth, adminAuth, async (req, res) => {
  try {
    const { username } = req.params;
    if (username === req.user.username) {
      return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta' });
    }
    deleteUser(username);
    notifyUserSockets(username, 'account-deleted', {
      message: 'Tu cuenta ha sido eliminada por un administrador. Contacta al soporte para más información.'
    });
    disconnectUserSockets(username);
    res.json({ ok: true, message: 'Usuario eliminado' });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// ==========================================
// CONFIGURACIÓN Y ESTADO DE MEDIASOUP
// ==========================================
let worker;
let router;

const mediaCodecs = [
  {
    kind: 'audio',
    mimeType: 'audio/opus',
    clockRate: 48000,
    channels: 2
  },
  {
    kind: 'video',
    mimeType: 'video/VP8',
    clockRate: 90000,
    parameters: {}
  }
];

// Estructura de datos para mantener estado de mediasoup
const roomState = {
  // socket.id -> { sendTransport, recvTransport }
  transports: new Map(),
  // socket.id -> Map(kind -> producer)
  producers: new Map(),
  // socket.id -> Map(producerId -> consumer)
  consumers: new Map()
};

// Nueva estructura para múltiples salas (solo gestión de participantes por ahora)
// rooms: roomId -> { participants: Map(socketId -> { socketId, name }) }
const rooms = new Map();
const userSockets = new Map();

function notifyUserSockets(username, event, payload = {}) {
  const sockets = userSockets.get(username);
  if (!sockets) return;
  for (const socket of sockets) {
    socket.emit(event, payload);
  }
}

function disconnectUserSockets(username) {
  const sockets = userSockets.get(username);
  if (!sockets) return;
  for (const socket of sockets) {
    socket.disconnect(true);
  }
  userSockets.delete(username);
}

async function startMediasoup() {
  worker = await mediasoup.createWorker({
    rtcMinPort: 2000,
    rtcMaxPort: 3000,
  });

  worker.on('died', () => {
    console.error('mediasoup Worker murió. Saliendo...');
    process.exit(1);
  });

  router = await worker.createRouter({ mediaCodecs });
  console.log('🚀 Servidor Mediasoup Multiusuario (Sala Única) Iniciado');
}

startMediasoup();

async function createWebRtcTransport(router) {
  const interfaces = os.networkInterfaces();
  const listenIps = [
    { ip: '0.0.0.0', announcedIp: undefined }
  ];
  const announcedIps = new Set();
  
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name]) {
      if (net.family === 'IPv4') {
        announcedIps.add(net.address);
      }
    }
  }
  
  for (const ip of announcedIps) {
    listenIps.push({
      ip: '0.0.0.0',
      announcedIp: ip
    });
  }
  
  console.log('IPs disponibles para WebRTC:', Array.from(announcedIps).join(', '));
  
  return await router.createWebRtcTransport({
    listenIps,
    enableUdp: true,
    enableTcp: true,
    preferUdp: true,
  });
}

// ==========================================
// SEÑALIZACIÓN CON SOCKET.IO (SALA ÚNICA)
// ==========================================
io.on('connection', (socket) => {
  console.log(`👤 Usuario conectado: ${socket.id}`);

  const username = socket.data.user?.username;
  if (username) {
    if (!userSockets.has(username)) {
      userSockets.set(username, new Set());
    }
    userSockets.get(username).add(socket);
    socket.data.username = username;
    console.log(`🔐 Socket autenticado como: ${username}`);
  }

  // Helper: emitir lista de participantes de una sala
  function emitRoomParticipants(roomId) {
    const room = rooms.get(roomId);
    const participants = [];
    if (room) {
      for (const p of room.participants.values()) participants.push(p);
    }
    io.to(roomId).emit('room-participants', { roomId, participants });
  }

  function getRoomProducerInfos(roomId, excludeSocketId) {
    const room = rooms.get(roomId);
    if (!room) return [];
    const producerInfos = [];
    for (const participant of room.participants.values()) {
      if (participant.socketId === excludeSocketId) continue;
      const producersByKind = roomState.producers.get(participant.socketId);
      if (!producersByKind) continue;
      for (const [kind, producer] of producersByKind.entries()) {
        if (producer) {
          producerInfos.push({ producerId: producer.id, kind, socketId: participant.socketId, name: participant.name });
        }
      }
    }
    return producerInfos;
  }

  // 1. Enviar capacidades del router
  socket.on('getRtpCapabilities', (callback) => {
    callback({ rtpCapabilities: router.rtpCapabilities });
  });

  // ---- Gestión de Salas (crear / unirse / salir / listar participantes) ----
  socket.on('createRoom', (data, callback) => {
    try {
      const roomId = `room-${Date.now().toString(36)}-${Math.floor(Math.random()*9000+1000)}`;
      rooms.set(roomId, { participants: new Map() });
      console.log(`🆕 Sala creada: ${roomId}`);
      callback({ roomId });
    } catch (err) {
      console.error('Error creando sala:', err);
      callback({ error: err.message });
    }
  });

  socket.on('joinRoom', ({ roomId, name }, callback) => {
    try {
      if (!rooms.has(roomId)) return callback({ error: 'Sala no encontrada' });

      const room = rooms.get(roomId);
      const authName = socket.data && socket.data.user && socket.data.user.username;
      const authRole = socket.data && socket.data.user && socket.data.user.role;
      const participant = {
        socketId: socket.id,
        name: authName || name || socket.id,
        role: authRole || 'Unknown',
        muted: true,
        videoEnabled: false
      };
      const existingProducers = roomState.producers.get(socket.id);
      if (existingProducers && existingProducers.has('video')) {
        participant.videoEnabled = true;
      }
      room.participants.set(socket.id, participant);
      socket.data.roomId = roomId;

      socket.join(roomId);
      console.log(`➡️ Usuario ${socket.id} (${participant.name}) se unió a ${roomId}`);

      // Emitir lista actualizada a la sala
      emitRoomParticipants(roomId);

      callback({ ok: true, participants: Array.from(room.participants.values()) });
    } catch (err) {
      console.error('Error uniendo a sala:', err);
      callback({ error: err.message });
    }
  });

  socket.on('leaveRoom', ({ roomId }, callback) => {
    try {
      if (!rooms.has(roomId)) return callback({ error: 'Sala no encontrada' });
      const room = rooms.get(roomId);
      room.participants.delete(socket.id);
      socket.leave(roomId);
      socket.data.roomId = null;
      console.log(`⬅️ Usuario ${socket.id} salió de ${roomId}`);
      emitRoomParticipants(roomId);
      callback({ ok: true });
    } catch (err) {
      console.error('Error saliendo de sala:', err);
      callback({ error: err.message });
    }
  });

  socket.on('setMuteStatus', ({ roomId, muted }, callback) => {
    try {
      if (!rooms.has(roomId)) return callback && callback({ error: 'Sala no encontrada' });
      const room = rooms.get(roomId);
      const participant = room.participants.get(socket.id);
      if (!participant) return callback && callback({ error: 'Participante no encontrado en la sala' });

      participant.muted = Boolean(muted);
      emitRoomParticipants(roomId);
      callback && callback({ ok: true });
    } catch (err) {
      console.error('Error actualizando estado de micrófono:', err);
      callback && callback({ error: err.message });
    }
  });

  // Opcional: petición para obtener lista de participantes de una sala
  socket.on('getRoomParticipants', ({ roomId }, callback) => {
    if (!rooms.has(roomId)) return callback({ error: 'Sala no encontrada' });
    const room = rooms.get(roomId);
    callback({ participants: Array.from(room.participants.values()) });
  });


  // 2. Informar al cliente si ya existen otros productores activos en la sala
  socket.on('getExistingProducers', ({ roomId }, callback) => {
    if (!rooms.has(roomId)) return callback({ error: 'Sala no encontrada' });
    const activeProducers = getRoomProducerInfos(roomId, socket.id);
    callback({ producerInfos: activeProducers });
  });

  // 3. Crear WebRtcTransport dinámicamente y guardarlo por Socket ID
  socket.on('createWebRtcTransport', async ({ sender }, callback) => {
    try {
      const transport = await createWebRtcTransport(router);

      if (!roomState.transports.has(socket.id)) {
        roomState.transports.set(socket.id, { sendTransport: null, recvTransport: null });
      }

      const clientTransports = roomState.transports.get(socket.id);
      if (sender) clientTransports.sendTransport = transport;
      else clientTransports.recvTransport = transport;

      callback({
        params: {
          id: transport.id,
          iceParameters: transport.iceParameters,
          iceCandidates: transport.iceCandidates,
          dtlsParameters: transport.dtlsParameters,
        }
      });
    } catch (error) {
      console.error('Error creando transport:', error);
      callback({ error: error.message });
    }
  });

  // 4. Conectar el transporte específico del usuario
  socket.on('transport-connect', async ({ dtlsParameters, sender }) => {
    const clientTransports = roomState.transports.get(socket.id);
    if (clientTransports) {
      const transport = sender ? clientTransports.sendTransport : clientTransports.recvTransport;
      if (transport) await transport.connect({ dtlsParameters });
    }
  });

  // 5. Crear el Producer de un usuario y notificar a toda la sala
  socket.on('transport-produce', async ({ kind, rtpParameters }, callback) => {
    try {
      const clientTransports = roomState.transports.get(socket.id);
      if (!clientTransports || !clientTransports.sendTransport) {
        return callback({ error: 'Transporte emisor no encontrado' });
      }

      const producer = await clientTransports.sendTransport.produce({ kind, rtpParameters });
      if (!roomState.producers.has(socket.id)) {
        roomState.producers.set(socket.id, new Map());
      }
      roomState.producers.get(socket.id).set(kind, producer);

      const roomId = socket.data.roomId;
      const participantRoom = roomId && rooms.get(roomId);
      if (participantRoom) {
        const participant = participantRoom.participants.get(socket.id);
        if (participant && kind === 'video') participant.videoEnabled = true;
      }

      console.log(`🎙️  [${socket.id}] Empezó a transmitir ${kind} (Producer: ${producer.id})`);

      // NOTIFICAR A TODOS LOS DEMÁS CLIENTES EN LA MISMA SALA
      if (roomId) {
        socket.to(roomId).emit('new-producer-available', {
          producerId: producer.id,
          kind,
          socketId: socket.id,
          name: participantRoom?.participants.get(socket.id)?.name,
          roomId,
        });
      }

      callback({ id: producer.id });
    } catch (error) {
      console.error('Error al producir:', error);
      callback({ error: error.message });
    }
  });

  // 6. Crear un Consumer para que este usuario escuche a un Producer específico
  socket.on('consume', async ({ producerId, rtpCapabilities }, callback) => {
    try {
      const clientTransports = roomState.transports.get(socket.id);
      if (!clientTransports || !clientTransports.recvTransport) {
        return callback({ error: 'Transporte receptor no encontrado' });
      }

      if (!router.canConsume({ producerId, rtpCapabilities })) {
        return callback({ error: 'No se puede consumir este producer' });
      }

      const consumer = await clientTransports.recvTransport.consume({
        producerId,
        rtpCapabilities,
        paused: true,
      });

      // Almacenar el consumer de forma organizada
      if (!roomState.consumers.has(socket.id)) {
        roomState.consumers.set(socket.id, new Map());
      }
      roomState.consumers.get(socket.id).set(producerId, consumer);

      // Evento único para reanudar este consumer específico
      socket.on(`consumer-resume-${consumer.id}`, async () => {
        await consumer.resume();
        console.log(`🔊 Enviando audio del producer [${producerId}] al usuario [${socket.id}]`);
      });

      callback({
        params: {
          id: consumer.id,
          producerId,
          kind: consumer.kind,
          rtpParameters: consumer.rtpParameters,
        }
      });
    } catch (error) {
      console.error('Error al consumir:', error);
      callback({ error: error.message });
    }
  });

  // 7. Limpieza total cuando un usuario se desconecta
  socket.on('disconnect', () => {
    console.log(`❌ Usuario desconectado: ${socket.id}`);

    const username = socket.data.username;
    if (username && userSockets.has(username)) {
      const sockets = userSockets.get(username);
      sockets.delete(socket);
      if (sockets.size === 0) userSockets.delete(username);
    }

    const leftRooms = [];
    // Quitar de cualquier sala en la que estuviera
    for (const [roomId, room] of rooms.entries()) {
      if (room.participants.has(socket.id)) {
        room.participants.delete(socket.id);
        leftRooms.push(roomId);
        emitRoomParticipants(roomId);
      }
    }

    // Eliminar y cerrar Producers del usuario
    const producersByKind = roomState.producers.get(socket.id);
    if (producersByKind) {
      for (const producer of producersByKind.values()) {
        if (producer) {
          producer.close();
          for (const roomId of leftRooms) {
            socket.to(roomId).emit('producer-closed', { producerId: producer.id });
          }
        }
      }
      roomState.producers.delete(socket.id);
    }

    // Eliminar y cerrar Consumers del propio usuario
    const userConsumers = roomState.consumers.get(socket.id);
    if (userConsumers) {
      for (const consumer of userConsumers.values()) {
        consumer.close();
      }
      roomState.consumers.delete(socket.id);
    }

    // Eliminar de los consumers de otros usuarios si le estaban escuchando
    for (const [otherUserId, consumersMap] of roomState.consumers.entries()) {
      for (const producer of producersByKind?.values() || []) {
        if (producer && consumersMap.has(producer.id)) {
          consumersMap.get(producer.id).close();
          consumersMap.delete(producer.id);
        }
      }
    }

    // Cerrar Transportes
    const clientTransports = roomState.transports.get(socket.id);
    if (clientTransports) {
      if (clientTransports.sendTransport) clientTransports.sendTransport.close();
      if (clientTransports.recvTransport) clientTransports.recvTransport.close();
      roomState.transports.delete(socket.id);
    }
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor escuchando en http://127.0.0.1:${PORT}`);
});

// ==========================================
// FUNCIÓN PARA LIBERAR PUERTOS Y CERRAR RECURSOS
// ==========================================
async function gracefulShutdown() {
  console.log('\n🛑 Iniciando proceso de cierre limpio...');

  // 1. Cerrar todos los consumidores y productores de la sala
  console.log('--- Cerrando flujos de medios... ---');
  for (const [socketId, producer] of roomState.producers.entries()) {
    producer.close();
  }
  for (const [socketId, consumersMap] of roomState.consumers.entries()) {
    for (const consumer of consumersMap.values()) {
      consumer.close();
    }
  }

  // 2. Cerrar todos los transportes WebRTC abiertos
  console.log('--- Destruyendo transportes WebRTC... ---');
  for (const [socketId, clientTransports] of roomState.transports.entries()) {
    if (clientTransports.sendTransport) clientTransports.sendTransport.close();
    if (clientTransports.recvTransport) clientTransports.recvTransport.close();
  }

  // 3. Matar el proceso del Worker de Mediasoup (Libera puertos rtcMinPort/MaxPort)
  if (worker) {
    console.log('--- Terminando Worker de Mediasoup... ---');
    worker.close();
  }

  // 4. Cerrar el servidor HTTP (Esto libera el puerto 3000 de inmediato)
  if (httpServer) {
    console.log('--- Liberando puerto del servidor HTTP... ---');
    await new Promise((resolve) => {
      httpServer.close(() => {
        console.log('✨ Puerto 3000 liberado con éxito.');
        resolve();
      });
    });
  }

  console.log('👋 Cierre completado. Saliendo de forma segura.\n');
  process.exit(0);
}

// Capturar CTRL+C en la terminal
process.on('SIGINT', gracefulShutdown);

// Capturar señal de terminación estándar (ej. de herramientas de despliegue o contenedores)
process.on('SIGTERM', gracefulShutdown);