<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import GalleryWorkspace from '$lib/components/gallery/GalleryWorkspace.svelte';
	import { DEFAULT_SETTINGS, normalizeSettings, type AppSettings } from '$lib/domain/settings';
	import {
		loadWithLocalFallback,
		loadStoredSettings,
		saveStoredSettings,
		saveWithLocalFallback
	} from '$lib/storage/app-store';

	const SETTINGS_STORAGE_KEY = 'imageport.gallery.settings';
	let settings = $state<AppSettings>(normalizeSettings(DEFAULT_SETTINGS));
	let hasHydratedSettings = $state(false);

	onMount(() => {
		let mounted = true;
		void hydrateSettings().then((loaded) => {
			if (mounted) hasHydratedSettings = loaded;
		});
		return () => {
			mounted = false;
		};
	});

	$effect(() => {
		if (!hasHydratedSettings) return;
		void saveWithLocalFallback(SETTINGS_STORAGE_KEY, $state.snapshot(settings), saveStoredSettings).catch((error) => {
			toast.error('设置保存失败', { description: error instanceof Error ? error.message : String(error) });
		});
	});

	async function hydrateSettings() {
		try {
			const saved = await loadWithLocalFallback(SETTINGS_STORAGE_KEY, loadStoredSettings);
			if (saved) {
				const restored = normalizeSettings(saved);
				settings = normalizeSettings({
					...restored,
					generationPresets: [...settings.generationPresets, ...restored.generationPresets],
					savedPrompts: [...settings.savedPrompts, ...restored.savedPrompts]
				});
			}
			return true;
		} catch (error) {
			toast.error('设置读取失败，已暂停自动保存', {
				description: error instanceof Error ? error.message : String(error)
			});
			return false;
		}
	}
</script>

<svelte:head>
	<title>ImagePort</title>
</svelte:head>

<GalleryWorkspace bind:settings />
