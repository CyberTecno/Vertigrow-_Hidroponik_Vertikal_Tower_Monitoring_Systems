import { auth, db, storage } from "./firebase";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  updateProfile,
} from "firebase/auth";
import {
  ref,
  get,
  set,
  push,
  update,
  remove,
  query,
  orderByChild,
  equalTo,
  limitToLast,
  onValue,
} from "firebase/database";
import {
  ref as storageRef,
  uploadBytes,
  getDownloadURL,
} from "firebase/storage";
import type {
  AuthTokens,
  LoginPayload,
  RegisterPayload,
  User,
  Box,
  BoxCreatePayload,
  BoxUpdatePayload,
  Alert,
  DeviceHistoryEntry,
} from "./types";

// ─── Token Helpers (Depreciated but kept for type compatibility) ─────────────

export function getAccessToken(): string | null {
  return auth.currentUser ? "firebase-token" : null;
}

export function clearTokens() {
  // handled by firebase
}

// ─── Auth API ────────────────────────────────────────────────────────────────

export async function apiLogin(payload: LoginPayload): Promise<AuthTokens> {
  await signInWithEmailAndPassword(auth, payload.email, payload.password);
  return { access: "token", refresh: "token" };
}

export async function apiGoogleLogin(idToken?: string): Promise<AuthTokens> {
  const provider = new GoogleAuthProvider();
  await signInWithPopup(auth, provider);
  return { access: "token", refresh: "token" };
}

export async function apiRegister(
  payload: RegisterPayload
): Promise<Record<string, unknown>> {
  const userCredential = await createUserWithEmailAndPassword(
    auth,
    payload.email,
    payload.password
  );
  await updateProfile(userCredential.user, {
    displayName: payload.full_name,
  });
  
  await set(ref(db, `users/${userCredential.user.uid}`), {
    email: payload.email,
    full_name: payload.full_name,
    created_at: new Date().toISOString(),
  });
  
  return { success: true };
}

export async function apiLogout(): Promise<void> {
  await signOut(auth);
}

export async function apiGetMe(): Promise<User> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error("Not authenticated");
  
  return {
    id: currentUser.uid,
    email: currentUser.email || "",
    full_name: currentUser.displayName || "",
    avatar_url: currentUser.photoURL,
    has_password: currentUser.providerData.some(p => p.providerId === "password"),
    is_staff: false,
  };
}

// ─── Boxes API ───────────────────────────────────────────────────────────────

export async function apiGetBoxes(): Promise<Box[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  
  const boxesRef = query(ref(db, "boxes"), orderByChild("user_id"), equalTo(uid));
  const snapshot = await get(boxesRef);
  if (!snapshot.exists()) return [];
  
  const boxes: Box[] = [];
  const promises: Promise<void>[] = [];
  
  snapshot.forEach((childSnapshot) => {
    const boxVal = childSnapshot.val();
    const boxId = childSnapshot.key as string;
    
    const promise = get(ref(db, `devices/${boxVal.device_id}/latest`)).then((deviceSnapshot) => {
      const latest = deviceSnapshot.exists() ? deviceSnapshot.val() : null;
      boxes.push({
        ...boxVal,
        id: boxId,
        devices: [
          {
            id: boxVal.device_id,
            device_id: boxVal.device_id,
            latest: latest
          }
        ]
      });
    });
    promises.push(promise);
  });
  
  await Promise.all(promises);
  return boxes;
}

export async function apiGetBox(id: string | number): Promise<Box> {
  const snapshot = await get(ref(db, `boxes/${id}`));
  if (!snapshot.exists()) throw new Error("Box not found");
  const boxVal = snapshot.val();
  
  const deviceSnapshot = await get(ref(db, `devices/${boxVal.device_id}/latest`));
  const latest = deviceSnapshot.exists() ? deviceSnapshot.val() : null;
  
  return {
    ...boxVal,
    id: snapshot.key as string,
    devices: [
      {
        id: boxVal.device_id,
        device_id: boxVal.device_id,
        latest: latest
      }
    ]
  };
}

