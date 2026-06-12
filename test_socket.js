import fetch from 'node-fetch';
import { io } from 'socket.io-client';

async function main(){
  try{
    // login
    const loginRes = await fetch('http://127.0.0.1:3000/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'pass123' })
    });
    const loginData = await loginRes.json();
    if(!loginRes.ok){
      console.error('Login failed', loginData);
      return;
    }
    const token = loginData.token;
    console.log('Got token:', token.substring(0,20)+'...');

    const socket = io('http://127.0.0.1:3000', { auth: { token }, reconnection: false });

    socket.on('connect', () => {
      console.log('Socket connected:', socket.id);

      // create room
      socket.emit('createRoom', {}, (resp) => {
        console.log('createRoom resp:', resp);
        const roomId = resp.roomId;

        // join the room
        socket.emit('joinRoom', { roomId }, (joinResp) => {
          console.log('joinRoom resp:', joinResp);

          // request participants list
          socket.emit('getRoomParticipants', { roomId }, (listResp) => {
            console.log('participants:', listResp);
            socket.disconnect();
            process.exit(0);
          });
        });
      });
    });

    socket.on('connect_error', (err) => {
      console.error('Socket connect error', err.message);
      process.exit(1);
    });

  }catch(err){
    console.error(err);
    process.exit(1);
  }
}

main();
