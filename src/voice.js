import { io } from 'socket.io-client';
import * as mediasoupClient from 'mediasoup-client';

let socket = null;
let device;
let producerTransport;
let consumerTransport;
let audioProducer;
let videoProducer;
let localStream;
let currentRoom = null;
let micMuted = true;
let cameraOn = false;
let audioOn = false;

// Variables de estado de autenticación
let currentUser = null;
let currentToken = null;

const SERVER_BASE = `${window.location.protocol}//${window.location.hostname}:3000`;
const btnConnect = document.getElementById('btn-connect');
const btnPublishAudio = document.getElementById('btn-publish-audio');
const btnPublishVideo = document.getElementById('btn-publish-video');
const btnToggleMic = document.getElementById('btn-toggle-mic');
const btnToggleVideo = document.getElementById('btn-toggle-video');
const statusText = document.getElementById('connection-status');
const btnCreateRoom = document.getElementById('btn-create-room');
const btnJoinRoom = document.getElementById('btn-join-room');
const btnLeaveRoom = document.getElementById('btn-leave-room');
const roomIdInput = document.getElementById('room-id');
const participantsList = document.getElementById('participants-list');
const videoGrid = document.getElementById('video-grid');
const authPanel = document.getElementById('auth-panel');
const appPanel = document.getElementById('app-panel');
const btnShareScreen = document.getElementById('btn-share-screen');
const adminUsersTableBody = document.querySelector('#admin-users-table tbody');
const adminStatusText = document.getElementById('admin-status');

// Secciones
const mediaControlsSection = document.getElementById('media-controls');
const roomControlsSection = document.getElementById('room-controls');
const videoSection = document.getElementById('video-section');
const roomStatusText = document.getElementById('room-status');

// Tabs de vista
const viewTabsContainer = document.getElementById('view-tabs-container');
const tabCoordination = document.getElementById('tab-coordination');
const tabAdmin = document.getElementById('tab-admin');
const viewCoordination = document.getElementById('view-coordination');
const viewAdmin = document.getElementById('view-admin');
const panelTitle = document.getElementById('panel-title');

// Microinteraction helpers
const globalStatusEl = document.getElementById('global-status');

function updateGlobalStatus(message, type = 'info') {
  if (!globalStatusEl) return;
  globalStatusEl.innerText = message || '';
  if (type === 'error') globalStatusEl.style.color = '#FFB36B';
  else if (type === 'success') globalStatusEl.style.color = '#2ECC8A';
  else globalStatusEl.style.color = '';
}

function setBtnLoading(btn, loading, label) {
  if (!btn) return;
  if (loading) {
    if (!btn.dataset._label) btn.dataset._label = btn.innerHTML;
    btn.innerHTML = (label ? label + ' ' : '') + '<span class="spinner" aria-hidden="true"></span>';
    btn.disabled = true;
  } else {
    if (btn.dataset._label) btn.innerHTML = btn.dataset._label;
    btn.disabled = false;
    delete btn.dataset._label;
  }
}

function setStatusMessage(message, isError = false) {
  if (!statusText) return;
  statusText.innerText = message;
  statusText.style.color = isError ? 'red' : '#333';
}

function setAdminStatusMessage(message, type = 'info') {
  if (!adminStatusText) return;
  adminStatusText.innerText = message || '\u00A0';
  adminStatusText.style.color = type === 'error' ? '#d03838' : type === 'success' ? '#0b5ed7' : '#333';
}

function switchViewTab(tab) {
  if (tab === 'coordination') {
    viewCoordination.classList.add('active');
    viewAdmin.classList.remove('active');
    tabCoordination.classList.add('active');
    tabAdmin.classList.remove('active');
    panelTitle.innerText = 'Sala de Coordinación';
  } else if (tab === 'admin') {
    viewAdmin.classList.add('active');
    viewCoordination.classList.remove('active');
    tabAdmin.classList.add('active');
    tabCoordination.classList.remove('active');
    panelTitle.innerText = 'Administración';
  }
}
window.switchViewTab = switchViewTab;

