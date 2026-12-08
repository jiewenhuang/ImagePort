<script lang="ts">
	import { Layers, ListOrdered, SlidersHorizontal, Trash2 } from '@lucide/svelte';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Textarea } from '$lib/components/ui/textarea';
	import { GALLERY_TASK_CONCURRENCY } from '$lib/api/gallery-task-controller';
	import { buildPromptVariants, type PromptVariant } from '$lib/domain/prompt-template';
	import type { ApiProfile, GenerationPreset } from '$lib/domain/settings';
	import type { TaskParams, TaskRecord } from '$lib/domain/types';

	let {
		tasks,
		runningGalleryCount,
		prompt,
		profile,
		profiles,
		params,
		presets,
		onPresetsChange,
		onApply,
		onWithdraw,
		onOpenTask,
		onSubmitVariants,
		canBatch,
		blockReason,
		estimateRequests
	}: {
		tasks: TaskRecord[];
		runningGalleryCount: number;
		prompt: string;
		profile: ApiProfile;
		profiles: ApiProfile[];
		params: TaskParams;
		presets: GenerationPreset[];
		onPresetsChange: (presets: GenerationPreset[]) => void;
		onApply: (preset: GenerationPreset) => void;
		onWithdraw: (id: string) => void;
		onOpenTask: (task: TaskRecord) => void;
		onSubmitVariants: (variants: PromptVariant[]) => void;
		canBatch: boolean;
		blockReason: string;
		estimateRequests: (prompt: string) => number;
	} = $props();
	let panel = $state<'queue' | 'presets' | 'batch'>('queue');
	let open = $state(false);
	let name = $state('');
	let lines = $state('');
	let deleting = $state<string | null>(null);
	const labels = {
		queued: '等待发送',
		running: '处理中',
		done: '已完成',
		partial: '部分完成',
		error: '失败',
		canceled: '已撤回'
	};
	let gallery = $derived(tasks.filter((task) => task.sourceMode === 'gallery'));
	let waiting = $derived(gallery.filter((task) => task.status === 'queued').sort((a, b) => a.createdAt - b.createdAt));
	let waitingPosition = $derived(new Map(waiting.map((task, index) => [task.id, index + 1])));
	let queueRows = $derived([
		...gallery.filter((task) => task.status === 'running'),
		...waiting,
		...gallery.filter((task) => task.status !== 'running' && task.status !== 'queued')
	]);
	let variants = $derived(buildPromptVariants(prompt, lines));
	let estimate = $derived.by(() => {
		if (!open || panel !== 'batch' || !variants.length) return { count: 0, error: '' };
		try {
			return { count: estimateRequests(variants[0].prompt) * variants.length, error: '' };
		} catch (error) {
			return { count: 0, error: error instanceof Error ? error.message : String(error) };
		}
	});

	function show(next: typeof panel) {
		panel = next;
		deleting = null;
		open = true;
	}
	function savePreset() {
		if (!name.trim()) return;
		onPresetsChange([
			{
				id: crypto.randomUUID(),
				name: name.trim(),
				profileId: profile.id,
				model: profile.model,
				params: { ...params }
			},
			...presets
		]);
		name = '';
	}
	function submitBatch() {
		if (!canBatch || !variants.length || !estimate.count) return;
		onSubmitVariants(variants);
		lines = '';
		open = false;
	}
</script>

