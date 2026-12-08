<script lang="ts">
	import { onMount } from 'svelte';
	import { createRunningTask, type RunningTaskInput } from '$lib/domain/task-factory';
	import { buildActualParamsByImage, buildRevisedPromptByImage } from '$lib/domain/task-output';
	import {
		Download,
		Heart,
		ImageIcon,
		MessagesSquare,
		Search,
		Settings,
		Square,
		CheckSquare,
		Trash2
	} from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Select } from '$lib/components/ui/select';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { toast } from 'svelte-sonner';
	import {
		createAgentAssistantFallbackText,
		getAgentRequestBlockReason,
		hasMeaningfulAgentResponse,
		type AgentImageToolStart,
		type AgentPartialImage,
		type AgentResponsesResult
	} from '$lib/api/agent-runtime';
	import { runAgentResponsesRequest } from '$lib/api/agent-runner';
	import { buildImageProviderRequestGroup } from '$lib/api/provider-adapter';
	import type { PromptVariant } from '$lib/domain/prompt-template';
	import ImageComparison, { type ComparisonPair } from './ImageComparison.svelte';
	import GenerationTools from './GenerationTools.svelte';
	import { createGalleryTaskController } from '$lib/api/gallery-task-controller';
	import { runGalleryImageRequestGroup } from '$lib/api/gallery-runner';
	import {
		attachAgentOutputTask,
		completeAgentRound,
		createAgentConversation,
		createAgentUserRound,
		markAgentRoundCanceled,
		normalizeAgentConversations,
		startAgentAssistantMessage,
		updateAgentAssistantMessage,
		type AgentConversation,
		type AgentExecutionRoute,
		type AgentRoundIntent
	} from '$lib/domain/agent';
	import { detectAgentRoundIntent, resolveAgentExecutionRoute } from '$lib/domain/agent-routing';
	import {
		DEFAULT_PARAMS,
		getConcreteOutputImageCount,
		getMissingOutputImageCount,
		type InputImage,
		type MaskDraft,
		type OutputImageCount,
		type TaskParams,
		type TaskRecord
	} from '$lib/domain/types';
	import {
		filterGalleryTasks,
		getSelectedCompletedTasks,
		getTaskViewportBottomPadding,
		getVisibleGalleryTasks,
		pruneSelectedTaskIds,
		shouldShowTaskHydrationSkeleton,
		TASK_PAGE_SIZE
	} from '$lib/domain/task-gallery';
	import {
		createDragSelectionBox,
		getDragSelectionStartIntent,
		getDragSelectedTaskIds,
		getVisibleTaskIds,
		invertVisibleTaskSelection as invertVisibleTaskIdsSelection,
		moveDragSelectionBox,
		normalizeSelectionRect,
		toggleTaskIdSelection,
		type DragSelectionBox
	} from '$lib/domain/task-selection';
	import { addTaskRequestId, takeTaskRequestIds, type ActiveTaskRequestIds } from '$lib/domain/task-lifecycle';
	import {
		applyTaskPartialImages,
		markTaskError,
		removeTasksById,
		updateTaskById,
		updateTasksWhere
	} from '$lib/domain/task-state';
	import { normalizeInputDraftSnapshot, readLocalStorageJson } from '$lib/domain/gallery-hydration';
	import {
		ALL_FAVORITES_COLLECTION_ID,
		DEFAULT_FAVORITE_COLLECTION_ID,
		createFavoriteCollection,
		deleteFavoriteCollection,
		normalizeTaskFavoriteCollections,
		renameFavoriteCollection,
		toggleTaskFavoriteCollection,
		type FavoriteCollection
	} from '$lib/domain/favorites';
	import {
		buildTaskImageDownloadEntries,
		dataUrlToDownloadBytes,
		extensionFromDataUrl,
		imageDownloadFileName
	} from '$lib/domain/download';
	import { createZipBlob } from '$lib/domain/zip';
	import { copyImageToClipboard } from '$lib/storage/image-clipboard';
	import {
		getWorkspaceProfile,
		getProfileRequestBlockReason,
		getTaskReuseProfile,
		normalizeSettings,
		type GenerationPreset,
		type AppSettings,
		type ApiProfile
	} from '$lib/domain/settings';
	import { getProviderCapabilities, getProviderInputValidationMessage } from '$lib/domain/provider-capabilities';
	import {
		createTaskImportSummary,
		estimateTasksStorageBytesAsync,
		mergeTaskSnapshots,
		resolveStoredTasks,
		type TaskImportSummary
	} from '$lib/domain/task-storage';
	import {
		cancelNativeRequest,
		downloadImageAsDataUrl,
		nativeJsonRequest,
		nativeJsonStreamRequest,
		nativeMultipartRequest,
		nativeMultipartStreamRequest
	} from '$lib/tauri/http-client';
	import {
		deleteStoredInputDraft,
		loadWithLocalFallback,
		loadStoredInputDraft,
		saveStoredInputDraft,
		saveWithLocalFallback
	} from '$lib/storage/app-store';
	import {
		cleanupUnreferencedTaskImageFiles,
		checkHistoryBackupSize,
		deleteTaskImageFiles,
		deleteStoredTasks,
		loadStoredAgentConversations,
		loadStoredTasksPage,
		loadStoredTasks,
		loadStoredTask,
		saveStoredAgentConversations,
		saveStoredTask,
		saveStoredTasks
	} from '$lib/storage/gallery-db';
	import { deleteTaskImageFilesWithReport } from '$lib/storage/task-file-cleanup';
	import { getTaskOutputCount, getTaskPartialCount } from '$lib/domain/task-media';
	import { createTaskMediaController } from '$lib/storage/task-media-controller';
	import { canUseTauriPlugins } from '$lib/storage/runtime';
	import { createTaskPersistenceController } from '$lib/storage/task-persistence';
	import { saveBlobToFile, saveDataUrlToFile } from '$lib/storage/native-download';
	import AgentWorkspace from './AgentWorkspace.svelte';
	import GalleryComposer from './GalleryComposer.svelte';
	import {
		buildFullBackupExportFile,
		buildTasksExportFile,
		createSafeExportName,
		mergeFullBackupImport,
		readFullBackupImportFile,
		readTaskImportFile
	} from './gallery-import-export';
	import GallerySettingsModal from './GallerySettingsModal.svelte';
	import GalleryLightbox from './GalleryLightbox.svelte';
	import ImagePortLogo from '$lib/components/brand/ImagePortLogo.svelte';
	import MaskEditorModal from './MaskEditorModal.svelte';
	import SizePickerModal from './SizePickerModal.svelte';
	import TaskCard from './TaskCard.svelte';
	import TaskDetailModal from './TaskDetailModal.svelte';
	import TaskSelectionBar from './TaskSelectionBar.svelte';

	const INPUT_DRAFT_STORAGE_KEY = 'imageport.gallery.inputDraft';
	const TASKS_STORAGE_KEY = 'imageport.gallery.tasks';
	const AGENT_STORAGE_KEY = 'imageport.agent.conversations';
	const TASK_GRID_SKELETON_ITEMS = Array.from({ length: 8 }, (_, index) => index);

	let { settings = $bindable() }: { settings: AppSettings } = $props();

	let appMode = $state<'gallery' | 'agent'>('gallery');
	let prompt = $state('');
	let submittingGalleryTask = $state(false);
	let agentPrompt = $state('');
	let params = $state<TaskParams>({ ...DEFAULT_PARAMS });
	let inputImages = $state<InputImage[]>([]);
	let mask = $state<MaskDraft | null>(null);
	let error = $state<string | null>(null);
	let tasks = $state<TaskRecord[]>([]);
	let agentConversations = $state<AgentConversation[]>([]);
	let activeAgentConversationId = $state<string | null>(null);
	let canceledAgentRoundIds = $state<string[]>([]);
	let activeGalleryRequestIds = $state<ActiveTaskRequestIds>({});
	let activeAgentRequestIds = $state<Record<string, string>>({});
	let presetModel = $state<string | null>(null);
	let nextGalleryProfileOverrideId = $state<string | null>(null);
	let hasHydratedAgentConversations = $state(false);
	let now = $state(Date.now());
	let batchFilter = $state('');
	let batches = $derived.by(() => {
		const groups = new Map<string, string>();
		for (const task of tasks) {
			if (!task.batchId || groups.has(task.batchId)) continue;
			const suffix = task.variantLabel ? '\n' + task.variantLabel : '';
			groups.set(
				task.batchId,
				suffix && task.prompt.endsWith(suffix) ? task.prompt.slice(0, -suffix.length) : task.prompt
			);
		}
		return groups;
	});
	$effect(() => {
		if (batchFilter && !batches.has(batchFilter)) batchFilter = '';
	});
	let searchQuery = $state('');
	let filterStatus = $state<'all' | TaskRecord['status']>('all');
	let newCollectionName = $state('');
	let renamingCollectionId = $state<string | null>(null);
	let renamingCollectionName = $state('');
	let visibleTaskLimit = $state(TASK_PAGE_SIZE);
	let loadedStoredTaskCount = $state(0);
	let totalStoredTaskCount = $state(0);
	let hasMoreStoredTasks = $state(false);
	let isLoadingStoredTasks = $state(false);
	let lastTaskFilterKey = $state('');
	let selectionMode = $state(false);
	let selectedTaskIds = $state<string[]>([]);
	let selectionBox = $state<DragSelectionBox | null>(null);
	let showBulkDeleteDialog = $state(false);
	let showSettings = $state(false);
	let showSizePicker = $state(false);
	let comparison = $state<ComparisonPair | null>(null);
	let compareLoading = $state(false);
	let showTaskDetail = $state(false);
	let showMaskEditor = $state(false);
	let showLightbox = $state(false);
	let inputBarHeight = $state(0);
	let selectedTaskId = $state<string | null>(null);
	let maskEditorImageId = $state<string | null>(null);
	let lightboxImages = $state<string[]>([]);
	let lightboxIndex = $state(0);
	let lightboxTitle = $state('图片预览');
	let lightboxTaskId = $state<string | null>(null);
	let hasHydratedInputDraft = $state(false);
	let hasHydratedTasks = $state(false);
	let unsavedTaskIds = $state<string[]>([]);
	let retryingTaskSave = $state(false);
	let isImportingData = $state(false);
	let unsavedTasks = $derived(tasks.filter((task) => unsavedTaskIds.includes(task.id)));
	let taskHydrationFailed = $state(false);
	let fileInput: HTMLInputElement | undefined;
	let agentMessagesViewport = $state<HTMLDivElement>();
	const taskPersistence = createTaskPersistenceController({
		storageKey: TASKS_STORAGE_KEY,
		saveTasks: saveStoredTasks,
		saveTask: saveStoredTask,
		deleteTasks: deleteStoredTasks,
		getTasks: () => tasks,
		onError(message) {
			toast.error('任务尚未保存', { description: message });
		},
		allowLocalStorageFallback: !canUseTauriPlugins(),
		onTaskSave(taskId, saved) {
			unsavedTaskIds = saved
				? unsavedTaskIds.filter((id) => id !== taskId)
				: unsavedTaskIds.includes(taskId)
					? unsavedTaskIds
					: [...unsavedTaskIds, taskId];
		}
	});

	const taskMedia = createTaskMediaController({
		getTasks: () => tasks,
		loadTask: loadStoredTask,
		loadAllPreviews: () => (canUseTauriPlugins() ? loadStoredTasks('preview') : Promise.resolve(tasks)),
		onError(message) {
			error = message;
			toast.error('图片读取失败', { description: message });
		}
	});

	const galleryTasks = createGalleryTaskController({
		getTask: (id) => tasks.find((task) => task.id === id),
		updateTask(id, update) {
			tasks = updateTaskById(tasks, id, update);
		},
		persistTask: (task) => taskPersistence.persistTaskSnapshotNow(task),
		persistPartial: (id) => taskPersistence.persistTaskSnapshotSoon(id),
		createRequestId: createGalleryRequestId,
		releaseRequests: releaseGalleryTaskRequests,
		cancelRequests: cancelGalleryTaskRequests,
		runRequest: (input) =>
			runGalleryImageRequestGroup({
				...input,
				nativeJsonRequest,
				nativeMultipartRequest,
				nativeJsonStreamRequest,
				nativeMultipartStreamRequest,
				downloadImageAsDataUrl
			}),
		onComplete(result, input) {
			if (result.status === 'done')
				toast.success('生成完成', { description: formatActualImageCount(result.images.length, input.params.n) });
			else
				toast.warning('部分生成完成', {
					description: `${formatActualImageCount(result.images.length, input.params.n)}，${result.failureCount} 个请求失败`
				});
			notifyTaskCompleted(input.prompt, result.images.length, input.params.n);
		},
		onError(message) {
			error = message;
			toast.error('生成失败', { description: message });
		},
		onSaveError(taskId, message) {
			if (!unsavedTaskIds.includes(taskId)) unsavedTaskIds = [...unsavedTaskIds, taskId];
			toast.error('任务尚未保存', { description: message });
		}
	});

	async function retryUnsavedTasks() {
		if (retryingTaskSave || isImportingData) return;
		retryingTaskSave = true;
		try {
			const results = await Promise.all(unsavedTasks.map((task) => taskPersistence.persistTaskSnapshotNow(task)));
			if (results.every(Boolean)) toast.success('任务已保存');
		} finally {
			retryingTaskSave = false;
		}
	}

	function blockDuringImport() {
		if (!isImportingData) return false;
		toast.warning('正在导入数据，请完成后再修改历史任务');
		return true;
	}

	let activeFavoriteCollectionId = $derived(settings.activeFavoriteCollectionId);
	let favoriteCollections = $derived(settings.favoriteCollections as FavoriteCollection[]);
	let filteredTasks = $derived(
		filterGalleryTasks(tasks, {
			status: filterStatus,
			batchId: batchFilter,
			query: searchQuery,
			favoriteCollectionId: activeFavoriteCollectionId
		})
	);
	let visibleTasks = $derived(
		getVisibleGalleryTasks(tasks, {
			status: filterStatus,
			batchId: batchFilter,
			query: searchQuery,
			favoriteCollectionId: activeFavoriteCollectionId,
			limit: visibleTaskLimit
		})
	);
	let hasMoreTasks = $derived(filteredTasks.length > visibleTasks.length || hasMoreStoredTasks);
	let taskViewportBottomPadding = $derived(getTaskViewportBottomPadding(inputBarHeight));
	let showTaskHydrationSkeleton = $derived(
		shouldShowTaskHydrationSkeleton({
			hasHydratedTasks,
			taskHydrationFailed,
			visibleTaskCount: visibleTasks.length
		})
	);
	let selectedDownloadableTasks = $derived(getSelectedCompletedTasks(tasks, selectedTaskIds));
	let activeFavoriteDownloadableTasks = $derived(
		activeFavoriteCollectionId
			? filteredTasks.filter(
					(task) => task.status !== 'running' && (getTaskOutputCount(task) > 0 || getTaskPartialCount(task) > 0)
				)
			: []
	);
	let selectedTask = $derived(tasks.find((task) => task.id === selectedTaskId) ?? null);
	let lightboxTask = $derived(tasks.find((task) => task.id === lightboxTaskId) ?? null);
	let maskEditorImage = $derived(inputImages.find((image) => image.id === maskEditorImageId) ?? null);
	let galleryProfile = $derived(getWorkspaceProfile(settings, 'gallery'));
	let agentProfile = $derived(getWorkspaceProfile(settings, 'agent'));
	let agentImageProfile = $derived(getWorkspaceProfile(settings, 'agent-image'));
	let agentDraftIntent = $derived(detectAgentRoundIntent(agentPrompt, inputImages, mask));
	let agentDraftExecutionRoute = $derived(
		resolveAgentExecutionRoute({
			intent: agentDraftIntent,
			strategy: settings.agentImageRoutingStrategy,
			agentBaseUrl: agentProfile.baseUrl
		})
	);
	let agentExecutionProfile = $derived(agentDraftExecutionRoute === 'image-profile' ? agentImageProfile : agentProfile);
	let selectedGalleryProfile = $derived(
		settings.profiles.find((profile) => profile.id === nextGalleryProfileOverrideId) ?? galleryProfile
	);
	let effectiveGalleryProfile = $derived(
		presetModel && selectedGalleryProfile.id === nextGalleryProfileOverrideId
			? { ...selectedGalleryProfile, model: presetModel }
			: selectedGalleryProfile
	);
	let composerProfile = $derived(appMode === 'agent' ? agentExecutionProfile : effectiveGalleryProfile);
	let composerCapabilities = $derived(getProviderCapabilities(composerProfile, settings));
	let profileBlockReason = $derived(
		getProfileRequestBlockReason(effectiveGalleryProfile, settings) ??
			getProviderInputValidationMessage(composerCapabilities, inputImages.length, Boolean(mask))
	);
	let agentBlockReason = $derived(
		agentDraftExecutionRoute === 'image-profile'
			? getAgentImageProfileBlockReason(agentImageProfile, inputImages, mask)
			: getAgentRequestBlockReason(agentProfile, settings)
	);
	let activeParams = $derived(
		normalizeParamsForRequest(
			params,
			appMode === 'agent' ? agentExecutionProfile : effectiveGalleryProfile,
			appMode === 'agent' && agentDraftExecutionRoute === 'image-profile' ? 'gallery' : appMode
		)
	);
	let runningGalleryCount = $derived(
		tasks.filter((task) => task.sourceMode === 'gallery' && task.status === 'running').length
	);
	let canSubmit = $derived(!submittingGalleryTask && Boolean(prompt.trim()) && !profileBlockReason);
	let canSubmitAgent = $derived(
		Boolean(agentPrompt.trim()) && (agentDraftExecutionRoute === 'image-profile' || !agentBlockReason)
	);
	let tasksStorageBytes = $state<number | null>(null);
	let storageBytesRefreshTimer: number | null = null;
	let storageBytesRefreshFrame: number | null = null;
	let storageBytesRefreshIdle: number | null = null;
	let storageBytesRefreshRunId = 0;
	let storageBytesRefreshAbort: AbortController | null = null;
	let activeAgentConversation = $derived(
		agentConversations.find((conversation) => conversation.id === activeAgentConversationId) ??
			agentConversations[0] ??
			null
	);
	let activeAgentTasks = $derived(
		activeAgentConversation ? tasks.filter((task) => task.agentConversationId === activeAgentConversation.id) : []
	);

	$effect(() => {
		if (
			nextGalleryProfileOverrideId &&
			!settings.profiles.some((profile) => profile.id === nextGalleryProfileOverrideId)
		) {
			nextGalleryProfileOverrideId = null;
			presetModel = null;
		}
	});

	$effect(() => {
		if (!showMaskEditor) maskEditorImageId = null;
	});

	$effect(() => {
		const nextParams = normalizeParamsForRequest(
			params,
			appMode === 'agent' ? agentExecutionProfile : effectiveGalleryProfile,
			appMode === 'agent' && agentDraftExecutionRoute === 'image-profile' ? 'gallery' : appMode
		);
		if (nextParams.n !== params.n) params = nextParams;
	});

	$effect(() => {
		const nextKey = `${batchFilter}\n${filterStatus}\n${searchQuery}\n${activeFavoriteCollectionId ?? ''}`;
		if (lastTaskFilterKey === nextKey) return;
		lastTaskFilterKey = nextKey;
		visibleTaskLimit = TASK_PAGE_SIZE;
	});

	$effect(() => {
		const pruned = pruneSelectedTaskIds(selectedTaskIds, visibleTasks);
		if (pruned.length !== selectedTaskIds.length) selectedTaskIds = pruned;
		if (selectionMode && selectedTaskIds.length === 0) selectionMode = false;
		if (selectedTaskIds.length === 0) showBulkDeleteDialog = false;
	});

	$effect(() => {
		if (!showSettings) cancelTasksStorageBytesRefresh();
	});

	onMount(() => {
		let mounted = true;
		const timer = window.setInterval(() => {
			now = Date.now();
		}, 1000);
		void hydrateStorage(() => mounted);

		return () => {
			mounted = false;
			window.clearInterval(timer);
			cancelTasksStorageBytesRefresh();
			galleryTasks.dispose();
			cancelGalleryTaskRequests(Object.keys(activeGalleryRequestIds));
			for (const requestId of Object.values(activeAgentRequestIds))
				void cancelNativeRequest(requestId).catch(() => undefined);
			taskPersistence.dispose();
		};
	});

	async function hydrateStorage(isMounted: () => boolean) {
		let draftHydrated = false;
		try {
			const savedDraft = await loadWithLocalFallback(INPUT_DRAFT_STORAGE_KEY, loadStoredInputDraft);
			if (savedDraft && isMounted()) {
				const parsed = normalizeInputDraftSnapshot(savedDraft);
				if (parsed) {
					if (typeof parsed.prompt === 'string') prompt = parsed.prompt;
					if (parsed.params && typeof parsed.params === 'object') params = { ...DEFAULT_PARAMS, ...parsed.params };
					if (parsed.inputImages) inputImages = parsed.inputImages;
					if (parsed.mask) mask = parsed.mask;
				}
			}
			draftHydrated = true;
		} catch (err) {
			toast.warning('草稿读取失败，已暂停自动保存', { description: err instanceof Error ? err.message : String(err) });
		} finally {
			if (isMounted()) hasHydratedInputDraft = draftHydrated;
		}
		let tasksHydrated = false;
		try {
			const storedTaskPage = await loadStoredTasksPage({ offset: 0, limit: TASK_PAGE_SIZE });
			const fallbackTasks = resolveStoredTasks(null, readLocalStorageJson(localStorage, TASKS_STORAGE_KEY));
			const savedTasks =
				storedTaskPage && (storedTaskPage.total > 0 || !fallbackTasks.length) ? storedTaskPage.tasks : fallbackTasks;
			if (isMounted()) {
				if (savedTasks.length) {
					const normalizedFavorites = normalizeTaskFavorites(
						tasks.length ? mergeTaskSnapshots(tasks, savedTasks) : savedTasks
					);
					tasks = normalizedFavorites;
				}
				loadedStoredTaskCount = storedTaskPage ? storedTaskPage.tasks.length : fallbackTasks.length;
				totalStoredTaskCount = storedTaskPage ? storedTaskPage.total : fallbackTasks.length;
				hasMoreStoredTasks = storedTaskPage?.hasMore ?? false;
			}
			if (isMounted()) {
				taskHydrationFailed = false;
				hasHydratedTasks = true;
			}
			tasksHydrated = true;
		} catch (err) {
			if (isMounted()) {
				taskHydrationFailed = true;
				error = `历史任务读取失败，已暂停自动保存以避免覆盖数据：${err instanceof Error ? err.message : String(err)}`;
			}
		} finally {
			if (isMounted() && tasksHydrated) hasHydratedTasks = true;
		}
		try {
			const storedAgentConversations = normalizeAgentConversations(
				await loadWithLocalFallback(AGENT_STORAGE_KEY, loadStoredAgentConversations)
			);
			if (isMounted()) {
				const liveIds = new Set(agentConversations.map((conversation) => conversation.id));
				agentConversations = [
					...agentConversations,
					...storedAgentConversations.filter((conversation) => !liveIds.has(conversation.id))
				];
				if (!agentConversations.length) agentConversations = [createAgentConversation()];
				activeAgentConversationId ??= agentConversations[0].id;
				hasHydratedAgentConversations = true;
			}
		} catch (err) {
			if (isMounted()) {
				if (!agentConversations.length) agentConversations = [createAgentConversation()];
				activeAgentConversationId ??= agentConversations[0].id;
				hasHydratedAgentConversations = false;
				toast.warning('Agent 会话读取失败，已暂停自动保存', {
					description: err instanceof Error ? err.message : String(err)
				});
			}
		}
	}

	$effect(() => {
		if (!hasHydratedInputDraft) return;
		if (!settings.persistInputOnRestart) {
			void saveWithLocalFallback(INPUT_DRAFT_STORAGE_KEY, null, deleteStoredInputDraft).catch((error) => {
				toast.error('草稿清除失败', { description: error instanceof Error ? error.message : String(error) });
			});
			return;
		}
		const draft = $state.snapshot({ prompt, params, inputImages, mask });
		void saveWithLocalFallback(INPUT_DRAFT_STORAGE_KEY, draft, saveStoredInputDraft).catch((error) => {
			toast.error('草稿保存失败', { description: error instanceof Error ? error.message : String(error) });
		});
	});

	$effect(() => {
		if (!hasHydratedAgentConversations) return;
		void saveWithLocalFallback(
			AGENT_STORAGE_KEY,
			$state.snapshot(agentConversations),
			saveStoredAgentConversations
		).catch((error) => {
			toast.error('Agent 会话保存失败', { description: error instanceof Error ? error.message : String(error) });
		});
	});

	$effect(() => {
		if (!settings.agentAutoScroll || appMode !== 'agent' || !agentMessagesViewport) return;
		const autoScrollKey = `${agentConversations.length}:${tasks.length}`;
		const viewport = agentMessagesViewport;
		requestAnimationFrame(() => {
			if (!autoScrollKey) return;
			viewport.scrollTop = viewport.scrollHeight;
		});
	});

	function applyGenerationPreset(preset: GenerationPreset) {
		const profile = settings.profiles.find((item) => item.id === preset.profileId);
		if (!profile) return;
		nextGalleryProfileOverrideId = profile.id;
		presetModel = preset.model;
		params = normalizeParamsForRequest(preset.params, { ...profile, model: preset.model }, 'gallery');
	}

	function estimateVariantRequests(firstPrompt: string) {
		const group = buildImageProviderRequestGroup({
			settings,
			profile: effectiveGalleryProfile,
			params: activeParams,
			prompt: firstPrompt,
			inputImages,
			mask
		});
		return group.requests.length;
	}

	async function submitGeneration(variants?: PromptVariant[]) {
		if (submittingGalleryTask) return;
		error = null;
		const trimmedPrompt = prompt.trim();
		if (!trimmedPrompt) {
			error = '请输入提示词';
			toast.warning('请输入提示词');
			return;
		}
		const submitProfile = effectiveGalleryProfile;
		if (!submitProfile.apiKey.trim()) {
			toast.warning('需要先配置 API Key');
			openSettings();
			return;
		}
		const blockReason = getProfileRequestBlockReason(submitProfile, settings);
		const inputBlockReason = getProviderInputValidationMessage(
			getProviderCapabilities(submitProfile, settings),
			inputImages.length,
			Boolean(mask)
		);
		if (blockReason) {
			error = blockReason;
			toast.warning('当前配置不可用', { description: blockReason });
			openSettings();
			return;
		}
		if (inputBlockReason) {
			error = inputBlockReason;
			toast.warning('当前输入不兼容', { description: inputBlockReason });
			return;
		}

		const taskInputImages = inputImages.map((image) => ({ ...image }));
		const taskMask = mask ? { ...mask } : null;
		const taskParams = normalizeParamsForRequest(params, submitProfile, 'gallery');
		const batchId = variants ? crypto.randomUUID() : null;
		const entries = variants ?? [{ label: '', prompt: trimmedPrompt }];
		if (!entries.length) return;
		const requestSettings = $state.snapshot(settings);
		const profile = { ...submitProfile };
		const submitted = entries.map(
			(entry): TaskRecord => ({
				...createRunningTask({
					taskId: crypto.randomUUID(),
					taskPrompt: entry.prompt,
					taskParams,
					taskInputImages,
					taskMask,
					sourceMode: 'gallery',
					profile
				}),
				status: 'queued',
				batchId,
				variantLabel: entry.label || null
			})
		);
		submittingGalleryTask = true;
		tasks = [...submitted, ...tasks];
		noteStoredTasksAdded(submitted.length);
		toast.info(batchId ? `已提交 ${submitted.length} 个变体` : '任务已提交');
		nextGalleryProfileOverrideId = null;
		presetModel = null;
		if (settings.clearInputAfterSubmit) {
			prompt = '';
			inputImages = [];
			mask = null;
		}
		try {
			await Promise.all(
				submitted.map((task) =>
					galleryTasks.enqueue({
						taskId: task.id,
						settings: requestSettings,
						profile,
						prompt: task.prompt,
						params: taskParams,
						inputImages: taskInputImages,
						mask: taskMask
					})
				)
			);
		} finally {
			submittingGalleryTask = false;
		}
	}

	function submitAgentMessage() {
		error = null;
		const trimmedPrompt = agentPrompt.trim();
		if (!trimmedPrompt) {
			toast.warning('请输入 Agent 消息');
			return;
		}
		if (agentBlockReason && agentDraftExecutionRoute !== 'image-profile') {
			toast.warning('当前 Agent 配置不可用', { description: agentBlockReason });
			openSettings();
			return;
		}
		startAgentRound({
			prompt: trimmedPrompt,
			inputImages: inputImages.map((image) => ({ ...image })),
			mask: mask ? { ...mask } : null,
			params: activeParams
		});
		agentPrompt = '';
	}

	function startAgentRound(input: {
		prompt: string;
		inputImages: InputImage[];
		mask: MaskDraft | null;
		params: TaskParams;
		retryOfRoundId?: string | null;
		continuedFromRoundId?: string | null;
	}) {
		const intent = detectAgentRoundIntent(input.prompt, input.inputImages, input.mask);
		const executionRoute = resolveAgentExecutionRoute({
			intent,
			strategy: settings.agentImageRoutingStrategy,
			agentBaseUrl: agentProfile.baseUrl
		});
		const executionProfile = executionRoute === 'image-profile' ? agentImageProfile : agentProfile;
		const executionParams = normalizeParamsForRequest(
			input.params,
			executionProfile,
			executionRoute === 'image-profile' ? 'gallery' : 'agent'
		);
		const conversation = activeAgentConversation ?? createAgentConversation();
		const startedConversation = createAgentUserRound(conversation, {
			prompt: input.prompt,
			inputImages: input.inputImages,
			mask: input.mask,
			maxToolRounds: settings.agentMaxToolRounds,
			webSearchEnabled: settings.agentWebSearch,
			retryOfRoundId: input.retryOfRoundId ?? null,
			continuedFromRoundId: input.continuedFromRoundId ?? null,
			intent,
			executionRoute,
			imageProfileId: executionRoute === 'image-profile' ? executionProfile.id : null
		});
		const round = startedConversation.rounds.at(-1);
		if (!round) return;
		const withAssistant = startAgentAssistantMessage(startedConversation, round.id, {
			content: executionRoute === 'image-profile' ? '正在生成图片...' : '正在思考...'
		});
		agentConversations = upsertAgentConversation(agentConversations, withAssistant);
		activeAgentConversationId = withAssistant.id;
		const executionInput: AgentRoundExecutionInput = {
			conversationId: withAssistant.id,
			roundId: round.id,
			profile: executionProfile,
			settings,
			prompt: input.prompt,
			params: executionParams,
			inputImages: input.inputImages,
			mask: input.mask,
			intent,
			executionRoute
		};
		if (executionRoute === 'image-profile') {
			const imageProfileBlockReason = getAgentImageProfileBlockReason(executionProfile, input.inputImages, input.mask);
			if (imageProfileBlockReason) {
				completeAgentImageProfileActionRequired(executionInput, imageProfileBlockReason);
				return;
			}
			toast.info('Agent 正在生成图片', { description: executionProfile.model });
			void runAgentImageProfileRound(executionInput);
			return;
		}
		toast.info('Agent 正在处理');
		void runAgentResponsesRound(executionInput);
	}

	function createRunningTaskSnapshot(input: RunningTaskInput) {
		return [createRunningTask(input), ...tasks];
	}

	type AgentRoundExecutionInput = {
		conversationId: string;
		roundId: string;
		profile: ApiProfile;
		settings: AppSettings;
		prompt: string;
		params: TaskParams;
		inputImages: InputImage[];
		mask: MaskDraft | null;
		intent: AgentRoundIntent;
		executionRoute: AgentExecutionRoute;
	};

	function ensureAgentImageTask(
		input: AgentRoundExecutionInput,
		imageTool: AgentImageToolStart,
		taskParams: TaskParams = { ...input.params, n: 1 }
	) {
		const existingTask = tasks.find(
			(task) => task.agentRoundId === input.roundId && task.agentToolCallId === imageTool.toolCallId
		);
		if (existingTask) return existingTask.id;
		const conversation = getAgentConversation(input.conversationId);
		const round = conversation?.rounds.find((item) => item.id === input.roundId);
		if (!conversation || !round) return null;

		const taskId = crypto.randomUUID();
		const nextTasks = createRunningTaskSnapshot({
			taskId,
			taskPrompt: imageTool.prompt?.trim() || input.prompt,
			taskParams,
			taskInputImages: input.inputImages,
			taskMask: input.mask,
			sourceMode: 'agent',
			profile: input.profile,
			agentConversationId: input.conversationId,
			agentRoundId: input.roundId,
			agentMessageId: round.assistantMessageId ?? round.userMessageId,
			agentToolCallId: imageTool.toolCallId,
			agentToolAction: imageTool.action ?? (input.inputImages.length ? 'edit' : 'auto')
		});
		tasks = nextTasks;
		noteStoredTasksAdded(1);
		taskPersistence.persistTaskSnapshotSoon(taskId);
		agentConversations = upsertAgentConversation(
			agentConversations,
			attachAgentOutputTask(conversation, input.roundId, taskId)
		);
		return taskId;
	}

	function updateAgentTaskPartialImage(input: AgentRoundExecutionInput, partialImage: AgentPartialImage) {
		const taskId = ensureAgentImageTask(input, { toolCallId: partialImage.toolCallId });
		if (!taskId) return;
		const task = tasks.find((item) => item.id === taskId);
		if (!task) return;
		const nextTasks = applyTaskPartialImages(tasks, taskId, [...task.streamPartialImageIds, partialImage.dataUrl]);
		tasks = nextTasks;
		taskPersistence.persistTaskSnapshotSoon(taskId);
	}

	async function commitAgentImageTasks(input: AgentRoundExecutionInput, result: AgentResponsesResult) {
		const imageCalls = result.toolCalls.filter(
			(toolCall): toolCall is typeof toolCall & { id: string } =>
				toolCall.type === 'image_generation_call' && Boolean(toolCall.id)
		);
		for (const toolCall of imageCalls) {
			ensureAgentImageTask(input, { toolCallId: toolCall.id });
		}
		for (const partialImage of result.partialImages) {
			ensureAgentImageTask(input, { toolCallId: partialImage.toolCallId });
		}
		for (const image of result.images) {
			ensureAgentImageTask(input, {
				toolCallId: image.toolCallId,
				action: image.action,
				prompt: image.revisedPrompt
			});
		}

		const imageByToolCallId = new Map(result.images.map((image) => [image.toolCallId, image]));
		const partialImagesByToolCallId = new Map<string, string[]>();
		for (const partialImage of result.partialImages) {
			const existing = partialImagesByToolCallId.get(partialImage.toolCallId) ?? [];
			existing.push(partialImage.dataUrl);
			partialImagesByToolCallId.set(partialImage.toolCallId, existing);
		}
		const toolCallById = new Map(imageCalls.map((toolCall) => [toolCall.id, toolCall]));
		const finishedAt = Date.now();
		const taskIds = tasks
			.filter((task) => task.agentConversationId === input.conversationId && task.agentRoundId === input.roundId)
			.map((task) => task.id);

		for (const taskId of taskIds) {
			const task = tasks.find((item) => item.id === taskId);
			if (!task?.agentToolCallId) continue;
			const image = imageByToolCallId.get(task.agentToolCallId);
			const partialImages = partialImagesByToolCallId.get(task.agentToolCallId) ?? task.streamPartialImageIds;
			const toolCall = toolCallById.get(task.agentToolCallId);
			const actualParamsByImage: Record<string, Partial<TaskParams>> = image?.actualParams
				? { '0': image.actualParams }
				: {};
			const revisedPromptByImage: Record<string, string> = image?.revisedPrompt ? { '0': image.revisedPrompt } : {};
			const nextTasks = updateTaskById(tasks, taskId, (current) => ({
				...current,
				prompt: image?.revisedPrompt?.trim() || current.prompt,
				images: image ? [image.dataUrl] : [],
				status: image ? 'done' : partialImages.length ? 'partial' : 'error',
				error: image
					? null
					: partialImages.length
						? null
						: toolCall?.status === 'failed'
							? '图片工具调用失败'
							: '图片工具没有返回最终图片',
				failureCount: image ? 0 : 1,
				finishedAt,
				actualParams: image?.actualParams ?? null,
				actualParamsByImage,
				revisedPromptByImage,
				streamPartialImageIds: partialImages,
				agentToolAction: image?.action ?? current.agentToolAction
			}));
			tasks = nextTasks;
		}

		const completedTasks = tasks.filter((task) => taskIds.includes(task.id));
		const saved = await Promise.all(completedTasks.map((task) => taskPersistence.persistTaskSnapshotNow(task)));
		return {
			saved: saved.every(Boolean),
			taskIds,
			imageCount: completedTasks.reduce((count, task) => count + task.images.length, 0),
			partialTaskCount: completedTasks.filter((task) => task.status === 'partial').length,
			failedTaskCount: completedTasks.filter((task) => task.status === 'error').length
		};
	}

	function completeAgentImageProfileActionRequired(input: AgentRoundExecutionInput, reason: string) {
		const conversation = getAgentConversation(input.conversationId);
		if (!conversation) return;
		agentConversations = upsertAgentConversation(
			agentConversations,
			completeAgentRound(conversation, input.roundId, {
				content: `当前 Agent 模型无法直接生成图片，请配置图片执行 Profile 后重试。\n\n${reason}`,
				status: 'needs-action',
				error: null,
				maxToolRounds: input.settings.agentMaxToolRounds,
				webSearchEnabled: input.settings.agentWebSearch,
				intent: input.intent,
				executionRoute: input.executionRoute,
				imageProfileId: input.profile.id
			})
		);
		toast.warning('需要配置图片执行 Profile', { description: reason });
	}

	async function runAgentImageProfileRound(input: AgentRoundExecutionInput, priorResult?: AgentResponsesResult) {
		const toolCallId = `image-profile-${input.roundId}`;
		const taskParams = normalizeParamsForRequest(input.params, input.profile, 'gallery');
		const toolCall = {
			id: toolCallId,
			type: 'image_profile_call',
			status: 'in_progress',
			title: `${input.profile.name} · ${input.profile.model}`
		};
		const taskId = ensureAgentImageTask(
			{ ...input, params: taskParams },
			{
				toolCallId,
				action: input.intent === 'image-edit' ? 'edit' : 'generate',
				prompt: input.prompt
			},
			taskParams
		);
		if (!taskId) return;

		try {
			const result = await runGalleryImageRequestGroup({
				taskId,
				settings: input.settings,
				profile: input.profile,
				prompt: input.prompt,
				params: taskParams,
				inputImages: input.inputImages,
				mask: input.mask,
				nativeJsonRequest,
				nativeMultipartRequest,
				nativeJsonStreamRequest,
				nativeMultipartStreamRequest,
				downloadImageAsDataUrl,
				createRequestId: () => createGalleryRequestId(taskId),
				onPartialImages: updateTaskPartialImages,
				isCanceled: () => isAgentRoundCanceled(input.roundId) || !hasTask(taskId)
			});
			if (isAgentRoundCanceled(input.roundId) || !hasTask(taskId)) return;

			const nextTasks = updateTaskById(tasks, taskId, (task) => ({
				...task,
				images: result.images,
				status: result.status,
				error: result.errorMessage,
				failureCount: result.failureCount,
				finishedAt: Date.now(),
				actualParams: result.actualParams,
				actualParamsByImage: buildActualParamsByImage(result.images, result.actualParamsList),
				revisedPromptByImage: buildRevisedPromptByImage(result.images, result.revisedPrompts),
				rawImageUrls: result.rawImageUrls,
				rawResponsePayload: result.rawResponsePayload,
				streamPartialImageIds: result.streamPartialImages
			}));
			tasks = nextTasks;
			const updatedTask = nextTasks.find((task) => task.id === taskId);
			const saved = updatedTask ? await taskPersistence.persistTaskSnapshotNow(updatedTask) : false;

			const conversation = getAgentConversation(input.conversationId);
			if (conversation) {
				const roundTaskIds = tasks.filter((task) => task.agentRoundId === input.roundId).map((task) => task.id);
				const content =
					result.status === 'partial'
						? `${formatActualImageCount(result.images.length, taskParams.n)}，部分请求未完成。`
						: `${formatActualImageCount(result.images.length, taskParams.n)}。`;
				agentConversations = upsertAgentConversation(
					agentConversations,
					completeAgentRound(conversation, input.roundId, {
						content,
						outputTaskIds: roundTaskIds,
						status: 'done',
						error: null,
						responseId: priorResult?.responseId ?? null,
						rawResponsePayload: mergeAgentRawResponsePayload(
							priorResult?.rawResponsePayload ?? null,
							result.rawResponsePayload
						),
						toolCalls: [
							...(priorResult?.toolCalls ?? []),
							{ ...toolCall, status: result.status === 'done' ? 'completed' : 'partial' }
						],
						toolCallCount: (priorResult?.toolCallCount ?? 0) + 1,
						maxToolRounds: input.settings.agentMaxToolRounds,
						webSearchEnabled: input.settings.agentWebSearch,
						intent: input.intent,
						executionRoute: input.executionRoute,
						imageProfileId: input.profile.id,
						protocolWarning: getAgentProtocolWarning(priorResult)
					})
				);
			}
			if (saved && result.status === 'partial') {
				toast.warning('Agent 图片部分生成完成', {
					description: formatActualImageCount(result.images.length, taskParams.n)
				});
			} else if (saved) {
				toast.success('Agent 生成完成', {
					description: formatActualImageCount(result.images.length, taskParams.n)
				});
			}
			if (saved) notifyAgentImagesCompleted(input.prompt, result.images.length);
		} catch (err) {
			if (isAgentRoundCanceled(input.roundId)) return;
			const message = err instanceof Error ? err.message : String(err);
			error = message;
			const nextTasks = updateTasksWhere(
				tasks,
				(task) => task.id === taskId && task.status === 'running',
				(task) => ({
					...task,
					status: task.streamPartialImageIds.length ? 'partial' : 'error',
					error: task.streamPartialImageIds.length ? null : message,
					finishedAt: Date.now(),
					failureCount: getFailureCountForParams(task.params.n, task.images.length)
				})
			);
			tasks = nextTasks;
			const roundTasks = nextTasks.filter((task) => task.agentRoundId === input.roundId);
			await Promise.all(roundTasks.map((task) => taskPersistence.persistTaskSnapshotNow(task)));
			const hasPartialImages = roundTasks.some((task) => task.streamPartialImageIds.length > 0);
			const conversation = getAgentConversation(input.conversationId);
			if (conversation) {
				agentConversations = upsertAgentConversation(
					agentConversations,
					completeAgentRound(conversation, input.roundId, {
						content: hasPartialImages ? '图片生成只返回了预览图，没有返回最终图片。' : `图片生成失败：${message}`,
						outputTaskIds: roundTasks.map((task) => task.id),
						status: hasPartialImages ? 'partial' : 'error',
						error: hasPartialImages ? null : message,
						responseId: priorResult?.responseId ?? null,
						rawResponsePayload: priorResult?.rawResponsePayload ?? null,
						toolCalls: [...(priorResult?.toolCalls ?? []), { ...toolCall, status: 'failed' }],
						toolCallCount: (priorResult?.toolCallCount ?? 0) + 1,
						maxToolRounds: input.settings.agentMaxToolRounds,
						webSearchEnabled: input.settings.agentWebSearch,
						intent: input.intent,
						executionRoute: input.executionRoute,
						imageProfileId: input.profile.id,
						protocolWarning: getAgentProtocolWarning(priorResult)
					})
				);
			}
			toast.error('Agent 图片生成失败', { description: message });
		} finally {
			releaseGalleryTaskRequests(taskId);
		}
	}

	async function runAgentResponsesRound(input: AgentRoundExecutionInput) {
		try {
			const runningConversation = getAgentConversation(input.conversationId);
			if (!runningConversation) throw new Error('Agent 会话不存在');
			const result = await runAgentResponsesRequest({
				conversation: runningConversation,
				roundId: input.roundId,
				intent: input.intent,
				profile: input.profile,
				settings: input.settings,
				prompt: input.prompt,
				params: input.params,
				inputImages: input.inputImages,
				mask: input.mask,
				nativeJsonRequest,
				nativeJsonStreamRequest,
				createRequestId: () => `agent-${input.roundId}-${crypto.randomUUID()}`,
				onActiveRequestId: (requestId) => setActiveAgentRequestId(input.roundId, requestId),
				onText: updateAgentRoundText,
				onImageToolStarted: (imageTool) => {
					ensureAgentImageTask(input, imageTool);
				},
				onPartialImage: (partialImage) => updateAgentTaskPartialImage(input, partialImage),
				isCanceled: () => isAgentRoundCanceled(input.roundId)
			});
			if (isAgentRoundCanceled(input.roundId)) return;
			const imageOutcome = await commitAgentImageTasks(input, result);
			const protocolWarning = getAgentProtocolWarning(result);

			if (input.intent === 'conversation') {
				if (!hasMeaningfulAgentResponse(result)) {
					const message = result.unsupportedToolOutput
						? '上游返回了不受支持的文本工具调用，已安全忽略。'
						: 'Agent 返回了空响应';
					const conversation = getAgentConversation(input.conversationId);
					if (conversation) {
						agentConversations = upsertAgentConversation(
							agentConversations,
							completeAgentRound(conversation, input.roundId, {
								content: message,
								outputTaskIds: imageOutcome.taskIds,
								status: 'error',
								error: message,
								responseId: result.responseId,
								rawResponsePayload: result.rawResponsePayload,
								toolCalls: result.toolCalls,
								toolCallCount: result.toolCallCount,
								maxToolRounds: input.settings.agentMaxToolRounds,
								webSearchEnabled: input.settings.agentWebSearch,
								intent: input.intent,
								executionRoute: input.executionRoute,
								protocolWarning
							})
						);
					}
					toast.error('Agent 响应无效', { description: message });
					return;
				}

				const content = createAgentAssistantFallbackText(result, input.params.n);
				const completedConversation = getAgentConversation(input.conversationId);
				if (completedConversation) {
					agentConversations = upsertAgentConversation(
						agentConversations,
						completeAgentRound(completedConversation, input.roundId, {
							content,
							outputTaskIds: imageOutcome.taskIds,
							status: 'done',
							error: null,
							responseId: result.responseId,
							rawResponsePayload: result.rawResponsePayload,
							toolCalls: result.toolCalls,
							toolCallCount: result.toolCallCount,
							maxToolRounds: input.settings.agentMaxToolRounds,
							webSearchEnabled: input.settings.agentWebSearch,
							intent: input.intent,
							executionRoute: input.executionRoute,
							protocolWarning
						})
					);
				}
				if (imageOutcome.imageCount && imageOutcome.saved) {
					toast.success('Agent 生成完成', { description: `已生成 ${imageOutcome.imageCount} 张图片` });
					notifyAgentImagesCompleted(input.prompt, imageOutcome.imageCount);
				} else if (!imageOutcome.imageCount) {
					toast.success('Agent 已回复');
				}
				return;
			}

			if (imageOutcome.imageCount > 0) {
				const content = createAgentAssistantFallbackText(result, input.params.n);
				const completedConversation = getAgentConversation(input.conversationId);
				if (completedConversation) {
					agentConversations = upsertAgentConversation(
						agentConversations,
						completeAgentRound(completedConversation, input.roundId, {
							content,
							outputTaskIds: imageOutcome.taskIds,
							status: 'done',
							error: null,
							responseId: result.responseId,
							rawResponsePayload: result.rawResponsePayload,
							toolCalls: result.toolCalls,
							toolCallCount: result.toolCallCount,
							maxToolRounds: input.settings.agentMaxToolRounds,
							webSearchEnabled: input.settings.agentWebSearch,
							intent: input.intent,
							executionRoute: input.executionRoute,
							protocolWarning
						})
					);
				}
				if (imageOutcome.saved) {
					toast.success('Agent 生成完成', { description: `已生成 ${imageOutcome.imageCount} 张图片` });
					notifyAgentImagesCompleted(input.prompt, imageOutcome.imageCount);
				}
				return;
			}

			if (input.executionRoute === 'native-image-tool' && input.settings.agentImageRoutingStrategy === 'auto') {
				const fallbackProfile = getWorkspaceProfile(input.settings, 'agent-image');
				const fallbackBlockReason = getAgentImageProfileBlockReason(
					fallbackProfile,
					input.inputImages,
					input.mask,
					input.settings
				);
				if (!fallbackBlockReason) {
					toast.info('原生图片工具未返回最终图，正在切换图片 Profile', {
						description: fallbackProfile.model
					});
					await runAgentImageProfileRound(
						{
							...input,
							profile: fallbackProfile,
							params: normalizeParamsForRequest(input.params, fallbackProfile, 'gallery')
						},
						result
					);
					return;
				}

				if (imageOutcome.partialTaskCount === 0) {
					const conversation = getAgentConversation(input.conversationId);
					if (conversation) {
						agentConversations = upsertAgentConversation(
							agentConversations,
							completeAgentRound(conversation, input.roundId, {
								content: `当前 Agent 模型无法直接生成图片，请配置图片执行 Profile 后重试。\n\n${fallbackBlockReason}`,
								outputTaskIds: imageOutcome.taskIds,
								status: 'needs-action',
								error: null,
								responseId: result.responseId,
								rawResponsePayload: result.rawResponsePayload,
								toolCalls: result.toolCalls,
								toolCallCount: result.toolCallCount,
								maxToolRounds: input.settings.agentMaxToolRounds,
								webSearchEnabled: input.settings.agentWebSearch,
								intent: input.intent,
								executionRoute: input.executionRoute,
								protocolWarning
							})
						);
					}
					toast.warning('Agent 没有返回最终图片', { description: fallbackBlockReason });
					return;
				}
			}

			const isPartial = imageOutcome.partialTaskCount > 0;
			const noFinalImageMessage = isPartial
				? '图片工具只返回了预览图，没有返回最终图片。'
				: '图片请求没有返回最终图片，本轮未完成。';
			const providerText = result.text.trim();
			const content = providerText ? `${providerText}\n\n${noFinalImageMessage}` : noFinalImageMessage;
			const completedConversation = getAgentConversation(input.conversationId);
			if (completedConversation) {
				agentConversations = upsertAgentConversation(
					agentConversations,
					completeAgentRound(completedConversation, input.roundId, {
						content,
						outputTaskIds: imageOutcome.taskIds,
						status: isPartial ? 'partial' : 'error',
						error: isPartial ? null : '图片请求没有返回最终图片',
						responseId: result.responseId,
						rawResponsePayload: result.rawResponsePayload,
						toolCalls: result.toolCalls,
						toolCallCount: result.toolCallCount,
						maxToolRounds: input.settings.agentMaxToolRounds,
						webSearchEnabled: input.settings.agentWebSearch,
						intent: input.intent,
						executionRoute: input.executionRoute,
						protocolWarning
					})
				);
			}
			toast.warning('Agent 没有返回最终图片', {
				description: `${imageOutcome.partialTaskCount} 个预览结果，${imageOutcome.failedTaskCount} 个失败`
			});
		} catch (err) {
			if (isAgentRoundCanceled(input.roundId)) return;
			const message = err instanceof Error ? err.message : String(err);
			const nextTasks = updateTasksWhere(
				tasks,
				(task) => task.agentRoundId === input.roundId && task.status === 'running',
				(task) => ({
					...task,
					status: task.streamPartialImageIds.length ? 'partial' : 'error',
					error: task.streamPartialImageIds.length ? null : message,
					finishedAt: Date.now(),
					failureCount: 1
				})
			);
			tasks = nextTasks;
			const roundTasks = nextTasks.filter((task) => task.agentRoundId === input.roundId);
			await Promise.all(roundTasks.map((task) => taskPersistence.persistTaskSnapshotNow(task)));
			const hasPartialImages =
				input.intent !== 'conversation' && roundTasks.some((task) => task.streamPartialImageIds.length > 0);
			const failedResponsesResult: AgentResponsesResult = {
				responseId: null,
				text: '',
				unsupportedToolOutput: false,
				images: [],
				partialImages: [],
				rawResponsePayload: null,
				toolCalls: [{ id: null, type: 'responses_call', status: 'failed', title: message }],
				toolCallCount: 1
			};

			if (
				input.intent !== 'conversation' &&
				input.executionRoute === 'native-image-tool' &&
				input.settings.agentImageRoutingStrategy === 'auto'
			) {
				const fallbackProfile = getWorkspaceProfile(input.settings, 'agent-image');
				const fallbackBlockReason = getAgentImageProfileBlockReason(
					fallbackProfile,
					input.inputImages,
					input.mask,
					input.settings
				);
				if (!fallbackBlockReason) {
					toast.info('原生图片工具失败，正在切换图片 Profile', {
						description: fallbackProfile.model
					});
					await runAgentImageProfileRound(
						{
							...input,
							profile: fallbackProfile,
							params: normalizeParamsForRequest(input.params, fallbackProfile, 'gallery')
						},
						failedResponsesResult
					);
					return;
				}
				if (!hasPartialImages) {
					const conversation = getAgentConversation(input.conversationId);
					if (conversation) {
						agentConversations = upsertAgentConversation(
							agentConversations,
							completeAgentRound(conversation, input.roundId, {
								content: `当前 Agent 模型无法直接生成图片，请配置图片执行 Profile 后重试。\n\n${fallbackBlockReason}`,
								outputTaskIds: roundTasks.map((task) => task.id),
								status: 'needs-action',
								error: null,
								toolCalls: failedResponsesResult.toolCalls,
								toolCallCount: failedResponsesResult.toolCallCount,
								maxToolRounds: input.settings.agentMaxToolRounds,
								webSearchEnabled: input.settings.agentWebSearch,
								intent: input.intent,
								executionRoute: input.executionRoute,
								imageProfileId: fallbackProfile.id
							})
						);
					}
					toast.warning('原生图片工具失败，需要配置图片 Profile', {
						description: fallbackBlockReason
					});
					return;
				}
			}

			error = message;
			const conversation = getAgentConversation(input.conversationId);
			if (conversation) {
				agentConversations = upsertAgentConversation(
					agentConversations,
					completeAgentRound(conversation, input.roundId, {
						content: hasPartialImages ? 'Agent 请求中断，但已保留收到的预览图。' : `Agent 失败：${message}`,
						outputTaskIds: roundTasks.map((task) => task.id),
						status: hasPartialImages ? 'partial' : 'error',
						error: hasPartialImages ? null : message,
						toolCalls: failedResponsesResult.toolCalls,
						toolCallCount: failedResponsesResult.toolCallCount,
						maxToolRounds: input.settings.agentMaxToolRounds,
						webSearchEnabled: input.settings.agentWebSearch,
						intent: input.intent,
						executionRoute: input.executionRoute,
						imageProfileId: input.executionRoute === 'image-profile' ? input.profile.id : null
					})
				);
			}
			if (hasPartialImages) toast.warning('Agent 仅返回预览图', { description: message });
			else toast.error('Agent 失败', { description: message });
		}
	}

	function updateTaskPartialImages(taskId: string, partialImages: string[]) {
		if (!hasTask(taskId)) return;
		const nextTasks = applyTaskPartialImages(tasks, taskId, partialImages);
		tasks = nextTasks;
		taskPersistence.persistTaskSnapshotSoon(taskId);
	}

	function hasTask(taskId: string) {
		return tasks.some((task) => task.id === taskId);
	}

	function createGalleryRequestId(taskId: string) {
		const requestId = `${taskId}-${crypto.randomUUID()}`;
		activeGalleryRequestIds = addTaskRequestId(activeGalleryRequestIds, taskId, requestId);
		return requestId;
	}

	function releaseGalleryTaskRequests(taskId: string) {
		activeGalleryRequestIds = takeTaskRequestIds(activeGalleryRequestIds, [taskId]).activeRequestIds;
	}

	function cancelGalleryTaskRequests(taskIds: string[]) {
		galleryTasks.discardPending(taskIds);
		const result = takeTaskRequestIds(activeGalleryRequestIds, taskIds);
		activeGalleryRequestIds = result.activeRequestIds;
		for (const requestId of result.requestIds) void cancelNativeRequest(requestId).catch(() => undefined);
	}

	function retryTask(task: TaskRecord) {
		if (task.storedMedia) {
			void taskMedia.withMedia(task, retryTask);
			return;
		}
		prompt = task.prompt;
		params = { ...task.params };
		inputImages = task.inputImages.map((image) => ({ ...image }));
		mask = task.mask ? { ...task.mask } : null;
		const reuseProfile = getTaskReuseProfile(settings, task);
		nextGalleryProfileOverrideId = reuseProfile?.id ?? null;
		presetModel = reuseProfile?.model ?? null;
		if (reuseProfile) {
			toast.info('已恢复任务参数', { description: `下次生成将临时使用 ${reuseProfile.name}` });
		}
	}

	function toggleTaskFavorite(taskId: string) {
		const nextTasks = updateTaskById(tasks, taskId, (task) =>
			toggleTaskFavoriteCollection(task, settings.defaultFavoriteCollectionId || DEFAULT_FAVORITE_COLLECTION_ID)
		);
		tasks = nextTasks;
		const updatedTask = nextTasks.find((task) => task.id === taskId);
		if (updatedTask) void taskPersistence.persistTaskSnapshotNow(updatedTask);
	}

	function normalizeTaskFavorites(nextTasks: TaskRecord[]) {
		return nextTasks.map((task) => normalizeTaskFavoriteCollections(task, favoriteCollections));
	}

	function upsertAgentConversation(conversations: AgentConversation[], conversation: AgentConversation) {
		const exists = conversations.some((item) => item.id === conversation.id);
		return exists
			? conversations.map((item) => (item.id === conversation.id ? conversation : item))
			: [conversation, ...conversations];
	}

	function getAgentConversation(conversationId: string) {
		return agentConversations.find((conversation) => conversation.id === conversationId) ?? null;
	}

	function isAgentRoundCanceled(roundId: string) {
		return canceledAgentRoundIds.includes(roundId);
	}

	function updateAgentRoundText(conversationId: string, roundId: string, content: string) {
		const conversation = getAgentConversation(conversationId);
		if (!conversation || isAgentRoundCanceled(roundId)) return;
		agentConversations = upsertAgentConversation(
			agentConversations,
			updateAgentAssistantMessage(conversation, roundId, { content })
		);
	}

	function setActiveAgentRequestId(roundId: string, requestId: string | null) {
		if (requestId) {
			activeAgentRequestIds = { ...activeAgentRequestIds, [roundId]: requestId };
			return;
		}
		const { [roundId]: _removed, ...rest } = activeAgentRequestIds;
		activeAgentRequestIds = rest;
	}

	function stopAgentRound(roundId: string) {
		if (!activeAgentConversation) return;
		const requestId = activeAgentRequestIds[roundId];
		if (requestId) {
			void cancelNativeRequest(requestId).catch(() => undefined);
		}
		cancelGalleryTaskRequests(
			tasks.filter((task) => task.agentRoundId === roundId && task.status === 'running').map((task) => task.id)
		);
		canceledAgentRoundIds = [...new Set([...canceledAgentRoundIds, roundId])];
		agentConversations = upsertAgentConversation(
			agentConversations,
			markAgentRoundCanceled(activeAgentConversation, roundId, {
				content: '已停止。已返回的 partial 图片会保留在关联任务里。'
			})
		);
		const nextTasks = updateTasksWhere(
			tasks,
			(task) => task.agentRoundId === roundId && task.status === 'running',
			(task) => ({
				...task,
				status: task.streamPartialImageIds.length ? 'partial' : 'error',
				error: task.streamPartialImageIds.length ? null : '用户停止了 Agent 轮次',
				finishedAt: Date.now(),
				failureCount: getFailureCountForParams(task.params.n, task.images.length)
			})
		);
		tasks = nextTasks;
		void Promise.all(
			nextTasks
				.filter((task) => task.agentRoundId === roundId)
				.map((task) => taskPersistence.persistTaskSnapshotNow(task))
		);
		toast.info('Agent 轮次已停止');
	}

	function retryAgentRound(roundId: string) {
		const round = activeAgentConversation?.rounds.find((item) => item.id === roundId);
		const userMessage = activeAgentConversation?.messages.find((message) => message.id === round?.userMessageId);
		const sourceTask = tasks.find((task) => task.agentRoundId === roundId);
		if (!round || !userMessage) return;
		void startAgentRound({
			prompt: round.prompt,
			inputImages: userMessage.inputImages?.map((image) => ({ ...image })) ?? [],
			mask: userMessage.mask ? { ...userMessage.mask } : null,
			params: { ...(sourceTask?.params ?? params) },
			retryOfRoundId: roundId
		});
	}

	function continueAgentRound(roundId: string) {
		const round = activeAgentConversation?.rounds.find((item) => item.id === roundId);
		const sourceTask = tasks.find((task) => task.agentRoundId === roundId);
		if (!round) return;
		agentPrompt = `继续上一轮结果，补充细节或再生成一组新的图片。`;
		void startAgentRound({
			prompt: agentPrompt,
			inputImages: [],
			mask: null,
			params: { ...(sourceTask?.params ?? params) },
			continuedFromRoundId: roundId
		});
		agentPrompt = '';
	}

	function getAgentRoundDownloadableTaskCount(roundId: string) {
		return tasks.filter(
			(task) =>
				task.agentRoundId === roundId &&
				task.status !== 'running' &&
				(getTaskOutputCount(task) > 0 || getTaskPartialCount(task) > 0)
		).length;
	}

	function createNewAgentConversation() {
		const conversation = createAgentConversation();
		agentConversations = [conversation, ...agentConversations];
		activeAgentConversationId = conversation.id;
		appMode = 'agent';
	}

	function selectAgentConversation(conversationId: string) {
		activeAgentConversationId = conversationId;
		appMode = 'agent';
	}

	function renameAgentConversation(conversationId: string, title: string) {
		const nextTitle = title.trim();
		if (!nextTitle) return;
		agentConversations = agentConversations.map((conversation) =>
			conversation.id === conversationId ? { ...conversation, title: nextTitle, updatedAt: Date.now() } : conversation
		);
	}

	function removeAgentConversation(conversationId: string) {
		const nextConversations = agentConversations.filter((conversation) => conversation.id !== conversationId);
		agentConversations = nextConversations.length ? nextConversations : [createAgentConversation()];
		if (activeAgentConversationId === conversationId) activeAgentConversationId = agentConversations[0]?.id ?? null;
	}

	function setActiveFavoriteCollection(collectionId: string | null) {
		settings = normalizeSettings({ ...settings, activeFavoriteCollectionId: collectionId });
	}

	function createCollection() {
		const collection = createFavoriteCollection(newCollectionName, () => `favorites-${crypto.randomUUID()}`);
		if (!collection) {
			toast.warning('请输入收藏集合名称');
			return;
		}
		settings = normalizeSettings({
			...settings,
			favoriteCollections: [...settings.favoriteCollections, collection],
			activeFavoriteCollectionId: collection.id
		});
		newCollectionName = '';
		toast.success('收藏集合已创建', { description: collection.name });
	}

	function startRenameCollection(collection: FavoriteCollection) {
		renamingCollectionId = collection.id;
		renamingCollectionName = collection.name;
	}

	function saveRenameCollection() {
		if (!renamingCollectionId) return;
		settings = normalizeSettings({
			...settings,
			favoriteCollections: renameFavoriteCollection(favoriteCollections, renamingCollectionId, renamingCollectionName)
		});
		renamingCollectionId = null;
		renamingCollectionName = '';
	}

	async function removeCollection(collectionId: string) {
		if (blockDuringImport()) return;
		return taskMedia.withAllPreviews((allTasks) => {
			if (blockDuringImport()) return;
			const result = deleteFavoriteCollection(allTasks, favoriteCollections, collectionId);
			tasks = result.tasks;
			markAllStoredTasksLoaded(result.tasks.length);
			settings = normalizeSettings({
				...settings,
				favoriteCollections: result.collections,
				activeFavoriteCollectionId:
					settings.activeFavoriteCollectionId === collectionId ? null : settings.activeFavoriteCollectionId
			});
			void taskPersistence.persistTasksSnapshot(result.tasks, { allowEmpty: true });
		});
	}

	function toggleSelectionMode() {
		selectionMode = !selectionMode;
		if (!selectionMode) clearTaskSelection();
	}

	function toggleTaskSelection(taskId: string) {
		selectedTaskIds = toggleTaskIdSelection(selectedTaskIds, taskId);
	}

	function selectAllVisibleTasks() {
		selectedTaskIds = getVisibleTaskIds(visibleTasks);
		selectionMode = selectedTaskIds.length > 0;
	}

	function invertVisibleTaskSelection() {
		selectedTaskIds = invertVisibleTaskIdsSelection(visibleTasks, selectedTaskIds);
		selectionMode = selectedTaskIds.length > 0;
	}

	function clearTaskSelection() {
		selectedTaskIds = [];
		selectionMode = false;
	}

	function startDragSelection(event: PointerEvent) {
		const target = event.target as HTMLElement;
		const intent = getDragSelectionStartIntent({ button: event.button, target });
		if (!intent.shouldStart) return;
		if (intent.shouldPreventDefault) {
			event.preventDefault();
			document.getSelection()?.removeAllRanges();
		}
		selectionBox = createDragSelectionBox(event.clientX, event.clientY);
		selectionMode = true;
	}

	function moveDragSelection(event: PointerEvent) {
		if (!selectionBox) return;
		selectionBox = moveDragSelectionBox(selectionBox, event.clientX, event.clientY);
		const rect = normalizeSelectionRect(selectionBox);
		selectedTaskIds = getDragSelectedTaskIds(visibleTasks, rect, (taskId) => {
			const element = document.querySelector(`[data-task-card-id="${taskId}"]`);
			return element instanceof HTMLElement ? element.getBoundingClientRect() : null;
		});
	}

	function stopDragSelection() {
		if (!selectionBox) return;
		selectionBox = null;
		selectionMode = selectedTaskIds.length > 0;
	}

	async function removeSelectedTasks() {
		if (blockDuringImport()) return;
		const selectedIds = new Set(selectedTaskIds);
		const tasksToRemove = tasks.filter((task) => selectedIds.has(task.id));
		if (!tasksToRemove.length) return;
		const nextTasks = removeTasksById(
			tasks,
			tasksToRemove.map((task) => task.id)
		);
		tasks = nextTasks;
		noteStoredTasksRemoved(tasksToRemove.length);
		cancelGalleryTaskRequests(tasksToRemove.map((task) => task.id));
		if (selectedTaskId && selectedIds.has(selectedTaskId)) {
			selectedTaskId = null;
			showTaskDetail = false;
		}
		showBulkDeleteDialog = false;
		clearTaskSelection();
		const deleted = await taskPersistence.deleteTaskSnapshots(tasksToRemove.map((task) => task.id));
		if (!deleted && canUseTauriPlugins()) {
			toast.error('删除未能写入数据库', { description: '图片文件已保留，重启后可重新读取任务。' });
			return;
		}
		toast.success('已删除所选任务', { description: `${tasksToRemove.length} 个任务已移除` });
		if (deleted) cleanupDeletedTaskImages(tasksToRemove, (failedCount) => `${failedCount} 个任务的图片文件清理失败`);
	}

	function isZipRouteEnabled(route: AppSettings['zipDownloadRoutes'][number]) {
		return settings.zipDownloadRoutes.includes(route);
	}

	async function saveTasksZip(tasksToDownload: TaskRecord[], fileName: string, emptyMessage: string) {
		try {
			const entries = buildTaskImageDownloadEntries(await taskMedia.resolveMany(tasksToDownload));
			if (!entries.length) {
				error = emptyMessage;
				toast.warning(emptyMessage);
				return;
			}
			const blob = createZipBlob(
				entries.map((entry) => ({ path: entry.path, data: dataUrlToDownloadBytes(entry.dataUrl) }))
			);
			if (await saveBlobToFile(blob, fileName)) toast.success('ZIP 已保存', { description: fileName });
		} catch (err) {
			handleDownloadError(err);
		}
	}

	function downloadSelectedTasksZip() {
		const fileName = `imageport-selection-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.zip`;
		saveTasksZip(selectedDownloadableTasks, fileName, '所选任务没有可下载的输出图');
	}

	function downloadActiveFavoriteCollectionZip() {
		const name =
			activeFavoriteCollectionId === ALL_FAVORITES_COLLECTION_ID
				? 'all-favorites'
				: (favoriteCollections.find((collection) => collection.id === activeFavoriteCollectionId)?.name ?? 'favorites');
		const fileName = `imageport-${createSafeExportName(name)}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.zip`;
		saveTasksZip(activeFavoriteDownloadableTasks, fileName, '当前收藏集合没有可下载的图片');
	}

	function downloadAgentRoundZip(roundId: string) {
		const roundTasks = tasks.filter((task) => task.agentRoundId === roundId && task.status !== 'running');
		const fileName = `imageport-agent-round-${roundId.slice(0, 8)}.zip`;
		saveTasksZip(roundTasks, fileName, '这个 Agent 轮次没有可下载的图片');
	}

	async function removeTask(taskId: string) {
		if (blockDuringImport()) return;
		const taskToRemove = tasks.find((task) => task.id === taskId);
		const nextTasks = removeTasksById(tasks, [taskId]);
		tasks = nextTasks;
		noteStoredTasksRemoved(1);
		cancelGalleryTaskRequests([taskId]);
		selectedTaskIds = selectedTaskIds.filter((id) => id !== taskId);
		if (selectedTaskId === taskId) {
			selectedTaskId = null;
			showTaskDetail = false;
		}
		const deleted = await taskPersistence.deleteTaskSnapshots([taskId]);
		if (!deleted && canUseTauriPlugins()) {
			toast.error('删除未能写入数据库', { description: '图片文件已保留，重启后可重新读取任务。' });
			return;
		}
		toast.success('任务已删除');
		if (deleted && taskToRemove) {
			cleanupDeletedTaskImages([taskToRemove], () => '关联图片文件清理失败，可稍后在设置中清理无引用图片');
		}
	}

	async function compareSelectedTasks() {
		if (compareLoading || selectedTaskIds.length !== 2) return;
		const selected = selectedTaskIds.map((id) => tasks.find((task) => task.id === id));
		const [left, right] = selected;
		if (!left || !right) return;
		compareLoading = true;
		try {
			const [a, b] = await taskMedia.resolveMany([left, right]);
			if (!a.images.length || !b.images.length) throw new Error('请选择两项已有输出图的任务');
			comparison = [
				{ label: a.prompt, images: a.images, index: 0 },
				{ label: b.prompt, images: b.images, index: 0 }
			];
		} catch (err) {
			toast.error('图片对比失败', { description: err instanceof Error ? err.message : String(err) });
		} finally {
			compareLoading = false;
		}
	}

	function compareTaskImages(task: TaskRecord, index: number) {
		const inputs = task.inputImages.map((image) => image.dataUrl);
		showTaskDetail = false;
		comparison = [
			inputs.length
				? {
						label: '参考原图',
						images: inputs,
						index: Math.max(
							0,
							task.inputImages.findIndex((image) => image.id === task.mask?.targetImageId)
						)
					}
				: { label: '输出图 A', images: task.images, index: index === 0 ? 1 : 0 },
			{ label: '输出图 B', images: task.images, index }
		];
	}

	function openTask(task: TaskRecord) {
		if (task.storedMedia) {
			void taskMedia.withMedia(task, openTask);
			return;
		}
		tasks = updateTaskById(tasks, task.id, () => task);
		selectedTaskId = task.id;
		showTaskDetail = true;
	}

	function openTaskLightbox(task: TaskRecord, imageIndex: number) {
		if (task.storedMedia) {
			void taskMedia.withMedia(task, (loaded) => openTaskLightbox(loaded, imageIndex));
			return;
		}
		if (!task.images[imageIndex]) return;
		lightboxImages = task.images;
		lightboxIndex = imageIndex;
		lightboxTitle = task.prompt;
		lightboxTaskId = task.id;
		showLightbox = true;
	}

	function openImagesLightbox(images: string[], imageIndex: number, title: string, taskId: string | null = null) {
		if (!images[imageIndex]) return;
		lightboxImages = images;
		lightboxIndex = imageIndex;
		lightboxTitle = title;
		lightboxTaskId = taskId;
		showLightbox = true;
	}

	function getTaskPrimaryImage(task: TaskRecord) {
		return task.images[0] ?? task.streamPartialImageIds[0] ?? null;
	}

	function openTaskCardPreview(task: TaskRecord) {
		if (task.storedMedia) {
			void taskMedia.withMedia(task, openTaskCardPreview);
			return;
		}
		if (task.images[0]) {
			openTaskLightbox(task, 0);
			return;
		}
		openImagesLightbox(task.streamPartialImageIds, 0, `${task.prompt} partial`, task.id);
	}

	function downloadTaskPrimaryImage(task: TaskRecord) {
		if (task.storedMedia) {
			void taskMedia.withMedia(task, downloadTaskPrimaryImage);
			return;
		}
		const image = getTaskPrimaryImage(task);
		if (image) downloadImage(image, task, 0);
	}

	function copyTaskPrimaryImage(task: TaskRecord) {
		if (task.storedMedia) {
			void taskMedia.withMedia(task, copyTaskPrimaryImage);
			return;
		}
		const image = getTaskPrimaryImage(task);
		if (image) void copyImage(image);
	}

	function useTaskPrimaryImageAsReference(task: TaskRecord) {
		if (task.storedMedia) {
			void taskMedia.withMedia(task, useTaskPrimaryImageAsReference);
			return;
		}
		const image = getTaskPrimaryImage(task);
		if (image) void addDataUrlAsReference(image, `partial-${task.id}-1.png`);
	}

	function openTaskInputLightbox(task: TaskRecord, imageIndex: number) {
		if (task.storedMedia) {
			void taskMedia.withMedia(task, (loaded) => openTaskInputLightbox(loaded, imageIndex));
			return;
		}
		const images = task.inputImages.map((image) => image.dataUrl);
		openImagesLightbox(images, imageIndex, `${task.prompt} 输入图`, null);
	}

	async function refreshTasksStorageBytes(nextTasks: TaskRecord[] = tasks) {
		cancelTasksStorageBytesRefresh();
		const runId = storageBytesRefreshRunId + 1;
		storageBytesRefreshRunId = runId;
		const abortController = new AbortController();
		storageBytesRefreshAbort = abortController;
		const bytes = await estimateTasksStorageBytesAsync(nextTasks, {
			batchSize: 4,
			signal: abortController.signal,
			yieldToMainThread: yieldTasksStorageEstimate
		});
		if (runId === storageBytesRefreshRunId) {
			storageBytesRefreshAbort = null;
			if (bytes != null) tasksStorageBytes = bytes;
		}
	}

	function cancelTasksStorageBytesRefresh() {
		storageBytesRefreshRunId += 1;
		storageBytesRefreshAbort?.abort();
		storageBytesRefreshAbort = null;
		if (storageBytesRefreshFrame != null) {
			window.cancelAnimationFrame(storageBytesRefreshFrame);
			storageBytesRefreshFrame = null;
		}
		if (storageBytesRefreshTimer != null) {
			window.clearTimeout(storageBytesRefreshTimer);
			storageBytesRefreshTimer = null;
		}
		const idleWindow = window as Window & { cancelIdleCallback?: (handle: number) => void };
		if (storageBytesRefreshIdle != null) {
			idleWindow.cancelIdleCallback?.(storageBytesRefreshIdle);
			storageBytesRefreshIdle = null;
		}
	}

	function yieldTasksStorageEstimate(): Promise<void> {
		const idleWindow = window as Window & {
			requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
		};
		return new Promise((resolve) => {
			if (idleWindow.requestIdleCallback) {
				idleWindow.requestIdleCallback(resolve, { timeout: 120 });
				return;
			}
			window.setTimeout(resolve, 0);
		});
	}

	function scheduleTasksStorageBytesRefresh() {
		tasksStorageBytes = null;
		cancelTasksStorageBytesRefresh();
		const idleWindow = window as Window & {
			requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
		};
		const runRefresh = () => {
			if (!showSettings) return;
			void refreshTasksStorageBytes();
		};
		storageBytesRefreshFrame = window.requestAnimationFrame(() => {
			storageBytesRefreshFrame = null;
			if (!showSettings) return;
			if (idleWindow.requestIdleCallback) {
				storageBytesRefreshIdle = idleWindow.requestIdleCallback(
					() => {
						storageBytesRefreshIdle = null;
						runRefresh();
					},
					{ timeout: 1000 }
				);
				return;
			}
			storageBytesRefreshTimer = window.setTimeout(() => {
				storageBytesRefreshTimer = null;
				runRefresh();
			}, 120);
		});
	}

	function openSettings() {
		tasksStorageBytes = null;
		showSettings = true;
	}

	async function loadMoreTasks() {
		if (hasMoreStoredTasks) await loadMoreStoredTasks();
		visibleTaskLimit += TASK_PAGE_SIZE;
	}

	async function loadMoreStoredTasks() {
		if (isLoadingStoredTasks || !hasMoreStoredTasks) return;
		isLoadingStoredTasks = true;
		try {
			const page = await loadStoredTasksPage({ offset: loadedStoredTaskCount, limit: TASK_PAGE_SIZE });
			if (!page) {
				hasMoreStoredTasks = false;
				return;
			}
			if (page.tasks.length) {
				tasks = normalizeTaskFavorites(mergeTaskSnapshots(tasks, page.tasks));
			}
			loadedStoredTaskCount = Math.max(loadedStoredTaskCount, page.offset + page.tasks.length);
			totalStoredTaskCount = page.total;
			hasMoreStoredTasks = page.hasMore;
		} catch (err) {
			toast.warning('历史任务加载失败', { description: err instanceof Error ? err.message : String(err) });
			hasMoreStoredTasks = false;
		} finally {
			isLoadingStoredTasks = false;
		}
	}

	function noteStoredTasksRemoved(count: number) {
		loadedStoredTaskCount = Math.max(0, loadedStoredTaskCount - count);
		totalStoredTaskCount = Math.max(0, totalStoredTaskCount - count);
		hasMoreStoredTasks = loadedStoredTaskCount < totalStoredTaskCount;
	}

	function noteStoredTasksAdded(count: number) {
		if (!hasMoreStoredTasks) loadedStoredTaskCount += count;
		totalStoredTaskCount += count;
		hasMoreStoredTasks = loadedStoredTaskCount < totalStoredTaskCount;
	}

	function markAllStoredTasksLoaded(count: number) {
		loadedStoredTaskCount = count;
		totalStoredTaskCount = count;
		hasMoreStoredTasks = false;
	}

	function getStatusLabel(status: TaskRecord['status']) {
		if (status === 'queued') return '等待发送';
		if (status === 'canceled') return '已撤回';
		if (status === 'running') return '生成中';
		if (status === 'partial') return '部分完成';
		if (status === 'error') return '失败';
		return '已完成';
	}

	function getAgentImageProfileBlockReason(
		profile: ApiProfile,
		requestInputImages: InputImage[],
		requestMask: MaskDraft | null,
		settingsValue: AppSettings = settings
	) {
		if (profile.apiMode !== 'images') return '图片执行 Profile 必须使用 Images 模式';
		if (!profile.apiKey.trim()) return '图片执行 Profile 尚未配置 API Key';
		const profileReason = getProfileRequestBlockReason(profile, settingsValue);
		if (profileReason) return profileReason;
		return getProviderInputValidationMessage(
			getProviderCapabilities(profile, settingsValue),
			requestInputImages.length,
			Boolean(requestMask)
		);
	}

	function getAgentProtocolWarning(result?: AgentResponsesResult) {
		return result?.unsupportedToolOutput
			? '上游将工具调用作为普通文本返回；ImagePort 已安全忽略，未执行其中的任何指令。'
			: null;
	}

	function mergeAgentRawResponsePayload(primary: string | null, imageProfile: string | null) {
		if (!primary) return imageProfile;
		if (!imageProfile) return primary;
		return JSON.stringify({ responses: primary, imageProfile });
	}

	function normalizeParamsForRequest(value: TaskParams, profile: ApiProfile, mode: 'gallery' | 'agent'): TaskParams {
		const capabilities = getProviderCapabilities(profile, settings);
		const modelControlsOutputCount = mode === 'agent' || capabilities.usesModelControlledOutputCount;
		const normalized: TaskParams = {
			...value,
			quality: capabilities.qualityOptions.length
				? capabilities.qualityOptions.includes(value.quality)
					? value.quality
					: capabilities.qualityOptions[0]
				: 'auto',
			output_format: capabilities.formatOptions.length
				? capabilities.formatOptions.includes(value.output_format)
					? value.output_format
					: capabilities.formatOptions[0]
				: 'png',
			output_compression: capabilities.supportsOutputCompression ? value.output_compression : null,
			moderation: capabilities.moderationOptions.length
				? capabilities.moderationOptions.includes(value.moderation)
					? value.moderation
					: capabilities.moderationOptions[0]
				: 'auto',
			n: modelControlsOutputCount ? 'auto' : getConcreteOutputImageCount(value.n)
		};
		if (modelControlsOutputCount) return normalized;
		return {
			...normalized,
			n: Math.min(capabilities.maxOutputImages, getConcreteOutputImageCount(normalized.n))
		};
	}

	function formatExpectedImageCount(value: OutputImageCount) {
		return value === 'auto' ? 'auto（由模型控制）' : `${value} 张`;
	}

	function formatActualImageCount(actualCount: number, expectedCount: OutputImageCount) {
		return expectedCount === 'auto' ? `已生成 ${actualCount} 张` : `已生成 ${actualCount}/${expectedCount} 张图片`;
	}

	function formatImageCountRatio(actualCount: number, expectedCount: OutputImageCount) {
		return expectedCount === 'auto' ? `${actualCount}/auto 张` : `${actualCount}/${expectedCount} 张`;
	}

	function getFailureCountForParams(expectedCount: OutputImageCount, actualCount: number) {
		return getMissingOutputImageCount(expectedCount, actualCount);
	}

	function getAgentRoundLabel(roundStatus: string | undefined) {
		if (roundStatus === 'running') return '运行中';
		if (roundStatus === 'partial') return '仅有预览';
		if (roundStatus === 'needs-action') return '需要配置';
		if (roundStatus === 'error') return '失败';
		if (roundStatus === 'canceled') return '已停止';
		return '完成';
	}

	function getAgentRoundClass(roundStatus: string | undefined) {
		if (roundStatus === 'running') return 'border-primary/25 bg-primary/10 text-primary';
		if (roundStatus === 'partial') return 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400';
		if (roundStatus === 'needs-action') return 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400';
		if (roundStatus === 'error') return 'border-destructive/25 bg-destructive/10 text-destructive';
		if (roundStatus === 'canceled') return 'border-border bg-muted text-muted-foreground';
		return 'border-border bg-muted text-foreground';
	}

	function notifyTaskCompleted(taskPrompt: string, actualCount: number, expectedCount: OutputImageCount) {
		if (!settings.taskCompletionNotification || typeof Notification === 'undefined') return;
		if (Notification.permission !== 'granted') return;
		new Notification('ImagePort 生成完成', {
			body: `${formatImageCountRatio(actualCount, expectedCount)} · ${taskPrompt.slice(0, 48)}`
		});
	}

	function notifyAgentImagesCompleted(taskPrompt: string, imageCount: number) {
		if (!settings.taskCompletionNotification || typeof Notification === 'undefined') return;
		if (Notification.permission !== 'granted') return;
		new Notification('ImagePort Agent 生成完成', {
			body: `${imageCount} 张图片 · ${taskPrompt.slice(0, 48)}`
		});
	}

	function openFilePicker() {
		fileInput?.click();
	}

	async function handleFileSelection(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		await addFiles(input.files);
		input.value = '';
	}

	async function handlePaste(event: ClipboardEvent) {
		const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'));
		if (!files.length) return;
		event.preventDefault();
		await addFiles(files);
	}

	async function handleDrop(event: DragEvent) {
		event.preventDefault();
		const files = Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type.startsWith('image/'));
		if (!files.length) return;
		await addFiles(files);
	}

	function handleDragOver(event: DragEvent) {
		event.preventDefault();
	}

	async function addFiles(files: FileList | File[] | null) {
		if (!files) return;
		if (!composerCapabilities.supportsImageEdit) {
			error = '当前服务商未配置图像编辑能力，请切换服务商后再添加参考图。';
			toast.warning('当前服务商不支持参考图', { description: error });
			return;
		}
		const accepted = Array.from(files).filter((file) => file.type.startsWith('image/'));
		const maxInputImages = composerCapabilities.maxInputImages;
		const remaining = maxInputImages - inputImages.length;
		if (remaining <= 0) {
			error = `参考图数量已达上限（${maxInputImages} 张）`;
			toast.warning('参考图数量已达上限', { description: `当前模型最多 ${maxInputImages} 张` });
			return;
		}

		const additions = await Promise.all(accepted.slice(0, remaining).map(fileToInputImage));
		if (!additions.length) return;
		const existingIds = new Set(inputImages.map((image) => image.id));
		inputImages = [...inputImages, ...additions.filter((image) => !existingIds.has(image.id))];
	}

	async function fileToInputImage(file: File): Promise<InputImage> {
		const dataUrl = await readFileAsDataUrl(file);
		return {
			id: await hashText(dataUrl),
			name: file.name || 'input.png',
			dataUrl
		};
	}

	function readFileAsDataUrl(file: File) {
		return new Promise<string>((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(String(reader.result));
			reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'));
			reader.readAsDataURL(file);
		});
	}

	async function hashText(text: string) {
		const data = new TextEncoder().encode(text);
		const digest = await crypto.subtle.digest('SHA-256', data);
		return Array.from(new Uint8Array(digest))
			.map((byte) => byte.toString(16).padStart(2, '0'))
			.join('')
			.slice(0, 24);
	}

	function removeInputImage(id: string) {
		inputImages = inputImages.filter((image) => image.id !== id);
		if (mask?.targetImageId === id) {
			mask = null;
		}
	}

	function clearInputImages() {
		inputImages = [];
		mask = null;
	}

	async function clearTasks() {
		if (blockDuringImport()) throw new Error('正在导入数据，请完成后再清空任务');
		return taskMedia.withAllPreviews(async (tasksToClear) => {
			if (blockDuringImport()) throw new Error('正在导入数据，请完成后再清空任务');
			tasks = [];
			markAllStoredTasksLoaded(0);
			void refreshTasksStorageBytes([]);
			cancelGalleryTaskRequests(tasksToClear.map((task) => task.id));
			clearTaskSelection();
			selectedTaskId = null;
			showTaskDetail = false;
			localStorage.removeItem(TASKS_STORAGE_KEY);
			const deleted = await taskPersistence.deleteTaskSnapshots(tasksToClear.map((task) => task.id));
			if (!deleted && canUseTauriPlugins()) throw new Error('清空未能写入数据库，图片文件已保留，请重新启动后重试。');
			toast.success('任务已清空', { description: `${tasksToClear.length} 个任务已移除` });
			if (deleted) cleanupDeletedTaskImages(tasksToClear, (failedCount) => `${failedCount} 个任务的图片文件清理失败`);
		});
	}

	function cleanupDeletedTaskImages(
		tasksToCleanup: TaskRecord[],
		getFailureDescription: (failedCount: number) => string
	) {
		if (!tasksToCleanup.length) return;
		void deleteTaskImageFilesWithReport(tasksToCleanup, deleteTaskImageFiles)
			.then((failedCount) => {
				if (failedCount) toast.warning('图片文件清理失败', { description: getFailureDescription(failedCount) });
			})
			.catch((err) => {
				toast.warning('图片文件清理失败', { description: err instanceof Error ? err.message : String(err) });
			});
	}

	async function cleanupImages() {
		if (blockDuringImport()) throw new Error('正在导入数据，请完成后再清理图片');
		const result = await cleanupUnreferencedTaskImageFiles(tasks);
		if (result.failedCount > 0) {
			toast.warning('图片清理完成', {
				description: `已清理 ${result.removedCount} 个文件，${result.failedCount} 个失败`
			});
		} else {
			toast.success('图片清理完成', {
				description: result.removedCount ? `已清理 ${result.removedCount} 个无引用文件` : '没有发现需要清理的图片文件'
			});
		}
		return result;
	}

	async function exportTasks() {
		try {
			await checkHistoryBackupSize(tasks);
			const allTasks = await taskMedia.resolveMany(await taskMedia.readAllPreviews());
			const file = buildTasksExportFile(allTasks);
			if (await saveBlobToFile(file.blob, file.fileName))
				toast.success('任务已导出', { description: `${allTasks.length} 个任务` });
		} catch (err) {
			handleDownloadError(err);
		}
	}

	async function exportFullBackup() {
		try {
			await checkHistoryBackupSize(tasks);
			const allTasks = await taskMedia.resolveMany(await taskMedia.readAllPreviews());
			const file = buildFullBackupExportFile({ tasks: allTasks, settings, agentConversations });
			if (await saveBlobToFile(file.blob, file.fileName))
				toast.success('完整备份已导出', { description: file.fileName });
		} catch (err) {
			handleDownloadError(err);
		}
	}

	async function withDataImport<Result>(action: () => Promise<Result>): Promise<Result> {
		if (isImportingData || retryingTaskSave) throw new Error('正在保存或导入任务，请完成后重试');
		isImportingData = true;
		try {
			return await action();
		} finally {
			isImportingData = false;
		}
	}

	async function applyTaskImport(summary: TaskImportSummary) {
		tasks = summary.tasks;
		markAllStoredTasksLoaded(summary.tasks.length);
		void refreshTasksStorageBytes(summary.tasks);
		const saved = await taskPersistence.persistTasksSnapshot(summary.tasks);
		if (!saved) throw new Error('导入更改尚未保存，请点击“重试保存”；原有记录仍保留在数据库中。');
	}

	async function importTasksFromFile(file: File): Promise<TaskImportSummary> {
		return withDataImport(async () => {
			const imported = await readTaskImportFile(file);
			return taskMedia.withAllPreviews(async (currentTasks) => {
				const summary = createTaskImportSummary(currentTasks, imported);
				await applyTaskImport(summary);
				toast.success('任务已导入', {
					description: `新增 ${summary.addedCount} 个，跳过 ${summary.skippedDuplicateCount} 个重复任务`
				});
				return summary;
			});
		});
	}

	async function importFullBackupFromFile(file: File): Promise<TaskImportSummary> {
		return withDataImport(async () => {
			const backup = await readFullBackupImportFile(file);
			return taskMedia.withAllPreviews(async (currentTasks) => {
				const result = mergeFullBackupImport({
					backup,
					tasks: currentTasks,
					settings,
					agentConversations,
					activeAgentConversationId
				});
				settings = result.settings;
				agentConversations = result.agentConversations;
				activeAgentConversationId = result.activeAgentConversationId;
				await applyTaskImport(result.summary);
				if (result.presetsNeedingConnection) {
					toast.warning(`有 ${result.presetsNeedingConnection} 个预设需要重新选择连接`, {
						description: '在画廊的“参数预设”中核对地址和协议后选择连接。'
					});
				}
				toast.success('完整备份已恢复', {
					description: `新增 ${result.summary.addedCount} 个任务，跳过 ${result.summary.skippedDuplicateCount} 个重复任务`
				});
				return result.summary;
			});
		});
	}

	function saveMask(nextMask: MaskDraft) {
		mask = nextMask;
	}

	function downloadImage(src: string, task: TaskRecord, index: number) {
		const fileName = imageDownloadFileName(`imageport-${task.id}-${index + 1}`, src);
		void saveDataUrlToFile(src, fileName)
			.then((saved) => {
				if (saved) toast.success('图片已保存', { description: fileName });
			})
			.catch(handleDownloadError);
	}

	function downloadLightboxImage(src: string, index: number) {
		const task = lightboxTask;
		if (task) {
			downloadImage(src, task, index);
			return;
		}
		const fileName = imageDownloadFileName(`imageport-image-${index + 1}`, src);
		void saveDataUrlToFile(src, fileName)
			.then((saved) => {
				if (saved) toast.success('图片已保存', { description: fileName });
			})
			.catch(handleDownloadError);
	}

	function copyImage(src: string) {
		void copyImageToClipboard(src)
			.then(() => {
				toast.success('图片已复制');
			})
			.catch((err) => {
				const message = `复制失败：${err instanceof Error ? err.message : String(err)}`;
				error = message;
				toast.error('复制失败', { description: message });
			});
	}

	async function addDataUrlAsReference(dataUrl: string, name: string) {
		if (!composerCapabilities.supportsImageEdit) {
			error = '当前服务商未配置图像编辑能力，请切换服务商后再添加参考图。';
			toast.warning('当前服务商不支持参考图', { description: error });
			return false;
		}
		const maxInputImages = composerCapabilities.maxInputImages;
		if (inputImages.length >= maxInputImages) {
			error = `参考图数量已达上限（${maxInputImages} 张）`;
			toast.warning('参考图数量已达上限', { description: `当前模型最多 ${maxInputImages} 张` });
			return false;
		}
		const id = await hashText(dataUrl);
		if (inputImages.some((item) => item.id === id)) {
			toast.info('参考图已存在');
			return false;
		}
		inputImages = [
			...inputImages,
			{
				id,
				name,
				dataUrl
			}
		];
		toast.success('已添加到参考图');
		return true;
	}

	function downloadTaskZip(task: TaskRecord) {
		saveTasksZip([task], `imageport-${task.id}.zip`, '这个任务没有可下载的输出图');
	}

	async function useOutputAsReference(task: TaskRecord, imageIndex: number) {
		if (task.storedMedia) {
			await taskMedia.withMedia(task, (loaded) => useOutputAsReference(loaded, imageIndex));
			return;
		}
		const image = task.images[imageIndex];
		if (!image) return;
		await addDataUrlAsReference(image, `output-${task.id}-${imageIndex + 1}.${extensionFromDataUrl(image)}`);
	}

	async function editOutputWithMask(task: TaskRecord, imageIndex: number) {
		if (task.storedMedia) {
			await taskMedia.withMedia(task, (loaded) => editOutputWithMask(loaded, imageIndex));
			return;
		}
		if (!composerCapabilities.supportsMask) {
			await useOutputAsReference(task, imageIndex);
			toast.info('当前模型不支持像素级蒙版', {
				description: composerCapabilities.maskUnsupportedReason ?? '已将图片添加为普通参考图。'
			});
			return;
		}
		await useOutputAsReference(task, imageIndex);
		const image = task.images[imageIndex];
		if (!image) return;
		maskEditorImageId = await hashText(image);
		showMaskEditor = true;
	}

	function handleDownloadError(err: unknown) {
		const message = `下载失败：${err instanceof Error ? err.message : String(err)}`;
		error = message;
		toast.error('下载失败', { description: message });
	}