async function refreshCurrentUser() {
  if (!currentToken) return;
  try {
    const response = await fetch(`${SERVER_BASE}/api/me`, {
      headers: { Authorization: `Bearer ${currentToken}` }
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Error actualizando usuario');
    }
    currentUser = data.user;
    localStorage.setItem('auth_user', JSON.stringify(currentUser));
    document.getElementById('username-display').innerText = currentUser.username;
    document.getElementById('role-display').innerText = currentUser.role;
    const isAdminUser = currentUser && (currentUser.role || '').toString().toUpperCase() === 'ADMIN';
    if (viewTabsContainer) {
      viewTabsContainer.style.display = isAdminUser ? 'flex' : 'none';
    }
    if (tabAdmin) {
      tabAdmin.disabled = !isAdminUser;
    }
  } catch (err) {
    console.error('Error refreshCurrentUser', err);
    handleLogout();
    alert('La sesión ha caducado o no tiene permisos. Por favor inicia sesión de nuevo.');
  }
}

const LOCAL_DEBUG_HOSTNAMES = new Set(['localhost', '127.0.0.1']);

// Compartir pantalla local-only: HTTPS es obligatorio en producción,
// pero localhost y 127.0.0.1 se permiten durante el desarrollo.
let screenStream = null;
let previousCameraTrack = null;
let screenPreviewElement = null;
let isScreenSharing = false;

function isLocalDebugEnvironment() {
  return LOCAL_DEBUG_HOSTNAMES.has(window.location.hostname);
}

function updateScreenShareButtonState() {
  if (!btnShareScreen) return;
  const connected = !!(socket && socket.connected);
  const allowed = isLocalDebugEnvironment() && connected;
  btnShareScreen.disabled = !allowed;

  if (!isLocalDebugEnvironment()) {
    btnShareScreen.title = 'Compartir pantalla solo está disponible en localhost o 127.0.0.1';
  } else if (!connected) {
    btnShareScreen.title = 'Conéctate primero para habilitar compartir pantalla';
  } else {
    btnShareScreen.title = 'Compartir pantalla local usando getDisplayMedia()';
  }
}

// ==========================================
// AUTENTICACIÓN: REGISTRO Y LOGIN
// ==========================================
window.switchTab = function(tab) {
  document.getElementById('login-form').classList.remove('active');
  document.getElementById('register-form').classList.remove('active');
  document.getElementById('tab-login').classList.remove('active');
  document.getElementById('tab-register').classList.remove('active');
  
  if (tab === 'login') {
    document.getElementById('login-form').classList.add('active');
    document.getElementById('tab-login').classList.add('active');
  } else {
    document.getElementById('register-form').classList.add('active');
    document.getElementById('tab-register').classList.add('active');
  }
};

window.handleRegister = async function() {
  const username = document.getElementById('register-username').value.trim();
  const password = document.getElementById('register-password').value.trim();
  const role = document.getElementById('register-role').value;
  const statusEl = document.getElementById('register-status');

  if (!username || !password) {
    statusEl.innerText = 'Usuario y contraseña requeridos';
    return;
  }

  try {
    const res = await fetch(`${SERVER_BASE}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, role })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    statusEl.innerText = `✓ Registrado exitosamente. Ahora inicia sesión.`;
    statusEl.style.color = 'green';
    setTimeout(() => window.switchTab('login'), 1500);
  } catch (error) {
    statusEl.innerText = error.message;
    statusEl.style.color = 'red';
  }
};

window.handleLogin = async function() {
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value.trim();
  const statusEl = document.getElementById('login-status');

  if (!username || !password) {
    statusEl.innerText = 'Usuario y contraseña requeridos';
    return;
  }

  try {
    const res = await fetch(`${SERVER_BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    currentUser = data.user;
    currentToken = data.token;
    
    // Guardar token en localStorage
    localStorage.setItem('auth_token', currentToken);
    localStorage.setItem('auth_user', JSON.stringify(currentUser));

    // Mostrar panel de app, ocultar de auth
    authPanel.style.display = 'none';
    appPanel.style.display = 'block';
    document.getElementById('username-display').innerText = currentUser.username;
    document.getElementById('role-display').innerText = currentUser.role;

    // Mostrar/ocultar tabs de admin
    const isAdmin = currentUser && (currentUser.role || '').toString().toUpperCase() === 'ADMIN';
    if (viewTabsContainer) {
      viewTabsContainer.style.display = isAdmin ? 'flex' : 'none';
    }
    if (tabAdmin) {
      tabAdmin.disabled = !isAdmin;
    }

    setStatusMessage('Sesión iniciada correctamente.', false);
    updateScreenShareButtonState();
    statusEl.innerText = '';
  } catch (error) {
    statusEl.innerText = error.message;
    statusEl.style.color = 'red';
  }
};

window.handleLogout = function() {
  // Limpiar estado
  localStorage.removeItem('auth_token');
  localStorage.removeItem('auth_user');
  currentUser = null;
  currentToken = null;
  currentRoom = null;

  // Desconectar socket si existe
  if (socket) {
    socket.disconnect();
    socket = null;
  }

  // Resetear UI
  authPanel.style.display = 'flex';
  appPanel.style.display = 'none';
  viewTabsContainer.style.display = 'none';
  mediaControlsSection.style.display = 'none';
  roomControlsSection.style.display = 'none';
  videoSection.style.display = 'none';
  switchViewTab('coordination');
  btnToggleMic.disabled = true;
  btnToggleVideo.disabled = true;
  document.getElementById('login-username').value = '';
  document.getElementById('login-password').value = '';
  document.getElementById('register-username').value = '';
  document.getElementById('register-password').value = '';
  document.getElementById('login-status').innerText = '';
  document.getElementById('register-status').innerText = '';
  document.getElementById('login-status').style.color = 'red';
  document.getElementById('register-status').style.color = 'red';
  if (adminStatusText) adminStatusText.innerHTML = '&nbsp;';
  updateGlobalStatus('Sesión cerrada', 'error');
  updateScreenShareButtonState();
};

// Verificar si ya hay sesión guardada
window.addEventListener('load', () => {
  const savedToken = localStorage.getItem('auth_token');
  const savedUser = localStorage.getItem('auth_user');
  
  if (savedToken && savedUser) {
    currentToken = savedToken;
    currentUser = JSON.parse(savedUser);
    
    authPanel.style.display = 'none';
    appPanel.style.display = 'block';
    document.getElementById('username-display').innerText = currentUser.username;
    document.getElementById('role-display').innerText = currentUser.role;
    const isAdmin = currentUser && (currentUser.role || '').toString().toUpperCase() === 'ADMIN';
    if (viewTabsContainer) {
      viewTabsContainer.style.display = isAdmin ? 'flex' : 'none';
    }
    if (tabAdmin) {
      tabAdmin.disabled = !isAdmin;
    }
  } else {
    authPanel.style.display = 'flex';
    appPanel.style.display = 'none';
    mediaControlsSection.style.display = 'none';
    roomControlsSection.style.display = 'none';
    videoSection.style.display = 'none';
  }

  updateScreenShareButtonState();
});

// ==========================================
// CONEXIÓN A SOCKET.IO (CON JWT)
// ==========================================
btnConnect.addEventListener('click', connectAndInitialize);
btnPublishAudio.addEventListener('click', startAudioPublishing);
btnPublishVideo.addEventListener('click', startVideoPublishing);
btnToggleMic.addEventListener('click', toggleMic);
btnToggleVideo.addEventListener('click', toggleVideo);
btnShareScreen && btnShareScreen.addEventListener('click', toggleScreenShare);
btnCreateRoom.addEventListener('click', createRoom);
btnJoinRoom.addEventListener('click', joinRoom);
btnLeaveRoom.addEventListener('click', leaveRoom);

async function connectAndInitialize() {
  statusText.innerText = "Estado: Conectando con la sala...";
  setBtnLoading(btnConnect, true, 'Conectando...');
  updateGlobalStatus('Conectando...', 'info');
  
  // Conectar Socket.IO con token JWT
  socket = io(SERVER_BASE, {
    auth: {
      token: currentToken
    }
  });

  socket.on('connect', () => {
    console.log('✓ Conectado a Socket.IO');
    updateScreenShareButtonState();
    setBtnLoading(btnConnect, false);
    updateGlobalStatus('Conectado', 'success');
    statusText.innerText = 'Estado: Conectado ✓';
    statusText.classList.add('connected');
    mediaControlsSection.style.display = 'flex';
    roomControlsSection.style.display = 'flex';
  });

  socket.on('disconnect', () => {
    console.log('⚠️ Desconectado de Socket.IO');
    updateScreenShareButtonState();
    updateGlobalStatus('Desconectado', 'error');
    statusText.innerText = 'Estado: Desconectado';
    statusText.classList.remove('connected');
    mediaControlsSection.style.display = 'none';
    roomControlsSection.style.display = 'none';
    videoSection.style.display = 'none';
  });

  socket.on('connect_error', (error) => {
    console.error('Error de conexión:', error);
    setStatusMessage(`Error de conexión: ${error.message}`, true);
    setBtnLoading(btnConnect, false);
    updateGlobalStatus(`Error conexión: ${error.message}`, 'error');
  });

  socket.on('account-deactivated', ({ message }) => {
    alert(message || 'Tu cuenta ha sido desactivada.');
    handleLogout();
  });

  socket.on('account-deleted', ({ message }) => {
    alert(message || 'Tu cuenta ha sido eliminada.');
    handleLogout();
  });

  socket.on('role-updated', async ({ newRole, message }) => {
    await refreshCurrentUser();
    setStatusMessage(message || `Tu rol ha sido actualizado a ${newRole}.`, false);
  });

  socket.on('new-producer-available', ({ producerId, kind, roomId }) => {
    if (currentRoom !== roomId) return;
    console.log('📢 Nuevo productor disponible:', producerId, kind);
    subscribeToProducer(producerId, kind);
  });

  socket.on('producer-closed', ({ producerId }) => {
    const mediaElement = document.getElementById(`audio-${producerId}`) || document.getElementById(`video-${producerId}`);
    if (mediaElement) {
      mediaElement.srcObject = null;
      mediaElement.remove();
      console.log(`🛑 Se removió el flujo remoto: ${producerId}`);
    }
  });

  socket.emit('getRtpCapabilities', async (data) => {
    try {
      device = new mediasoupClient.Device();
      await device.load({ routerRtpCapabilities: data.rtpCapabilities });
      
      statusText.innerText = "Estado: Conectado. Listo para unirse a una sala.";
      statusText.classList.add('connected');
      updateGlobalStatus('Listo', 'success');
      btnConnect.disabled = true;
      btnPublishAudio.disabled = false;
      btnPublishVideo.disabled = false;
      btnToggleMic.disabled = true;
      btnToggleVideo.disabled = true;
      
      // Crear inmediatamente el canal de recepción en segundo plano
      await createReceiverTransport();

      // Escuchar actualizaciones de participantes de la sala
      socket.on('room-participants', ({ roomId, participants }) => {
        if (currentRoom === roomId) updateParticipantsList(participants);
      });

    } catch (error) {
      console.error(error);
      statusText.innerText = "Estado: Error al unirse a la sala.";
    }
  });
}

// ==========================================
// 2. CONFIGURACIÓN EMISORA (PRODUCER)
// ==========================================
async function requestUserMedia(constraints) {
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    return navigator.mediaDevices.getUserMedia(constraints);
  }

  const getUserMedia = navigator.getUserMedia || navigator.webkitGetUserMedia || navigator.mozGetUserMedia;
  if (getUserMedia) {
    return new Promise((resolve, reject) => {
      getUserMedia.call(navigator, constraints, resolve, reject);
    });
  }

  throw new Error('getUserMedia no está disponible en este navegador o en este contexto. Usa localhost o HTTPS.');
}

async function getLocalStream(kind) {
  if (!localStream) {
    localStream = new MediaStream();
  }

  if (kind === 'audio' && localStream.getAudioTracks().length === 0) {
    const stream = await requestUserMedia({ audio: true });
    stream.getAudioTracks().forEach(track => localStream.addTrack(track));
  }
  if (kind === 'video' && localStream.getVideoTracks().length === 0) {
    const stream = await requestUserMedia({ video: true });
    stream.getVideoTracks().forEach(track => localStream.addTrack(track));
  }

  return localStream;
}

async function ensureProducerTransport() {
  if (producerTransport) return;
  return new Promise((resolve) => {
    socket.emit('createWebRtcTransport', { sender: true }, async ({ params }) => {
      if (params.error) return console.error(params.error);

      producerTransport = device.createSendTransport(params);

      producerTransport.on('connect', async ({ dtlsParameters }, callback, errback) => {
        try {
          socket.emit('transport-connect', { dtlsParameters, sender: true });
          callback();
        } catch (error) { errback(error); }
      });

      producerTransport.on('produce', async (parameters, callback, errback) => {
        try {
          socket.emit('transport-produce', {
            kind: parameters.kind,
            rtpParameters: parameters.rtpParameters,
          }, ({ id }) => { callback({ id }); });
        } catch (error) { errback(error); }
      });

      resolve();
    });
  });
}

async function startAudioPublishing() {
  statusText.innerText = 'Estado: Iniciando micrófono...';
  try {
    await ensureProducerTransport();
    await getLocalStream('audio');

    const audioTrack = localStream.getAudioTracks()[0];
    if (!audioTrack) return statusText.innerText = 'No hay pista de audio disponible.';

    audioProducer = await producerTransport.produce({ track: audioTrack });
    audioOn = true;
    micMuted = false;
    btnToggleMic.disabled = false;
    btnToggleMic.innerText = 'Silenciar micrófono';
    btnPublishAudio.disabled = true;

    if (currentRoom) socket.emit('setMuteStatus', { roomId: currentRoom, muted: false });
    statusText.innerText = 'Transmitiendo micrófono 🎙️';
  } catch (err) {
    console.error('Error al publicar audio:', err);
    statusText.innerText = `Error al activar micrófono: ${err.message}`;
  }
}

async function startVideoPublishing() {
  statusText.innerText = 'Estado: Iniciando cámara...';
  try {
    await ensureProducerTransport();
    await getLocalStream('video');

    const videoTrack = localStream.getVideoTracks()[0];
    if (!videoTrack) return statusText.innerText = 'No hay pista de video disponible.';

    videoProducer = await producerTransport.produce({ track: videoTrack });
    cameraOn = true;
    btnToggleVideo.disabled = false;
    btnToggleVideo.innerText = 'Apagar cámara';
    btnPublishVideo.disabled = true;
    statusText.innerText = 'Transmitiendo cámara 🎥';
  } catch (err) {
    console.error('Error al publicar video:', err);
    statusText.innerText = `Error al activar cámara: ${err.message}`;
  }
}
async function initializeProducerTransport() {
  return ensureProducerTransport();
}

// ==========================================
// 3. CONFIGURACIÓN RECEPTORA (CONSUMER MULTIUSUARIO)
// ==========================================
async function createReceiverTransport() {
  return new Promise((resolve) => {
    socket.emit('createWebRtcTransport', { sender: false }, async ({ params }) => {
      if (params.error) return console.error(params.error);

      consumerTransport = device.createRecvTransport(params);

      consumerTransport.on('connect', async ({ dtlsParameters }, callback, errback) => {
        try {
          socket.emit('transport-connect', { dtlsParameters, sender: false });
          callback();
        } catch (error) { errback(error); }
      });

      resolve();
    });
  });
}

// Consumir de forma individual el flujo de un usuario específico
async function subscribeToProducer(producerId, kind) {
  if (!consumerTransport) return;

  socket.emit('consume', { producerId, rtpCapabilities: device.rtpCapabilities }, async ({ params, error }) => {
    if (error) return console.error('Error consumiendo flujo:', error);

    const consumer = await consumerTransport.consume(params);
    const mediaElement = document.createElement(kind === 'video' ? 'video' : 'audio');
    mediaElement.id = `${kind}-${producerId}`;
    mediaElement.autoplay = true;
    mediaElement.playsInline = true;
    if (kind === 'video') mediaElement.muted = true;
    mediaElement.srcObject = new MediaStream([consumer.track]);

    if (kind === 'video') {
      mediaElement.style.width = '100%';
      mediaElement.style.borderRadius = '8px';
      videoGrid.appendChild(mediaElement);
    } else {
      document.body.appendChild(mediaElement);
    }

    socket.emit(`consumer-resume-${consumer.id}`);
    console.log(`🔊 Consumiento flujo ${kind} del productor remoto: ${producerId}`);
  });
}

// =========== Sala: Crear / Unir / Salir / Lista ===========
async function createRoom() {
  setBtnLoading(btnCreateRoom, true, 'Creando...');
  socket.emit('createRoom', {}, ({ roomId, error }) => {
    setBtnLoading(btnCreateRoom, false);
    if (error) return console.error('Error creando sala:', error);
    roomIdInput.value = roomId;
    statusText.innerText = `Sala creada: ${roomId}`;
  });
}

async function joinRoom() {
  const roomId = roomIdInput.value && roomIdInput.value.trim();
  if (!roomId) return alert('Introduce un ID de sala o crea una.');

  setBtnLoading(btnJoinRoom, true, 'Uniéndote...');

  const name = currentUser.username || `user-${Math.floor(Math.random()*1000)}`;

  socket.emit('joinRoom', { roomId, name }, ({ ok, participants, error }) => {
      setBtnLoading(btnJoinRoom, false);
    if (error) return console.error('Error uniendo a sala:', error);
    if (ok) {
      currentRoom = roomId;
      btnLeaveRoom.disabled = false;
      btnJoinRoom.disabled = true;
      roomIdInput.disabled = true;
      btnToggleMic.disabled = !audioProducer;
      btnToggleVideo.disabled = !videoProducer;
      updateParticipantsList(participants || []);
      statusText.innerText = `En sala: ${roomId}`;
      videoSection.style.display = 'flex';
      roomStatusText.innerText = `Conectado a: ${roomId}`;

      socket.emit('getExistingProducers', { roomId }, ({ producerInfos, error }) => {
        if (error) return console.error('Error obteniendo productores existentes:', error);
        producerInfos.forEach(({ producerId, kind }) => {
          subscribeToProducer(producerId, kind);
        });
      });
    }
  });
}

async function toggleMic() {
  if (!audioProducer) {
    alert('Debes activar el micrófono primero.');
    return;
  }

  if (micMuted) {
    await audioProducer.resume();
    micMuted = false;
    btnToggleMic.innerText = 'Silenciar micrófono';
    statusText.innerText = 'Micrófono activo';
  } else {
    await audioProducer.pause();
    micMuted = true;
    btnToggleMic.innerText = 'Activar micrófono';
    statusText.innerText = 'Micrófono silenciado';
  }

  if (currentRoom) {
    socket.emit('setMuteStatus', { roomId: currentRoom, muted: micMuted });
  }
}

async function toggleVideo() {
  if (!videoProducer) {
    alert('Debes activar la cámara primero.');
    return;
  }

  if (cameraOn) {
    await videoProducer.pause();
    cameraOn = false;
    btnToggleVideo.innerText = 'Encender cámara';
    statusText.innerText = 'Cámara apagada';
  } else {
    await videoProducer.resume();
    cameraOn = true;
    btnToggleVideo.innerText = 'Apagar cámara';
    statusText.innerText = 'Cámara encendida';
  }
}

async function leaveRoom() {
  if (!currentRoom) return;
  socket.emit('leaveRoom', { roomId: currentRoom }, ({ ok, error }) => {
    if (error) return console.error('Error saliendo de sala:', error);
    if (ok) {
      statusText.innerText = 'Has salido de la sala';
      currentRoom = null;
      btnLeaveRoom.disabled = true;
      btnJoinRoom.disabled = false;
      roomIdInput.disabled = false;
      updateParticipantsList([]);
      videoGrid.innerHTML = '';
      videoSection.style.display = 'none';
      document.querySelectorAll('audio[id^="audio-"]').forEach(el => el.remove());
    }
  });
}

function updateParticipantsList(participants) {
  participantsList.innerHTML = '';
  participants.forEach(p => {
    const li = document.createElement('li');
    const mutedText = p.muted ? '🔇' : '🎙️';
    const videoText = p.videoEnabled ? '📹' : '🚫';
    li.innerText = `${mutedText} ${videoText} ${p.name || p.id} (${p.socketId || p.id})`;
    participantsList.appendChild(li);
  });
}

// ==========================================
// ADMIN PANEL + API HELPERS
// ==========================================
function openAdminPanel() {
  if (!currentUser || (currentUser.role || '').toString().toUpperCase() !== 'ADMIN') {
    alert('Acceso denegado: se requiere rol ADMIN');
    return;
  }
  switchViewTab('admin');
  setAdminStatusMessage('Cargando usuarios...', 'info');
  fetchAdminUsers();
}
window.openAdminPanel = openAdminPanel;

async function fetchAdminUsers() {
  if (!adminUsersTableBody) return;
  try {
    const res = await fetch(`${SERVER_BASE}/admin/users`, {
      headers: { Authorization: `Bearer ${currentToken}` }
    });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 401) {
        handleLogout();
      }
      throw new Error(data.error || 'Error obteniendo usuarios');
    }
    renderAdminUsers(data.users || []);
    setAdminStatusMessage('Usuarios cargados.', 'success');
  } catch (err) {
    console.error('Error fetchAdminUsers', err);
    setAdminStatusMessage('No se pudo cargar la lista de usuarios.', 'error');
  }
}

