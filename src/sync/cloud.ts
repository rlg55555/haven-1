/**
 * cloud.ts — sharing one station between phones with Firebase Firestore.
 *
 * How co-op works (simple version):
 *   - The shared station is one document in Firestore: stations/{CODE}.
 *     It holds the whole StationState as a JSON text, plus who changed it last.
 *   - Every phone LISTENS to that document. When it changes, the phone redraws.
 *   - When a player does something (build, assign, patch...), the phone runs a
 *     Firestore "transaction": read the latest station, catch it up to now,
 *     apply the action, write it back. If both players act at the same moment,
 *     Firestore retries one of them, so nothing gets lost or overwritten.
 *   - Between actions, each phone runs the clock forward by itself. Because
 *     the simulation is deterministic (see sim/tick.ts), both phones see the
 *     same thing without sending messages every second.
 *
 * Firebase is loaded only when co-op is used, so solo mode stays fast.
 */
import { FIREBASE_CONFIG } from './firebaseConfig';
import { advance, applyAction, migrate } from '../sim';
import type { Action, ActionResult, StationState } from '../sim';

type FB = {
  db: import('firebase/firestore').Firestore;
  fs: typeof import('firebase/firestore');
  uid: string;
};
let fbPromise: Promise<FB> | null = null;

export const cloudAvailable = () => FIREBASE_CONFIG !== null;

/** Connects to Firebase and signs in anonymously (no account needed). */
function connect(): Promise<FB> {
  if (!FIREBASE_CONFIG) return Promise.reject(new Error('Co-op is not set up yet (see docs/FIREBASE-SETUP.md).'));
  fbPromise ??= (async () => {
    const [{ initializeApp }, auth, fs] = await Promise.all([
      import('firebase/app'),
      import('firebase/auth'),
      import('firebase/firestore'),
    ]);
    const app = initializeApp(FIREBASE_CONFIG!);
    const a = auth.getAuth(app);
    const cred = await auth.signInAnonymously(a);
    const db = fs.getFirestore(app);
    return { db, fs, uid: cred.user.uid };
  })();
  fbPromise.catch(() => (fbPromise = null));
  return fbPromise;
}

/** Join codes avoid look-alike letters (no 0/O, 1/I/L). */
export function makeCode(): string {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += abc[Math.floor(Math.random() * abc.length)];
  return out;
}

export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

const encode = (s: StationState, uid: string) => ({ json: JSON.stringify(s), updatedAt: s.lastTick, updatedBy: uid, v: s.v });
const decode = (data: any): StationState => migrate(JSON.parse(data.json));

/** Uploads a station under a new join code. Returns the code. */
export async function createCloudStation(s: StationState): Promise<string> {
  const { db, fs, uid } = await connect();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = makeCode();
    const ref = fs.doc(db, 'stations', code);
    const created = await fs.runTransaction(db, async (tx) => {
      if ((await tx.get(ref)).exists()) return false; // code already used, try another
      tx.set(ref, { ...encode(s, uid), createdBy: uid });
      return true;
    });
    if (created) return code;
  }
  throw new Error('Could not make a join code. Try again.');
}

/** Checks a code exists. */
export async function cloudStationExists(code: string): Promise<boolean> {
  const { db, fs } = await connect();
  return (await fs.getDoc(fs.doc(db, 'stations', code))).exists();
}

/**
 * Listens for changes to a shared station. `onState` runs right away and
 * again every time either player changes something. Returns a stop function.
 */
export async function watchCloudStation(
  code: string,
  onState: (s: StationState) => void,
  onError: (e: Error) => void,
): Promise<() => void> {
  const { db, fs } = await connect();
  return fs.onSnapshot(
    fs.doc(db, 'stations', code),
    (snap) => {
      if (!snap.exists()) return onError(new Error(`Station ${code} was not found.`));
      try {
        onState(decode(snap.data()));
      } catch (e) {
        onError(e as Error);
      }
    },
    (e) => onError(e),
  );
}

/** Applies one player action to the shared station, safely (see top of file). */
export async function commitCloudAction(code: string, action: Action): Promise<ActionResult> {
  const { db, fs, uid } = await connect();
  const ref = fs.doc(db, 'stations', code);
  return fs.runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return { ok: false, error: 'Shared station not found.' } as ActionResult;
    const s = advance(decode(snap.data()), Date.now());
    const result = applyAction(s, action);
    if (result.ok) tx.set(ref, encode(result.state, uid), { merge: true });
    return result;
  });
}
