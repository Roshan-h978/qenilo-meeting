import { useState } from 'react';
import { api } from '../lib/api.js';

export default function useRooms(onToast) {
  const [busy, setBusy] = useState(false);

  const request = async (path, body) => {
    setBusy(true);
    try {
      return await api(path, { method: 'POST', body });
    } catch (error) {
      onToast(error.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const createRoom = title => request('/api/rooms/', { title });
  const joinRoom = code => request(`/api/rooms/${encodeURIComponent(code.trim())}/join/`, {});

  const leaveRoom = async code => {
    try {
      await api(`/api/rooms/${encodeURIComponent(code)}/leave/`, { method: 'POST', body: {} });
    } catch {
      onToast('Your local workspace ended, but the server could not update room presence.');
    }
  };

  return { busy, createRoom, joinRoom, leaveRoom };
}