function renderAdminUsers(users) {
  if (!adminUsersTableBody) return;
  adminUsersTableBody.innerHTML = '';
  users.forEach(u => {
    const deactivateLabel = u.active ? 'Desactivar' : 'Reactivar';
    const deactivateValue = u.active ? 'true' : 'false';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${u.username}</td>
      <td>
        <select data-username="${u.username}" class="role-select">
          <option value="ADMIN">ADMIN</option>
          <option value="USER">USER</option>
          <option value="OPERATOR">OPERATOR</option>
          <option value="COORDINADOR">COORDINADOR</option>
        </select>
      </td>
      <td>${u.active ? 'Sí' : 'No'}</td>
      <td>
        <button class="btn-role-change" data-username="${u.username}">Cambiar rol</button>
        <button class="btn-deactivate" data-username="${u.username}" data-active="${deactivateValue}">${deactivateLabel}</button>
        <button class="btn-delete" data-username="${u.username}">Eliminar</button>
      </td>
    `;
    adminUsersTableBody.appendChild(tr);
  });

  // Inicializar selects y botones
  adminUsersTableBody.querySelectorAll('.role-select').forEach(sel => {
    const username = sel.dataset.username;
    const user = users.find(x => x.username === username);
    if (user) sel.value = user.role;
  });

  adminUsersTableBody.querySelectorAll('.btn-role-change').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const username = e.currentTarget.dataset.username;
      const sel = adminUsersTableBody.querySelector(`select[data-username="${username}"]`);
      const newRole = sel.value;
      if (!confirm(`Confirmar cambiar rol de ${username} a ${newRole}?`)) return;
      const button = e.currentTarget;
      button.disabled = true;
      setAdminStatusMessage(`Actualizando rol de ${username}...`, 'info');
      try {
        const res = await fetch(`${SERVER_BASE}/admin/users/${username}/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentToken}` },
          body: JSON.stringify({ role: newRole })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error');
        setAdminStatusMessage('Rol actualizado correctamente.', 'success');
        if (currentUser && currentUser.username === username) {
          await refreshCurrentUser();
        }
        fetchAdminUsers();
      } catch (err) {
        setAdminStatusMessage('Error al actualizar rol: ' + err.message, 'error');
      } finally {
        button.disabled = false;
      }
    });
  });

  adminUsersTableBody.querySelectorAll('.btn-deactivate').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const username = e.currentTarget.dataset.username;
      const shouldDeactivate = e.currentTarget.dataset.active === 'true';
      const actionText = shouldDeactivate ? 'desactivar' : 'reactivar';
      if (!confirm(`Confirmar ${actionText} usuario ${username}?`)) return;
      const button = e.currentTarget;
      button.disabled = true;
      setAdminStatusMessage(`${actionText.charAt(0).toUpperCase() + actionText.slice(1)} usuario ${username}...`, 'info');
      try {
        const res = await fetch(`${SERVER_BASE}/admin/users/${username}/deactivate`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentToken}` },
          body: JSON.stringify({ deactivate: shouldDeactivate })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error');
        setAdminStatusMessage(`Usuario ${username} ${shouldDeactivate ? 'desactivado' : 'reactivado'} correctamente.`, 'success');
        fetchAdminUsers();
      } catch (err) {
        setAdminStatusMessage('Error al actualizar estado: ' + err.message, 'error');
      } finally {
        button.disabled = false;
      }
    });
  });

  adminUsersTableBody.querySelectorAll('.btn-delete').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const username = e.currentTarget.dataset.username;
      if (username === currentUser.username) { alert('No puedes eliminar tu propia cuenta'); return; }
      if (!confirm(`Confirmar eliminar usuario ${username}? Esta acción es irreversible.`)) return;
      const button = e.currentTarget;
      button.disabled = true;
      setAdminStatusMessage(`Eliminando usuario ${username}...`, 'info');
      try {
        const res = await fetch(`${SERVER_BASE}/admin/users/${username}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${currentToken}` }
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error');
        setAdminStatusMessage('Usuario eliminado correctamente.', 'success');
        fetchAdminUsers();
      } catch (err) {
        setAdminStatusMessage('Error al eliminar: ' + err.message, 'error');
      } finally {
        button.disabled = false;
      }
    });
  });
}

