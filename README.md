## Descripción

Este proyecto consiste en una plataforma de comunicación multimedia en tiempo real desarrollada con Node.js, Express, Socket.IO y Mediasoup. El sistema permite la autenticación de usuarios mediante JSON Web Tokens (JWT), la gestión de salas virtuales y la transmisión de audio y video entre múltiples participantes.

La aplicación implementa un modelo cliente-servidor y utiliza WebRTC para el intercambio eficiente de contenido multimedia.

---

## Características Principales

* Registro de usuarios.
* Inicio de sesión mediante autenticación JWT.
* Gestión de roles de usuario.
* Creación y administración de salas virtuales.
* Comunicación en tiempo real mediante Socket.IO.
* Transmisión de audio y video utilizando Mediasoup.
* Gestión de participantes conectados.
* Panel de administración de usuarios.

---

## Tecnologías Utilizadas

### Backend

* Node.js
* Express.js
* Socket.IO
* Mediasoup
* JSON Web Token (JWT)

### Frontend

* HTML5
* CSS3
* JavaScript

### Herramientas de Desarrollo

* npm
* Vite
* Git
* GitHub

---

## Requisitos Previos

Antes de ejecutar el proyecto es necesario tener instalado:

### Node.js

Versión recomendada:

* Node.js 18.x o superior

Verificar instalación:

```bash
node -v
npm -v
```

### Git

Verificar instalación:

```bash
git --version
```

---

## Instalación

### 1. Clonar el repositorio

```bash
git clone https://github.com/USUARIO/NOMBRE_REPOSITORIO.git
```

### 2. Acceder al directorio del proyecto

```bash
cd NOMBRE_REPOSITORIO
```

### 3. Instalar dependencias

```bash
npm install
```

Este comando descargará automáticamente todas las dependencias definidas en el archivo package.json.

---

## Ejecución del Proyecto

### Iniciar el servidor

```bash
npm start
```

o según la configuración definida:

```bash
node server.js
```

### Iniciar entorno de desarrollo

```bash
npm run dev
```

---

## Acceso al Sistema

Una vez iniciado el servidor, abrir el navegador y acceder a:

```text
http://localhost:5173
```

o al puerto configurado en el proyecto.

---

## Usuario Administrador Predeterminado

El sistema crea automáticamente un usuario administrador al iniciar la aplicación.

```text
Usuario: admin
Contraseña: admin
```

Se recomienda modificar estas credenciales antes de utilizar el sistema en un entorno de producción.

---

## Estructura General del Proyecto

```text
proyecto_final/
│
├── server.js
├── auth.js
├── authMiddleware.js
├── test_socket.js
├── vite.config.js
├── package.json
├── package-lock.json
├── README.md
│
├── public/
│   └── index.html
│
└── node_modules/
```

---

## Arquitectura del Sistema

La aplicación se compone de los siguientes módulos:

1. Interfaz Web (Frontend).
2. API REST basada en Express.
3. Sistema de autenticación JWT.
4. Comunicación en tiempo real mediante Socket.IO.
5. Gestión multimedia mediante Mediasoup.
6. Administración de usuarios y roles.

---

## Pruebas

Para ejecutar las pruebas disponibles:

```bash
node test_socket.js
```

---

## Consideraciones

* Los usuarios se almacenan actualmente en memoria.
* Las salas se gestionan en memoria.
* Al reiniciar el servidor se perderán los datos temporales.
* El proyecto se encuentra orientado a fines académicos y de aprendizaje.

---

## Trabajo Futuro

* Integración con bases de datos.
* Persistencia de usuarios y salas.
* Implementación mediante Docker.
* Escalabilidad horizontal.
* Mejoras de interfaz y experiencia de usuario.

