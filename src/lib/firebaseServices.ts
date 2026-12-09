import type { Functions } from 'firebase/functions';
import type { Messaging } from 'firebase/messaging';
import type { FirebaseStorage } from 'firebase/storage';
import { getFirebaseAppInstance } from './firebase';

/**
 * Future Firebase Service Architecture Hooks (Phase 2A Preparation).
 *
 * Intentionally lazy and unmounted during Phase 2A so unrelated services are not
 * activated before authentication, church workspace bootstrap, and rules are finalized.
 */

export interface FutureFirebaseServicesRegistry {
  getStorageIfEnabled: () => Promise<FirebaseStorage | null>;
  getFunctionsIfEnabled: (region?: string) => Promise<Functions | null>;
  getMessagingIfSupported: () => Promise<Messaging | null>;
}

export const futureFirebaseServices: FutureFirebaseServicesRegistry = {
  async getStorageIfEnabled(): Promise<FirebaseStorage | null> {
    const app = getFirebaseAppInstance();
    if (!app) return null;
    const { getStorage } = await import('firebase/storage');
    return getStorage(app);
  },

  async getFunctionsIfEnabled(region?: string): Promise<Functions | null> {
    const app = getFirebaseAppInstance();
    if (!app) return null;
    const { getFunctions } = await import('firebase/functions');
    return region ? getFunctions(app, region) : getFunctions(app);
  },

  async getMessagingIfSupported(): Promise<Messaging | null> {
    const app = getFirebaseAppInstance();
    if (!app || typeof window === 'undefined') return null;
    const { getMessaging, isSupported } = await import('firebase/messaging');
    const supported = await isSupported();
    return supported ? getMessaging(app) : null;
  },
};