// ==========================================
// COMPARTIR PANTALLA
// ==========================================
async function toggleScreenShare() {
  if (!btnShareScreen) return;

  if (!isLocalDebugEnvironment()) {
    const message = 'Compartir pantalla solo está disponible en localhost o 127.0.0.1 en este modo de desarrollo.';
    statusText.innerText = message;
    return alert(message);
  }

  if (!socket || !socket.connected) {
    const message = 'Debes conectarte primero para usar compartir pantalla.';
    statusText.innerText = message;
    return alert(message);
  }

  if (!screenStream) {
    await startScreenShare();
  } else {
    await stopScreenShare();
  }
}

function createScreenPreview(stream) {
  if (!videoGrid) return;
  if (screenPreviewElement) {
    screenPreviewElement.srcObject = stream;
    return;
  }

  screenPreviewElement = document.createElement('video');
  screenPreviewElement.id = 'screen-share-preview';
  screenPreviewElement.autoplay = true;
  screenPreviewElement.playsInline = true;
  screenPreviewElement.muted = true;
  screenPreviewElement.style.width = '100%';
  screenPreviewElement.style.maxHeight = '320px';
  screenPreviewElement.style.borderRadius = '8px';
  screenPreviewElement.style.border = '2px solid #007bff';
  screenPreviewElement.style.background = '#000';
  screenPreviewElement.srcObject = stream;
  videoGrid.appendChild(screenPreviewElement);
}

