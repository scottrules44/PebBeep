import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  onAuthStateChanged,
  signOut,
  setPersistence,
  indexedDBLocalPersistence,
  type Auth,
  type User,
} from 'firebase/auth';
import { EventEmitter } from 'events';

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyB1eSb6Xd-WQea1mX1sBtNL1OInkFlU-pA',
  authDomain: 'pebbeep.firebaseapp.com',
  projectId: 'pebbeep',
  storageBucket: 'pebbeep.firebasestorage.app',
  messagingSenderId: '694426424765',
  appId: '1:694426424765:web:36f2e38a3dc04e5694aed4',
};

export class FirebaseAuthManager extends EventEmitter {
  private app: FirebaseApp | null = null;
  private auth: Auth | null = null;
  private currentUser: User | null = null;
  private idToken: string | null = null;
  private tokenRefreshTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private config: typeof DEFAULT_FIREBASE_CONFIG) {
    super();
  }

  /**
   * Initialize Firebase and start listening for auth state changes.
   */
  initialize(): void {
    if (!this.config.apiKey) {
      console.warn('PebBeep: Firebase config not set');
      return;
    }

    this.app = initializeApp(this.config);
    this.auth = getAuth(this.app);

    // Try to set persistent auth — falls back gracefully if indexedDB unavailable
    setPersistence(this.auth, indexedDBLocalPersistence).catch(() => {
      console.log('PebBeep: indexedDB persistence unavailable, using in-memory');
    });

    onAuthStateChanged(this.auth, async (user) => {
      this.currentUser = user;
      if (user) {
        await this.refreshToken();
        this.startTokenRefresh();
        this.emit('signedIn', { uid: user.uid, email: user.email });
      } else {
        this.idToken = null;
        this.stopTokenRefresh();
        this.emit('signedOut');
      }
    });
  }

  /**
   * Sign in with email and password.
   */
  async signInWithEmail(email: string, password: string): Promise<{ uid: string }> {
    if (!this.auth) throw new Error('Firebase not initialized');
    const cred = await signInWithEmailAndPassword(this.auth, email, password);
    return { uid: cred.user.uid };
  }

  /**
   * Create a new account with email and password.
   */
  async signUpWithEmail(email: string, password: string): Promise<{ uid: string }> {
    if (!this.auth) throw new Error('Firebase not initialized');
    const cred = await createUserWithEmailAndPassword(this.auth, email, password);
    return { uid: cred.user.uid };
  }

  /**
   * Send a password reset email.
   */
  async resetPassword(email: string): Promise<void> {
    if (!this.auth) throw new Error('Firebase not initialized');
    await sendPasswordResetEmail(this.auth, email);
  }

  /**
   * Sign out.
   */
  async signOut(): Promise<void> {
    if (!this.auth) return;
    await signOut(this.auth);
  }

  /**
   * Get the current ID token for authenticating with the relay API.
   */
  async getIdToken(): Promise<string | null> {
    if (!this.currentUser) return null;
    if (this.idToken) return this.idToken;
    return this.refreshToken();
  }

  /**
   * Get the current user's UID.
   */
  getUid(): string | null {
    return this.currentUser?.uid ?? null;
  }

  /**
   * Check if user is signed in.
   */
  isSignedIn(): boolean {
    return this.currentUser !== null;
  }

  private async refreshToken(): Promise<string | null> {
    if (!this.currentUser) return null;
    try {
      this.idToken = await this.currentUser.getIdToken(true);
      this.emit('tokenRefreshed', this.idToken);
      return this.idToken;
    } catch (err) {
      this.emit('error', err);
      return null;
    }
  }

  private startTokenRefresh(): void {
    this.stopTokenRefresh();
    // Refresh token every 50 minutes (Firebase tokens expire after 60)
    this.tokenRefreshTimer = setInterval(() => this.refreshToken(), 50 * 60 * 1000);
  }

  private stopTokenRefresh(): void {
    if (this.tokenRefreshTimer) {
      clearInterval(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
  }

  destroy(): void {
    this.stopTokenRefresh();
  }
}

/**
 * Get the default Firebase config bundled with the app.
 */
export function getFirebaseConfig(): typeof DEFAULT_FIREBASE_CONFIG {
  return { ...DEFAULT_FIREBASE_CONFIG };
}
