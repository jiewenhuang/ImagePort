import type { GalleryImageRunnerInput } from './gallery-runner';
import type { ImageRequestGroupSummary } from './image-request-group';
import { buildActualParamsByImage, buildRevisedPromptByImage } from '$lib/domain/task-output';
import { getMissingOutputImageCount, type TaskRecord } from '$lib/domain/types';

export type GalleryTaskInput = Pick<
	GalleryImageRunnerInput,
	'taskId' | 'settings' | 'profile' | 'prompt' | 'params' | 'inputImages' | 'mask'
>;
type RunnerInput = GalleryTaskInput &
	Pick<GalleryImageRunnerInput, 'createRequestId' | 'onPartialImages' | 'isCanceled'>;

interface GalleryTaskControllerOptions {
	getTask(id: string): TaskRecord | undefined;
	updateTask(id: string, update: (task: TaskRecord) => TaskRecord): void;
	persistTask(task: TaskRecord): Promise<boolean>;
	persistPartial(id: string): void;
	runRequest(input: RunnerInput): Promise<ImageRequestGroupSummary>;
	createRequestId(id: string): string;
	releaseRequests(id: string): void;
	cancelRequests(ids: string[]): void;
	onComplete(result: ImageRequestGroupSummary, input: GalleryTaskInput): void;
	onError(message: string): void;
	onSaveError(taskId: string, message: string): void;
}

export const GALLERY_TASK_CONCURRENCY = 2;

export function createGalleryTaskController(options: GalleryTaskControllerOptions) {
	const active = new Map<string, object>();
	let disposed = false;

	// Map insertion order is the submission order. Only dispatch a job after its initial save settles.
	const pending = new Map<string, { input: GalleryTaskInput; ready: boolean }>();
	let slotsInUse = 0;
	let pumping = false;

	async function pump() {
		if (pumping) return;
		pumping = true;
		try {
			while (!disposed && slotsInUse < GALLERY_TASK_CONCURRENCY && pending.size) {
				const job = pending.values().next().value!;
				if (!job.ready) return;
				const id = job.input.taskId;
				pending.delete(id);
				if (options.getTask(id)?.status !== 'queued') continue;
				options.updateTask(id, (task) => ({ ...task, status: 'running' }));
				const started = options.getTask(id)!;
				const saved = await save(started);
				if (disposed || options.getTask(id)?.status !== 'running') continue;
				if (!saved) {
					const error = '任务状态保存失败，请求未发送';
					options.updateTask(id, (task) => ({
						...task,
						status: 'error',
						error,
						finishedAt: Date.now(),
						failureCount: getMissingOutputImageCount(task.params.n, task.images.length)
					}));
					await save(options.getTask(id)!);
					if (!disposed && options.getTask(id)) options.onError(error);
					continue;
				}
				slotsInUse++;
				void run(job.input).finally(() => {
					slotsInUse--;
					void pump();
				});
			}
		} finally {
			pumping = false;
		}
	}

	async function enqueue(input: GalleryTaskInput) {
		const task = options.getTask(input.taskId);
		if (disposed || task?.status !== 'queued' || pending.has(task.id)) return;
		const job = { input, ready: false };
		pending.set(task.id, job);
		await save(task);
		job.ready = true;
		void pump();
	}

	function withdraw(id: string) {
		if (!pending.delete(id)) return;
		options.updateTask(id, (task) => ({ ...task, status: 'canceled', finishedAt: Date.now() }));
		const task = options.getTask(id);
		if (task) void save(task);
		void pump();
	}

	function discardPending(ids: string[]) {
		for (const id of ids) pending.delete(id);
		void pump();
	}

	async function save(task: TaskRecord): Promise<boolean> {
		try {
			return await options.persistTask(task);
		} catch (error) {
			if (!disposed) options.onSaveError(task.id, error instanceof Error ? error.message : String(error));
			return false;
		}
	}

	async function run(input: GalleryTaskInput): Promise<void> {
		const { taskId } = input;
		if (disposed || active.has(taskId)) return;
		const token = {};
		active.set(taskId, token);
		const isActive = () => !disposed && active.get(taskId) === token && options.getTask(taskId)?.status === 'running';
		try {
			if (!isActive()) return;
			const result = await options.runRequest({
				...input,
				createRequestId: () => {
					if (!isActive()) throw new Error('任务已停止');
					return options.createRequestId(taskId);
				},
				isCanceled: () => !isActive(),
				onPartialImages: (_id, images) => {
					if (!isActive()) return;
					options.updateTask(taskId, (task) => ({ ...task, streamPartialImageIds: images }));
					options.persistPartial(taskId);
				}
			});
			if (!isActive()) return;
			options.updateTask(taskId, (task) => ({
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
			const task = options.getTask(taskId);
			const saved = task ? await save(task) : false;
			if (saved && !disposed && options.getTask(taskId)) options.onComplete(result, input);
		} catch (error) {
			if (!isActive()) return;
			const message = error instanceof Error ? error.message : String(error);
			options.updateTask(taskId, (task) => ({
				...task,
				status: 'error',
				error: message,
				finishedAt: Date.now(),
				failureCount: getMissingOutputImageCount(task.params.n, task.images.length)
			}));
			const task = options.getTask(taskId);
			if (task) await save(task);
			if (!disposed) options.onError(message);
		} finally {
			if (active.get(taskId) === token) active.delete(taskId);
			options.releaseRequests(taskId);
		}
	}

	function dispose() {
		disposed = true;
		pending.clear();
		options.cancelRequests([...active.keys()]);
		active.clear();
	}

	return { run, enqueue, withdraw, discardPending, dispose };
}