function removeScreenPreview() {
  if (!screenPreviewElement) return;
  screenPreviewElement.srcObject = null;
  screenPreviewElement.remove();
  screenPreviewElement = null;
}

async function startScreenShare() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    const message = 'Tu navegador no admite getDisplayMedia(). Comparte pantalla solo en localhost o en un entorno HTTPS seguro.';
    statusText.innerText = message;
    return alert(message);
  }

  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    if (!screenStream || screenStream.getVideoTracks().length === 0) {
      throw new Error('No se obtuvo ninguna pista de pantalla.');
    }

    const screenTrack = screenStream.getVideoTracks()[0];

    if (!videoProducer) {
      await startVideoPublishing();
      await new Promise(resolve => setTimeout(resolve, 200));
    }

    if (!videoProducer) {
      throw new Error('No se pudo crear el productor de video para compartir pantalla.');
    }

    previousCameraTrack = localStream?.getVideoTracks()[0] || null;
    await videoProducer.replaceTrack({ track: screenTrack });
    createScreenPreview(screenStream);
    isScreenSharing = true;
    btnShareScreen.innerText = 'Detener Compartir';
    btnShareScreen.style.background = '#dc3545';
    statusText.innerText = 'Compartiendo pantalla...';

    screenTrack.onended = async () => { await stopScreenShare(); };
    screenStream.addEventListener('inactive', async () => { await stopScreenShare(); }, { once: true });
  } catch (err) {
    let message = 'No se pudo iniciar compartir pantalla.';
    if (err.name === 'NotAllowedError' || err.name === 'SecurityError') {
      message = 'Permiso denegado o contexto inseguro. En producción usa HTTPS; en desarrollo usa localhost/127.0.0.1.';
    } else if (err.name === 'AbortError') {
      message = 'Acción cancelada por el usuario al seleccionar la pantalla.';
    } else if (err.name === 'NotFoundError') {
      message = 'No se encontró ninguna pantalla o ventana compartible.';
    } else if (err.message && err.message.includes('Only secure origins are allowed')) {
      message = 'Compartir pantalla requiere HTTPS o localhost/127.0.0.1.';
    } else if (err.message) {
      message = err.message;
    }

    console.error('Error startScreenShare', err);
    statusText.innerText = message;
    alert(message);
    screenStream = null;
    removeScreenPreview();
    if (btnShareScreen) {
      btnShareScreen.innerText = 'Compartir Pantalla';
      btnShareScreen.style.background = '';
    }
  }
}

async function stopScreenShare() {
  if (!screenStream) return;

  try {
    if (videoProducer && previousCameraTrack && previousCameraTrack.readyState !== 'ended') {
      await videoProducer.replaceTrack({ track: previousCameraTrack });
    }

    screenStream.getTracks().forEach(track => track.stop());
    statusText.innerText = 'Compartición de pantalla detenida.';
  } catch (err) {
    console.error('Error stopScreenShare', err);
    statusText.innerText = 'Error al detener compartir pantalla.';
  } finally {
    if (screenStream) {
      screenStream.getTracks().forEach(track => track.stop());
    }
    screenStream = null;
    previousCameraTrack = null;
    isScreenSharing = false;
    removeScreenPreview();
    if (btnShareScreen) {
      btnShareScreen.innerText = 'Compartir Pantalla';
      btnShareScreen.style.background = '';
    }
  }
}
