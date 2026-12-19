import { useCallback, useEffect, useState } from 'react';
import { ApiError, authRequest, forgetTokens, hasSessionHint, refreshAccess, SESSION_HINT_KEY, SIGNED_OUT_EVENT, signOutRequest } from '../lib/api.js';

const UNREACHABLE = 'Can’t reach the account service. Check your connection, then try again.';

export default function useAuth() {
  const [user, setUser] = useState(null);
  // Only browsers that were signed in wait for the session check; everyone else sees the page at once.
  const [loading, setLoading] = useState(hasSessionHint);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connectionError, setConnectionError] = useState('');

  // On load, the HttpOnly refresh cookie (if any) is swapped for a fresh access token.
  const refreshSession = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    setConnectionError('');
    try {
      const data = await refreshAccess();
      setUser(data?.user ?? null);
      return data?.user ?? null;
    } catch (requestError) {
      setUser(null);
      if (requestError instanceof ApiError && requestError.status === 0) setConnectionError(UNREACHABLE);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (hasSessionHint()) refreshSession();
  }, [refreshSession]);

  // A request found the session expired (or the user signed out in another tab).
  useEffect(() => {
    const signedOut = () => setUser(null);
    const syncSignOut = event => {
      if ((event.key === SESSION_HINT_KEY && event.newValue !== '1') || event.key === null) {
        forgetTokens();
        setUser(null);
      }
    };
    window.addEventListener(SIGNED_OUT_EVENT, signedOut);
    window.addEventListener('storage', syncSignOut);
    return () => {
      window.removeEventListener(SIGNED_OUT_EVENT, signedOut);
      window.removeEventListener('storage', syncSignOut);
    };
  }, []);

  const submitCredentials = async (path, values) => {
    setBusy(true);
    setError('');
    setConnectionError('');
    try {
      const data = await authRequest(path, values);
      setUser(data.user);
      return true;
    } catch (requestError) {
      if (requestError.status === 0) setConnectionError(UNREACHABLE);
      else setError(requestError.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const signIn = values => submitCredentials('/api/auth/login/', values);
  const register = values => submitCredentials('/api/auth/register/', values);
  const googleSignIn = credential => submitCredentials('/api/auth/google/', { credential });
  // Someone with a meeting link joins with just a name; the server makes a password-less guest account.
  const joinAsGuest = (name, code) => submitCredentials('/api/auth/guest/', { name, code });

  const signOut = async () => {
    setBusy(true);
    setError('');
    try {
      await signOutRequest();
      return true;
    } catch {
      // The local token is already forgotten; the cookie is cleared by the server when reachable.
      return true;
    } finally {
      setUser(null);
      setBusy(false);
    }
  };

  return { user, loading, busy, error, connectionError, clearError: () => setError(''), signIn, register, googleSignIn, joinAsGuest, signOut, refreshSession };
}
