import type { AppSettings, RecapProject, UsageCounters } from '../types.ts';

const DB_NAME = 'nt_recap_local_db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_BLOBS = 'mediaBlobs';

const SETTINGS_KEY = 'nt_recap_settings_v1';
const USAGE_KEY = 'nt_recap_usage_v1';
const ACTIVE_PROJECT_KEY = 'nt_recap_active_project_id';

export const DEFAULT_SETTINGS: AppSettings = {
  defaultVoice: {
    engine: 'nara-mini-v1',
    model: 'gemini-3.8-flash-tts',
    gender: 'male',
    voiceName: 'ko-banyar',
    speed: 1.0,
    volume: 100,
    style: 'natural',
  },
  defaultSubtitleStyle: {
    position: 'bottom',
    marginPx: 42,
    fontSize: 22,
    fontWeight: 'bold',
    textColor: '#FFFFFF',
    bgOpacity: 65,
    outlineWidth: 2,
  },
  defaultRenderSettings: {
    aspectRatio: '16:9',
    resolution: '720p',
    muteOriginalAudio: true,
  },
  naraEndpointUrl: '',
  uiLanguage: 'mm',
};

export const DEFAULT_USAGE: UsageCounters = {
  analysisCalls: 0,
  scriptCalls: 0,
  ttsCalls: 0,
  ttsCharacters: 0,
  rendersCompleted: 0,
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveProjectToDb(project: RecapProject): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(project);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadProjectsFromDb(): Promise<RecapProject[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).getAll();
    req.onsuccess = () => {
      const list = (req.result as RecapProject[]) || [];
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteProjectFromDb(project: RecapProject): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(project.id);
    const blobStore = tx.objectStore(STORE_BLOBS);
    blobStore.delete(`video_${project.id}`);
    for (const seg of project.segments) {
      if (seg.audioId) {
        blobStore.delete(`audio_${seg.audioId}`);
      }
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveMediaBlob(key: string, blob: Blob): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readwrite');
    tx.objectStore(STORE_BLOBS).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadMediaBlob(key: string): Promise<Blob | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readonly');
    const req = tx.objectStore(STORE_BLOBS).get(key);
    req.onsuccess = () => resolve((req.result as Blob) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function clearAllLocalMedia(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readwrite');
    tx.objectStore(STORE_BLOBS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function loadAppSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      defaultVoice: { ...DEFAULT_SETTINGS.defaultVoice, ...parsed.defaultVoice },
      defaultSubtitleStyle: { ...DEFAULT_SETTINGS.defaultSubtitleStyle, ...parsed.defaultSubtitleStyle },
      defaultRenderSettings: { ...DEFAULT_SETTINGS.defaultRenderSettings, ...parsed.defaultRenderSettings },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveAppSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function loadUsageCounters(): UsageCounters {
  try {
    const raw = localStorage.getItem(USAGE_KEY);
    if (!raw) return DEFAULT_USAGE;
    return { ...DEFAULT_USAGE, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_USAGE;
  }
}

export function saveUsageCounters(counters: UsageCounters): void {
  localStorage.setItem(USAGE_KEY, JSON.stringify(counters));
}

export function getActiveProjectId(): string | null {
  return localStorage.getItem(ACTIVE_PROJECT_KEY);
}

export function setActiveProjectId(id: string | null): void {
  if (id) {
    localStorage.setItem(ACTIVE_PROJECT_KEY, id);
  } else {
    localStorage.removeItem(ACTIVE_PROJECT_KEY);
  }
}

export async function getStorageEstimateInfo(): Promise<{ usedMB: number; quotaMB: number } | null> {
  if (!navigator.storage?.estimate) return null;
  try {
    const est = await navigator.storage.estimate();
    return {
      usedMB: Math.round(((est.usage || 0) / (1024 * 1024)) * 10) / 10,
      quotaMB: Math.round(((est.quota || 0) / (1024 * 1024)) * 10) / 10,
    };
  } catch {
    return null;
  }
}