<Button type="button" variant="ghost" size="xs" onclick={() => show('queue')} aria-label="任务队列">
	<ListOrdered />任务队列{#if runningGalleryCount || waiting.length}<span role="status"
			>{runningGalleryCount} 生成中 · {waiting.length} 等待</span
		>{/if}
</Button>
<Button type="button" variant="ghost" size="xs" onclick={() => show('presets')}><SlidersHorizontal />参数预设</Button>
<Button type="button" variant="ghost" size="xs" onclick={() => show('batch')}><Layers />批量变体</Button>
<Dialog.Root bind:open>
	<Dialog.Content class="flex max-h-[85dvh] flex-col gap-4 sm:max-w-xl">
		<Dialog.Header>
			<Dialog.Title>{panel === 'queue' ? '任务队列' : panel === 'batch' ? '批量变体' : '参数预设'}</Dialog.Title>
			{#if panel === 'queue'}<Dialog.Description
					>最多同时执行 {GALLERY_TASK_CONCURRENCY} 个画廊任务，等待中的任务可以撤回。</Dialog.Description
				>{/if}
		</Dialog.Header>
		{#if panel === 'queue'}
			<div class="min-h-0 overflow-y-auto">
				{#each queueRows as task (task.id)}
					<div class="flex items-center gap-3 border-b py-2">
						<div class="min-w-0 flex-1">
							<p class="line-clamp-2 break-words">{task.prompt}</p>
							<p class="text-muted-foreground text-xs">
								{labels[task.status]}{#if task.status === 'queued'}
									· 第 {waitingPosition.get(task.id)} 位{/if} · {task.model}
							</p>
						</div>
						{#if task.status === 'queued'}
							<Button size="xs" variant="outline" onclick={() => onWithdraw(task.id)}>撤回</Button>
						{:else}
							<Button
								size="xs"
								variant="outline"
								onclick={() => {
									open = false;
									onOpenTask(task);
								}}>详情</Button
							>
						{/if}
					</div>
				{:else}
					<p class="text-muted-foreground py-4">还没有画廊任务</p>
				{/each}
			</div>
		{:else if panel === 'presets'}
			<p class="text-muted-foreground text-xs">
				{profile.name} · {profile.model} · {params.size} · {params.quality} · {params.output_format}
			</p>
			<form
				class="flex gap-2"
				onsubmit={(e) => {
					e.preventDefault();
					savePreset();
				}}
			>
				<Input aria-label="预设名称" placeholder="预设名称" bind:value={name} />
				<Button type="submit" disabled={!name.trim()}>保存当前参数</Button>
			</form>
			<ul class="min-h-0 divide-y overflow-y-auto">
				{#each presets as preset (preset.id)}
					{@const connection = profiles.find((item) => item.id === preset.profileId)}
					<li class="flex items-center gap-2 py-2">
						<div class="min-w-0 flex-1">
							<p class="truncate font-medium">{preset.name}</p>
							<p class="text-muted-foreground break-words text-xs">
								{connection?.name ?? '需要重新选择连接'} · {preset.model} · {preset.params.size} · {preset.params
									.quality} · {preset.params.output_format}
							</p>
							{#if !connection}
								<select
									aria-label={`为「${preset.name}」选择连接`}
									class="border-input mt-1 w-full rounded-md border p-1 text-xs"
									onchange={(event) => {
										const profileId = event.currentTarget.value;
										if (profiles.some((item) => item.id === profileId))
											onPresetsChange(presets.map((item) => (item.id === preset.id ? { ...item, profileId } : item)));
									}}
								>
									<option value="">选择连接</option>
									{#each profiles as candidate (candidate.id)}
										<option value={candidate.id}
											>{candidate.name} · {candidate.baseUrl} · {candidate.apiProtocol}</option
										>
									{/each}
								</select>
							{/if}
						</div>
						{#if deleting === preset.id}
							<Button size="xs" variant="ghost" onclick={() => (deleting = null)}>取消</Button>
							<Button
								size="xs"
								variant="destructive"
								onclick={() => {
									onPresetsChange(presets.filter((p) => p.id !== preset.id));
									deleting = null;
								}}>确认删除</Button
							>
						{:else}
							<Button
								size="xs"
								variant="outline"
								disabled={!connection}
								onclick={() => {
									onApply(preset);
									open = false;
								}}>套用</Button
							>
							<Button
								size="icon-xs"
								variant="ghost"
								aria-label={`删除预设「${preset.name}」`}
								onclick={() => (deleting = preset.id)}><Trash2 /></Button
							>
						{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<div class="grid min-h-0 gap-3 overflow-y-auto">
				<p class="text-muted-foreground whitespace-pre-wrap break-words text-sm">
					{prompt.trim() || '请先在画廊输入框填写主体提示词。'}
				</p>
				<label class="grid gap-1 font-medium"
					>变体描述（每行一个）
					<Textarea bind:value={lines} placeholder={'米白色背景\n深蓝色背景'} rows={3} />
				</label>
				{#if variants.length}
					<p class="font-medium">提交预览 · {variants.length} 个任务 · 预计 {estimate.count} 次生成请求</p>
					<ol class="list-decimal space-y-2 pl-5">
						{#each variants as variant}<li class="bg-muted rounded-md p-2 whitespace-pre-wrap break-words">
								{variant.prompt}
							</li>{/each}
					</ol>
				{/if}
			</div>
			{#if blockReason || estimate.error}<p role="status" class="text-destructive text-sm">
					{blockReason || estimate.error}
				</p>{/if}
			<Button disabled={!canBatch || !variants.length || !estimate.count} onclick={submitBatch}>提交变体</Button>
		{/if}
	</Dialog.Content>
</Dialog.Root>
