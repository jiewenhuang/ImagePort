import { load, type Store } from '@tauri-apps/plugin-store';
import { readLocalStorageJson } from '$lib/domain/gallery-hydration';
import type { AppSettings } from '$lib/domain/settings';
import type { InputImage, MaskDraft, TaskParams } from '$lib/domain/types';
import { canUseTauriPlugins } from './runtime';

const STORE_PATH = 'imageport-settings.json';
const SETTINGS_KEY = 'gallery.settings';
const INPUT_DRAFT_KEY = 'gallery.inputDraft';

export interface InputDraftSnapshot {
	prompt: string;
	params: TaskParams;
	inputImages: InputImage[];
	mask: MaskDraft | null;
}

let storePromise: Promise<Store | null> | null = null;

const pendingWrites = new Map<string, Promise<void>>();
const RECOVERY_FORMAT = 'imageport-native-write-recovery-v1';

export async function saveWithLocalFallback<T>(key: string, value: T, saveNative: (value: T) => Promise<boolean>) {
	if (!canUseTauriPlugins()) {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(value));
		return;
	}

	// Serialize saves and draft deletion so an older native write cannot clear a newer recovery copy.
	const previous = pendingWrites.get(key);
	const write = (async () => {
		if (previous) await previous.catch(() => undefined);
		const saved = await saveNative(value).catch(() => false);
		if (saved) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify({ format: RECOVERY_FORMAT, value }));
	})();
	pendingWrites.set(key, write);
	try {
		await write;
	} finally {
		if (pendingWrites.get(key) === write) pendingWrites.delete(key);
	}
}

export async function loadWithLocalFallback(key: string, loadNative: () => Promise<unknown>) {
	let local: unknown;
	let localError: unknown;
	try {
		local = readLocalStorageJson(localStorage, key);
		if (
			local &&
			typeof local === 'object' &&
			'format' in local &&
			local.format === RECOVERY_FORMAT &&
			'value' in local
		) {
			return local.value;
		}
	} catch (error) {
		localError = error;
	}

	// Older versions kept an unmarked local copy even after a successful native save.
	const native = await loadNative().catch((error: unknown) => {
		if (local != null) return null;
		throw error;
	});
	if (native != null) return native;
	if (localError) throw localError;
	return local ?? null;
}

async function getAppStore(): Promise<Store | null> {
	if (!canUseTauriPlugins()) return null;
	storePromise ??= load(STORE_PATH, { defaults: {}, autoSave: 100 }).catch((error) => {
		storePromise = null;
		throw error;
	});
	return storePromise;
}

export async function loadStoredSettings(): Promise<unknown | null> {
	const store = await getAppStore();
	if (!store) return null;
	return (await store.get(SETTINGS_KEY)) ?? null;
}

export async function saveStoredSettings(settings: AppSettings): Promise<boolean> {
	const store = await getAppStore();
	if (!store) return false;
	await store.set(SETTINGS_KEY, settings);
	await store.save();
	return true;
}

export async function loadStoredInputDraft(): Promise<unknown | null> {
	const store = await getAppStore();
	if (!store) return null;
	return (await store.get(INPUT_DRAFT_KEY)) ?? null;
}

export async function saveStoredInputDraft(draft: InputDraftSnapshot): Promise<boolean> {
	const store = await getAppStore();
	if (!store) return false;
	await store.set(INPUT_DRAFT_KEY, draft);
	await store.save();
	return true;
}

export async function deleteStoredInputDraft(): Promise<boolean> {
	const store = await getAppStore();
	if (!store) return false;
	await store.delete(INPUT_DRAFT_KEY);
	await store.save();
	return true;
}
