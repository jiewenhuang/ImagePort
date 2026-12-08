import { describe, expect, test } from 'bun:test';
import { DEFAULT_SETTINGS } from '$lib/domain/settings';
import { DEFAULT_PARAMS, type TaskRecord } from '$lib/domain/types';
import { createRunningTask } from '$lib/domain/task-factory';
import { summarizeImageRequestGroup } from './image-request-group';
import { createGalleryTaskController, type GalleryTaskInput } from './gallery-task-controller';

const input: GalleryTaskInput = {
	taskId: 'task',
	settings: DEFAULT_SETTINGS,
	profile: DEFAULT_SETTINGS.profiles[0],
	prompt: 'fixture',
	params: { ...DEFAULT_PARAMS },
	inputImages: [],
	mask: null
};

function fixture(
	runRequest: Parameters<typeof createGalleryTaskController>[0]['runRequest'],
	persist: () => Promise<boolean> = async () => true
) {
	let task: TaskRecord | undefined = createRunningTask({
		taskId: input.taskId,
		taskPrompt: input.prompt,
		taskParams: input.params,
		taskInputImages: [],
		taskMask: null,
		sourceMode: 'gallery',
		profile: input.profile
	});
	let saves = 0;
	let notifications = 0;
	let releases = 0;
	const canceled: string[][] = [];
	const saveErrors: string[] = [];
	const controller = createGalleryTaskController({
		getTask: () => task,
		updateTask: (_id, update) => {
			if (task) task = update(task);
		},
		persistTask: async () => {
			saves++;
			return persist();
		},
		persistPartial: () => undefined,
		runRequest,
		createRequestId: () => 'request',
		releaseRequests: () => {
			releases++;
		},
		cancelRequests: (ids) => canceled.push(ids),
		onComplete: () => {
			notifications++;
		},
		onError: () => {
			notifications++;
		},
		onSaveError: (_id, message) => saveErrors.push(message)
	});
	return {
		controller,
		getTask: () => task,
		removeTask: () => {
			task = undefined;
		},
		getCounts: () => ({ saves, notifications, releases }),
		canceled,
		saveErrors
	};
}

describe('gallery task lifecycle', () => {
	test('keeps generated images without completion notifications when saving fails', async () => {
		const harness = fixture(
			async () => summarizeImageRequestGroup([{ status: 'fulfilled', value: { images: ['original'] } }]),
			async () => false
		);
		await harness.controller.run(input);
		expect(harness.getTask()?.status).toBe('done');
		expect(harness.getTask()?.images).toEqual(['original']);
		expect(harness.getCounts()).toEqual({ saves: 1, notifications: 0, releases: 1 });
	});

	test('reports thrown save errors separately from generation and still releases requests', async () => {
		const harness = fixture(
			async () => summarizeImageRequestGroup([{ status: 'fulfilled', value: { images: ['original'] } }]),
			async () => {
				throw new Error('disk full');
			}
		);
		await harness.controller.run(input);
		expect(harness.getTask()?.status).toBe('done');
		expect(harness.getTask()?.error).toBe(null);
		expect(harness.saveErrors).toEqual(['disk full']);
		expect(harness.getCounts()).toEqual({ saves: 1, notifications: 0, releases: 1 });
	});
	test('coalesces duplicate starts and saves a completed task once', async () => {
		let finish!: (value: ReturnType<typeof summarizeImageRequestGroup>) => void;
		let starts = 0;
		const harness = fixture(async (request) => {
			starts++;
			request.onPartialImages('task', ['preview']);
			return new Promise((resolve) => {
				finish = resolve;
			});
		});
		const running = harness.controller.run(input);
		await harness.controller.run(input);
		expect(starts).toBe(1);
		expect(harness.getTask()?.streamPartialImageIds).toEqual(['preview']);
		finish(summarizeImageRequestGroup([{ status: 'fulfilled', value: { images: ['original'] } }]));
		await running;
		expect(harness.getTask()?.status).toBe('done');
		expect(harness.getTask()?.images).toEqual(['original']);
		expect(harness.getCounts()).toEqual({ saves: 1, notifications: 1, releases: 1 });
	});

	test('ignores partial and final responses after a task is deleted', async () => {
		let finish!: () => void;
		const harness = fixture(async (request) => {
			await new Promise<void>((resolve) => {
				finish = resolve;
			});
			request.onPartialImages('task', ['late-preview']);
			return summarizeImageRequestGroup([{ status: 'fulfilled', value: { images: ['late-original'] } }]);
		});
		const running = harness.controller.run(input);
		harness.removeTask();
		finish();
		await running;
		expect(harness.getTask()).toBe(undefined);
		expect(harness.getCounts()).toEqual({ saves: 0, notifications: 0, releases: 1 });
	});

	test('cancels requests on disposal and ignores late errors', async () => {
		let finish!: () => void;
		const harness = fixture(async (request) => {
			await new Promise<void>((resolve) => {
				finish = resolve;
			});
			expect(request.isCanceled?.()).toBe(true);
			request.onPartialImages('task', ['late-preview']);
			throw new Error('late error');
		});
		const running = harness.controller.run(input);
		harness.controller.dispose();
		finish();
		await running;
		expect(harness.canceled).toEqual([['task']]);
		expect(harness.getTask()?.streamPartialImageIds).toEqual([]);
		expect(harness.getCounts()).toEqual({ saves: 0, notifications: 0, releases: 1 });
	});
});

