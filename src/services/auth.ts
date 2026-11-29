import {
  AuthError,
  createUserWithEmailAndPassword,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { auth } from './firebase';
import { ErrorService } from './ErrorService';
import { isStandaloneDisplay } from '../utils/notifications';

export async function signUpWithEmail(name: string, email: string, password: string) {
  const user = (await createUserWithEmailAndPassword(auth, email, password)).user;
  if (name.trim()) {
    await updateProfile(user, { displayName: name.trim() });
  }
}

export async function signInWithEmail(email: string, password: string) {
  await signInWithEmailAndPassword(auth, email, password);
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  if (isStandaloneDisplay()) {
    await signInWithRedirect(auth, provider);
    return;
  }
  await signInWithPopup(auth, provider);
}

export interface RedirectSignInResult {
  signedIn: boolean;
  error: string;
}

export async function completeRedirectSignIn(): Promise<RedirectSignInResult> {
  try {
    const result = await getRedirectResult(auth);
    return { signedIn: result !== null, error: '' };
  } catch (e) {
    void ErrorService.logSignInFailed(e);
    return { signedIn: false, error: authErrorMessage(e) };
  }
}

export async function logout() {
  await signOut(auth);
}

export function authErrorMessage(
  error: unknown,
  action: 'login' | 'signup' = 'login',
): string {
  const fallback =
    action === 'signup'
      ? "Couldn't create your account. Check your connection and try again."
      : "Couldn't log in. Check your connection and try again.";
  const code = (error as AuthError)?.code ?? '';
  switch (code) {
    case 'auth/invalid-email':
      return 'That email address looks invalid.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password.';
    case 'auth/email-already-in-use':
      return 'An account with that email already exists. Try logging in.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return '';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google popup. Allow popups and try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a moment and try again.';
    case 'auth/operation-not-allowed':
      return "This sign-in method isn't available right now.";
    default:
      return fallback;
  }
}