</script>

<svelte:head>
	<title>ImagePort</title>
</svelte:head>

{#snippet galleryComposerTools()}
	<GenerationTools
		{tasks}
		{runningGalleryCount}
		{prompt}
		profile={effectiveGalleryProfile}
		profiles={settings.profiles}
		params={activeParams}
		presets={settings.generationPresets}
		onPresetsChange={(generationPresets) => (settings = { ...settings, generationPresets })}
		onApply={applyGenerationPreset}
		onWithdraw={(id) => galleryTasks.withdraw(id)}
		onOpenTask={openTask}
		onSubmitVariants={(variants) => void submitGeneration(variants)}
		canBatch={canSubmit && Boolean(effectiveGalleryProfile.apiKey.trim())}
		blockReason={profileBlockReason ?? (!effectiveGalleryProfile.apiKey.trim() ? '请先在设置中配置 API Key' : '')}
		estimateRequests={estimateVariantRequests}
	/>
{/snippet}

{#snippet workspaceComposer(embedded: boolean)}
	<GalleryComposer
		{appMode}
		{embedded}
		bind:inputBarHeight
		bind:prompt
		bind:agentPrompt
		bind:params
		{inputImages}
		{mask}
		{error}
		{settings}
		activeProfile={composerProfile}
		agentThinkingProfile={agentProfile}
		{agentImageProfile}
		agentIntent={agentDraftIntent}
		agentExecutionRoute={agentDraftExecutionRoute}
		{effectiveGalleryProfile}
		{activeParams}
		{profileBlockReason}
		{agentBlockReason}
		{nextGalleryProfileOverrideId}
		{canSubmit}
		{canSubmitAgent}
		{submittingGalleryTask}
		galleryTools={galleryComposerTools}
		maxInputImages={composerCapabilities.maxInputImages}
		maxOutputImages={composerCapabilities.maxOutputImages}
		qualityOptions={composerCapabilities.qualityOptions}
		formatOptions={composerCapabilities.formatOptions}
		moderationOptions={composerCapabilities.moderationOptions}
		supportsOutputCompression={composerCapabilities.supportsOutputCompression}
		imageEditSupported={composerCapabilities.supportsImageEdit}
		imageEditUnsupportedReason={composerCapabilities.supportsImageEdit
			? null
			: '当前服务商未配置图像编辑能力，请切换服务商后再添加参考图。'}
		maskSupported={composerCapabilities.supportsMask}
		maskUnsupportedReason={composerCapabilities.maskUnsupportedReason}
		onSubmit={() => void (appMode === 'agent' ? submitAgentMessage() : submitGeneration())}
		onSavedPromptsChange={(savedPrompts) => (settings = { ...settings, savedPrompts })}
		onPaste={handlePaste}
		onOpenFilePicker={openFilePicker}
		onOpenSizePicker={() => (showSizePicker = true)}
		onRemoveInputImage={removeInputImage}
		onClearInputImages={clearInputImages}
		onClearMask={() => (mask = null)}
		onEditMask={(id) => {
			maskEditorImageId = id;
			showMaskEditor = true;
		}}
	/>
{/snippet}

{#snippet agentComposer()}
	{@render workspaceComposer(true)}
{/snippet}

<div class="bg-background text-foreground flex h-screen min-h-0 flex-col overflow-hidden">
	<header data-no-drag-select class="border-border/80 bg-background/95 z-40 shrink-0 border-b backdrop-blur">
		<div class="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
			<div class="flex min-w-0 items-center gap-3">
				<ImagePortLogo class="size-8 rounded-lg shadow-xs" />
				<div class="min-w-0">
					<h1 class="truncate text-lg font-bold tracking-normal">ImagePort</h1>
					<p class="text-muted-foreground text-xs">{appMode === 'gallery' ? 'Gallery' : 'Agent'}</p>
				</div>
			</div>

			<div class="flex items-center gap-2">
				<div class="border-border bg-muted/60 flex items-center gap-1 rounded-lg border p-1 shadow-xs">
					<Button
						variant={appMode === 'gallery' ? 'default' : 'ghost'}
						size="sm"
						class={`h-7 px-3 ${appMode === 'gallery' ? 'shadow-xs' : 'text-muted-foreground hover:text-foreground'}`}
						aria-pressed={appMode === 'gallery'}
						onclick={() => (appMode = 'gallery')}
					>
						画廊
					</Button>
					<Button
						variant={appMode === 'agent' ? 'default' : 'ghost'}
						size="sm"
						class={`h-7 px-3 ${appMode === 'agent' ? 'shadow-xs' : 'text-muted-foreground hover:text-foreground'}`}
						aria-pressed={appMode === 'agent'}
						onclick={() => (appMode = 'agent')}
					>
						<MessagesSquare class="size-4" />
						Agent
					</Button>
				</div>
				<Button variant="ghost" size="icon-sm" onclick={openSettings} aria-label="设置">
					<Settings class="size-4" />
				</Button>
			</div>
		</div>
	</header>

	{#if unsavedTasks.length}
		<div
			data-no-drag-select
			class="border-destructive/30 bg-destructive/5 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-3 text-sm sm:px-6"
			role="status"
		>
			<div>
				<p class="font-medium">{unsavedTasks.length} 个任务的最新更改尚未保存</p>
				<p class="text-muted-foreground text-xs">已生成的图片仍可查看和下载。重试保存不会重新生图，请保存后再退出。</p>
			</div>
			<Button variant="outline" size="sm" disabled={retryingTaskSave || isImportingData} onclick={retryUnsavedTasks}>
				{retryingTaskSave ? '正在保存…' : '重试保存'}
			</Button>
		</div>
	{/if}

	<main
		data-home-main
		data-drag-select-surface
		class={appMode === 'gallery'
			? `min-h-0 flex-1 overflow-y-auto px-4 sm:px-6 ${selectionBox ? 'select-none' : ''}`
			: 'min-h-0 flex-1 overflow-hidden'}
		style={appMode === 'gallery' ? `padding-bottom:${taskViewportBottomPadding}px;` : undefined}
		ondrop={handleDrop}
		ondragover={handleDragOver}
		onpointerdown={startDragSelection}
		onpointermove={moveDragSelection}
		onpointerup={stopDragSelection}
		onpointercancel={stopDragSelection}
	>
		{#if appMode === 'gallery'}
			<div class="mx-auto max-w-7xl">
				<div data-no-drag-select class="sticky top-0 z-20 bg-background/95 pt-5 pb-4 backdrop-blur">
					<div class="flex gap-3">
						{#if batches.size}
							<Select aria-label="变体批次" class="h-10 w-36 shrink-0" bind:value={batchFilter}>
								<option value="">全部批次</option>
								{#each [...batches] as [id, name]}<option value={id}>{name} · {id.slice(0, 6)}</option>{/each}
							</Select>
						{/if}
						<div class="relative w-32 shrink-0">
							<Select bind:value={filterStatus} name="filterStatus" class="h-10 rounded-lg">
								<option value="all">全部状态</option>
								<option value="done">已完成</option>
								<option value="partial">部分完成</option>
								<option value="queued">等待发送</option>
								<option value="running">生成中</option>
								<option value="canceled">已撤回</option>
								<option value="error">失败</option>
							</Select>
						</div>
						<div class="relative min-w-0 flex-1">
							<Search
								class="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
							/>
							<Input
								bind:value={searchQuery}
								name="searchQuery"
								class="h-10 rounded-lg pl-9"
								placeholder="搜索提示词、参数..."
							/>
						</div>
						<DropdownMenu.Root>
							<DropdownMenu.Trigger>
								<Button
									type="button"
									variant={activeFavoriteCollectionId ? 'secondary' : 'outline'}
									class="h-10 shrink-0"
								>
									<Heart class={`size-4 ${activeFavoriteCollectionId ? 'fill-current' : ''}`} />
									{activeFavoriteCollectionId === ALL_FAVORITES_COLLECTION_ID
										? '全部收藏'
										: (favoriteCollections.find((collection) => collection.id === activeFavoriteCollectionId)?.name ??
											'收藏')}
								</Button>
							</DropdownMenu.Trigger>
							<DropdownMenu.Content align="end" class="w-72">
								<DropdownMenu.Item onclick={() => setActiveFavoriteCollection(null)}>
									<Heart class="size-4" />
									全部任务
								</DropdownMenu.Item>
								<DropdownMenu.Item onclick={() => setActiveFavoriteCollection(ALL_FAVORITES_COLLECTION_ID)}>
									<Heart class="size-4 fill-current text-rose-600" />
									全部收藏
								</DropdownMenu.Item>
								<DropdownMenu.Separator />
								{#each favoriteCollections as collection}
									<div class="flex items-center gap-1 rounded-sm px-1 py-1">
										{#if renamingCollectionId === collection.id}
											<Input
												bind:value={renamingCollectionName}
												name={`rename-${collection.id}`}
												class="h-8 flex-1 text-xs"
												onclick={(event) => event.stopPropagation()}
												onkeydown={(event) => {
													if (event.key === 'Enter') saveRenameCollection();
													if (event.key === 'Escape') {
														renamingCollectionId = null;
														renamingCollectionName = '';
													}
												}}
											/>
											<Button type="button" variant="ghost" size="xs" onclick={saveRenameCollection}>保存</Button>
										{:else}
											<button
												type="button"
												class={`hover:bg-accent flex h-8 min-w-0 flex-1 items-center gap-2 rounded-sm px-2 text-left text-sm ${activeFavoriteCollectionId === collection.id ? 'bg-accent text-accent-foreground' : ''}`}
												onclick={() => setActiveFavoriteCollection(collection.id)}
											>
												<Heart class="size-4" />
												<span class="truncate">{collection.name}</span>
											</button>
											<Button type="button" variant="ghost" size="xs" onclick={() => startRenameCollection(collection)}
												>重命名</Button
											>
											<Button
												type="button"
												variant="ghost"
												size="icon-xs"
												disabled={collection.id === DEFAULT_FAVORITE_COLLECTION_ID}
												onclick={() => removeCollection(collection.id)}
												aria-label="删除收藏集合"
											>
												<Trash2 class="size-3.5" />
											</Button>
										{/if}
									</div>
								{/each}
								{#if activeFavoriteCollectionId && isZipRouteEnabled('favorite-collection-selection')}
									<DropdownMenu.Separator />
									<DropdownMenu.Item
										onclick={downloadActiveFavoriteCollectionZip}
										disabled={!activeFavoriteDownloadableTasks.length}
									>
										<Download class="size-4" />
										下载当前集合 ZIP
									</DropdownMenu.Item>
								{/if}
								<DropdownMenu.Separator />
								<div class="flex gap-2 p-1" role="presentation" onpointerdown={(event) => event.stopPropagation()}>
									<Input
										bind:value={newCollectionName}
										name="newFavoriteCollection"
										class="h-8 text-xs"
										placeholder="新收藏集合"
									/>
									<Button type="button" variant="outline" size="sm" onclick={createCollection}>创建</Button>
								</div>
							</DropdownMenu.Content>
						</DropdownMenu.Root>
						<Button
							type="button"
							variant={selectionMode ? 'secondary' : 'outline'}
							class="h-10 shrink-0"
							onclick={toggleSelectionMode}
						>
							{#if selectionMode}
								<CheckSquare class="size-4" />
							{:else}
								<Square class="size-4" />
							{/if}
							选择
						</Button>
					</div>

					{#if selectionMode || selectedTaskIds.length > 0}
						<TaskSelectionBar
							selectedCount={selectedTaskIds.length}
							canCompare={!compareLoading &&
								selectedTaskIds.length === 2 &&
								selectedDownloadableTasks.filter((task) => getTaskOutputCount(task) > 0).length === 2}
							onCompare={compareSelectedTasks}
							downloadableCount={selectedDownloadableTasks.length}
							visibleCount={visibleTasks.length}
							canDownloadZip={isZipRouteEnabled('task-selection')}
							bind:deleteDialogOpen={showBulkDeleteDialog}
							onSelectAll={selectAllVisibleTasks}
							onInvert={invertVisibleTaskSelection}
							onDownloadZip={downloadSelectedTasksZip}
							onDeleteSelected={removeSelectedTasks}
							onClear={clearTaskSelection}
						/>
					{/if}
				</div>

				{#if showTaskHydrationSkeleton}
					<section
						class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
						aria-label="历史任务加载中"
					>
						{#each TASK_GRID_SKELETON_ITEMS as item}
							<article class="border-border bg-card overflow-hidden rounded-lg border shadow-xs" aria-hidden="true">
								<div class="bg-muted/80 aspect-square w-full animate-pulse"></div>
								<div class="space-y-3 p-3">
									<div class="bg-muted h-4 w-4/5 animate-pulse rounded"></div>
									<div class="bg-muted h-3 w-3/5 animate-pulse rounded"></div>
									<div class="grid grid-cols-4 gap-2">
										{#each [0, 1, 2, 3] as action}
											<div class="bg-muted h-7 animate-pulse rounded" data-skeleton-action={action}></div>
										{/each}
									</div>
								</div>
							</article>
						{/each}
					</section>
				{:else if visibleTasks.length === 0}
					<section
						class="border-border/80 bg-muted/20 flex min-h-[calc(100vh-24rem)] items-center justify-center rounded-lg border border-dashed p-10 text-center"
					>
						<div>
							<div
								class="bg-background border-border mx-auto mb-4 flex size-12 items-center justify-center rounded-lg border"
							>
								<ImageIcon class="text-muted-foreground size-5" />
							</div>
							<p class="text-lg font-medium">暂无图片</p>
							<p class="text-muted-foreground mt-1 text-sm">在底部输入提示词开始生成。</p>
						</div>
					</section>
				{:else}
					<section class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
						{#each visibleTasks as task}
							<TaskCard
								{task}
								{now}
								isSelected={selectedTaskIds.includes(task.id)}
								canDownloadZip={isZipRouteEnabled('task-card')}
								onOpen={openTask}
								onOpenPreview={openTaskCardPreview}
								onSelect={(taskId) => {
									selectionMode = true;
									toggleTaskSelection(taskId);
								}}
								onToggleFavorite={toggleTaskFavorite}
								onRetry={retryTask}
								onDownloadPrimary={downloadTaskPrimaryImage}
								onDownloadAll={downloadTaskZip}
								onCopyPrimary={copyTaskPrimaryImage}
								onUsePrimaryReference={useTaskPrimaryImageAsReference}
								onUseFirstOutputReference={(task) => useOutputAsReference(task, 0)}
								onEditMask={(task) => editOutputWithMask(task, 0)}
								canEditMask={composerCapabilities.supportsMask}
								canUseReference={composerCapabilities.supportsImageEdit}
								onDelete={removeTask}
							/>
						{/each}
					</section>
					{#if hasMoreTasks}
						<div data-no-drag-select class="flex justify-center pt-5">
							<Button type="button" variant="outline" onclick={loadMoreTasks} disabled={isLoadingStoredTasks}>
								{isLoadingStoredTasks ? '加载中...' : '加载更多'}
								<span class="text-muted-foreground text-xs">
									{hasMoreStoredTasks
										? `${tasks.length}/${totalStoredTaskCount || '...'}`
										: `${visibleTasks.length}/${filteredTasks.length}`}
								</span>
							</Button>
						</div>
					{/if}
				{/if}
				{#if selectionBox}
					{@const rect = normalizeSelectionRect(selectionBox)}
					<div
						class="pointer-events-none fixed z-50 border border-primary bg-primary/10"
						style={`left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`}
					></div>
				{/if}
			</div>
		{:else}
			<AgentWorkspace
				{agentConversations}
				{activeAgentConversation}
				{activeAgentTasks}
				activeProfile={agentProfile}
				activeImageProfile={agentImageProfile}
				{settings}
				{tasks}
				composer={agentComposer}
				bind:messagesViewport={agentMessagesViewport}
				canDownloadRoundZip={isZipRouteEnabled('agent-round-all')}
				onCreateConversation={createNewAgentConversation}
				onSelectConversation={selectAgentConversation}
				onRemoveConversation={removeAgentConversation}
				onRenameConversation={renameAgentConversation}
				onUsePrompt={(prompt) => (agentPrompt = prompt)}
				onOpenSettings={openSettings}
				onStopRound={stopAgentRound}
				onRetryRound={retryAgentRound}
				onContinueRound={continueAgentRound}
				onDownloadRoundZip={downloadAgentRoundZip}
				onOpenTask={openTask}
				{formatImageCountRatio}
				{getAgentRoundClass}
				{getAgentRoundDownloadableTaskCount}
				{getAgentRoundLabel}
				{getStatusLabel}
			/>
		{/if}
	</main>

	{#if appMode === 'gallery'}
		{@render workspaceComposer(false)}
	{/if}

	<input
		bind:this={fileInput}
		name="referenceImages"
		type="file"
		accept="image/*"
		multiple
		class="hidden"
		onchange={handleFileSelection}
	/>

	<GallerySettingsModal
		bind:open={showSettings}
		bind:settings
		{tasks}
		totalTaskCount={totalStoredTaskCount}
		{tasksStorageBytes}
		onClearTasks={clearTasks}
		onCleanupImages={cleanupImages}
		onExportTasks={exportTasks}
		onImportTasks={importTasksFromFile}
		onExportFullBackup={exportFullBackup}
		onImportFullBackup={importFullBackupFromFile}
		onRequestTasksStorageBytes={scheduleTasksStorageBytesRefresh}
	/>
	<SizePickerModal
		bind:open={showSizePicker}
		currentSize={params.size}
		availableTiers={composerCapabilities.sizeTiers}
		availableRatios={composerCapabilities.aspectRatios}
		allowExactSize={composerCapabilities.supportsExactSize}
		onSelect={(size) => (params.size = size)}
	/>
	<TaskDetailModal
		bind:open={showTaskDetail}
		task={selectedTask}
		onReuse={retryTask}
		onDelete={removeTask}
		onToggleFavorite={toggleTaskFavorite}
		onDownloadAll={downloadTaskZip}
		canDownloadAll={isZipRouteEnabled('task-detail-all')}
		canUseAsReference={composerCapabilities.supportsImageEdit}
		canEditMask={composerCapabilities.supportsMask}
		onUseAsReference={useOutputAsReference}
		onEditMask={editOutputWithMask}
		onOpenLightbox={(task, index) => openTaskLightbox(task, index)}
		onOpenInputLightbox={openTaskInputLightbox}
		onCompare={compareTaskImages}
		onCopyImage={copyImage}
	/>
	{#if comparison}<ImageComparison pair={comparison} onClose={() => (comparison = null)} />{/if}

	<GalleryLightbox
		bind:open={showLightbox}
		images={lightboxImages}
		bind:index={lightboxIndex}
		title={lightboxTitle}
		canUseAsReference={Boolean(lightboxTask) && composerCapabilities.supportsImageEdit}
		canEditMask={Boolean(lightboxTask) && composerCapabilities.supportsMask}
		onDownload={downloadLightboxImage}
		onDownloadAll={lightboxTask && isZipRouteEnabled('lightbox') ? () => downloadTaskZip(lightboxTask) : undefined}
		onCopy={copyImage}
		onUseAsReference={(index) => {
			if (lightboxTask) void useOutputAsReference(lightboxTask, index);
		}}
		onEditMask={(index) => {
			if (lightboxTask) {
				showLightbox = false;
				void editOutputWithMask(lightboxTask, index);
			}
		}}
	/>
	<MaskEditorModal bind:open={showMaskEditor} image={maskEditorImage} existingMask={mask} onSave={saveMask} />
</div>
