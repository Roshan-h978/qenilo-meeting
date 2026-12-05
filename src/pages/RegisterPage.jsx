import React, { useState } from 'react';
import AuthLayout from '../components/AuthLayout.jsx';
import GoogleSignInButton from '../components/GoogleSignInButton.jsx';

export default function RegisterPage({ onRegister, onGoogleSignIn, googleClientId, onSignIn, error, connectionError, busy, onRetry, onClose }) {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState('student');
  const [formError, setFormError] = useState('');

  const submit = (event) => {
    event.preventDefault();
    if (password !== confirmPassword) {
      setFormError('The passwords do not match.');
      return;
    }
    setFormError('');
    onRegister({ username: username.trim(), email: email.trim(), password, role });
  };

  return <AuthLayout title="Create your account" description="Study with focus support, or build a course for your class." onClose={onClose} closeDisabled={busy} footer={<span>Already have an account? <button className="auth-link" onClick={onSignIn}>Sign in</button></span>}>
    {connectionError && <div className="auth-alert" role="alert"><span>{connectionError}</span><button onClick={onRetry}>Retry</button></div>}
    {(formError || error) && <div className="auth-error" role="alert">{formError || error}</div>}
    <form className="auth-form" onSubmit={submit}>
      <fieldset className="role-choice">
        <legend>I want to</legend>
        <label className={role === 'student' ? 'is-selected' : ''}><input type="radio" name="role" value="student" checked={role === 'student'} onChange={() => setRole('student')}/>Learn<small>Study lessons with focus support. You can still teach later.</small></label>
        <label className={role === 'instructor' ? 'is-selected' : ''}><input type="radio" name="role" value="instructor" checked={role === 'instructor'} onChange={() => setRole('instructor')}/>Teach<small>Create courses and see analytics</small></label>
      </fieldset>
      <label>Username<input autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} maxLength={150} required/></label>
      <label>Email<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} maxLength={254} required/></label>
      <label>Password<input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} minLength={12} required/></label>
      <label>Confirm password<input type="password" autoComplete="new-password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} minLength={12} required/></label>
      <button className="auth-submit" type="submit" disabled={busy || Boolean(connectionError)}>{busy ? 'Creating account…' : 'Create account'}</button>
    </form>
    <div className="auth-divider"><span>or continue with</span></div>
    <GoogleSignInButton clientId={googleClientId} onCredential={onGoogleSignIn} disabled={busy || Boolean(connectionError)}/>
  </AuthLayout>;
}