export async function apiCreateBox(payload: BoxCreatePayload): Promise<Box> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Not authenticated");
  
  const newBoxRef = push(ref(db, "boxes"));
  const newBox = {
    ...payload,
    user_id: uid,
    image_url: null,
    created_at: new Date().toISOString(),
    devices: [],
  };
  await set(newBoxRef, newBox);
  return { ...newBox, id: newBoxRef.key as string };
}

export async function apiUpdateBox(
  id: string | number,
  payload: BoxUpdatePayload
): Promise<Box> {
  const boxRef = ref(db, `boxes/${id}`);
  await update(boxRef, payload);
  return apiGetBox(id);
}

export async function apiDeleteBox(id: string | number): Promise<void> {
  await remove(ref(db, `boxes/${id}`));
}

export async function apiUploadBoxImage(
  id: string | number,
  file: File
): Promise<{ image_url: string; image_public_id: string }> {
  const fileRef = storageRef(storage, `boxes/${id}/${file.name}`);
  await uploadBytes(fileRef, file);
  const downloadUrl = await getDownloadURL(fileRef);
  
  await update(ref(db, `boxes/${id}`), { image_url: downloadUrl });
  
  return { image_url: downloadUrl, image_public_id: file.name };
}

// ─── Device History API ──────────────────────────────────────────────────────

export async function apiGetDeviceHistory(
  deviceId: string,
  limit = 100
): Promise<DeviceHistoryEntry[]> {
  const historyQuery = query(
    ref(db, `devices/${deviceId}/history`),
    limitToLast(limit)
  );
  const snapshot = await get(historyQuery);
  if (!snapshot.exists()) return [];
  
  const history: DeviceHistoryEntry[] = [];
  snapshot.forEach((child) => {
    history.push(child.val());
  });
  
  return history.reverse();
}

// ─── Alerts API ──────────────────────────────────────────────────────────────

export async function apiGetAlerts(params?: {
  resolved?: boolean;
  device_id?: string;
}): Promise<Alert[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];

  const alertsRef = ref(db, "alerts");
  const snapshot = await get(alertsRef);
  if (!snapshot.exists()) return [];
  
  let alerts: Alert[] = [];
  snapshot.forEach((child) => {
    alerts.push({ ...child.val(), id: child.key });
  });
  
  // Basic filtering in memory since RTDB doesn't support multi-field querying easily
  if (params?.resolved !== undefined) {
    alerts = alerts.filter(a => a.is_resolved === params.resolved);
  }
  if (params?.device_id) {
    alerts = alerts.filter(a => a.device_id === params.device_id);
  }
  
  return alerts;
}

export async function apiResolveAlert(id: string | number): Promise<Alert> {
  const alertRef = ref(db, `alerts/${id}`);
  await update(alertRef, {
    is_resolved: true,
    resolved_at: new Date().toISOString()
  });
  const snapshot = await get(alertRef);
  return { ...snapshot.val(), id: snapshot.key };
}

// ─── WebSocket ───────────────────────────────────────────────────────────────

export function createDeviceWebSocket(deviceId: string): any {
  // Membungkus Firebase realtime listener agar bertingkah layaknya WebSocket asli
  const ws = {
    onmessage: null as any,
    onclose: null as any,
    onerror: null as any,
    close: () => {},
    unsubscribe: null as any,
  };

  const sensorRef = ref(db, `devices/${deviceId}/latest`);
  const unsubSensor = onValue(sensorRef, (snapshot) => {
    if (snapshot.exists()) {
      const data = snapshot.val();
      
      // ESP32 Data: TDS, pH, Water Level
      if (data.tds !== undefined && ws.onmessage) {
        ws.onmessage({ data: JSON.stringify({ type: "sensor", sensor_type: "tds", value: data.tds }) });
      }
      if (data.ph !== undefined && ws.onmessage) {
        ws.onmessage({ data: JSON.stringify({ type: "sensor", sensor_type: "ph", value: data.ph }) });
      }
      if (data.water_level !== undefined && ws.onmessage) {
        ws.onmessage({ data: JSON.stringify({ type: "sensor", sensor_type: "waterlevel", value: data.water_level }) });
      }
    }
  });

  ws.unsubscribe = unsubSensor;
  ws.close = () => { unsubSensor(); };

  return ws;
}