test('dispatches saved tasks in FIFO order with two slots and never sends a withdrawn task', async () => {
	const tasks = new Map<string, TaskRecord>();
	const starts: string[] = [];
	const saved = new Map<string, () => void>();
	const finish = new Map<string, () => void>();
	const runningWrite = Promise.withResolvers<boolean>();
	const reachedRunning = Promise.withResolvers<void>();
	const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
	const controller = createGalleryTaskController({
		getTask: (id) => tasks.get(id),
		updateTask: (id, update) => {
			tasks.set(id, update(tasks.get(id)!));
		},
		persistTask: async (task) => {
			if (task.status === 'queued') await new Promise<void>((resolve) => saved.set(task.id, resolve));
			if (task.status === 'running' && task.id === 'a') {
				reachedRunning.resolve();
				return runningWrite.promise;
			}
			if (task.status === 'running' && task.id === 'e') return false;
			return true;
		},
		runRequest: async ({ taskId }) => {
			starts.push(taskId);
			await new Promise<void>((resolve) => finish.set(taskId, resolve));
			return summarizeImageRequestGroup([{ status: 'fulfilled', value: { images: ['result'] } }]);
		},
		createRequestId: (id) => id,
		persistPartial() {},
		releaseRequests() {},
		cancelRequests() {},
		onComplete() {},
		onError() {},
		onSaveError() {}
	});
	const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
	const enqueues = ids.map((id) => {
		tasks.set(id, {
			...createRunningTask({
				taskId: id,
				taskPrompt: id,
				taskParams: input.params,
				taskInputImages: [],
				taskMask: null,
				sourceMode: 'gallery',
				profile: input.profile
			}),
			status: 'queued'
		});
		return controller.enqueue({ ...input, taskId: id });
	});
	for (const id of ids.slice(1)) saved.get(id)!();
	await Promise.all(enqueues.slice(1));
	expect(starts).toEqual([]);
	saved.get('a')!();
	await enqueues[0];
	await reachedRunning.promise;
	expect(starts).toEqual([]);
	runningWrite.resolve(true);
	await tick();
	expect(starts).toEqual(['a', 'b']);
	controller.withdraw('c');
	expect(tasks.get('c')?.status).toBe('canceled');
	finish.get('a')!();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(starts).toEqual(['a', 'b', 'd']);
	finish.get('b')!();
	finish.get('d')!();
	await tick();
	expect(tasks.get('e')?.error?.includes('未发送')).toBe(true);
	expect(starts).toEqual(['a', 'b', 'd', 'f']);
	finish.get('f')!();
	await tick();
});
