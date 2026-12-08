<script lang="ts">
	import { BookOpen, Pencil, Plus, Trash2 } from '@lucide/svelte';
	import { tick } from 'svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Textarea } from '$lib/components/ui/textarea';
	import { fillPromptTemplate, getPromptVariables } from '$lib/domain/prompt-template';
	import type { SavedPrompt } from '$lib/domain/settings';

	let {
		prompts,
		draft,
		onChange,
		onUse
	}: {
		prompts: SavedPrompt[];
		draft: string;
		onChange: (prompts: SavedPrompt[]) => void;
		onUse: (text: string) => void;
	} = $props();

	let open = $state(false);
	let editing = $state(false);
	let editingId = $state<string | null>(null);
	let name = $state('');
	let text = $state('');
	let deletingId = $state<string | null>(null);
	let nameInput = $state<HTMLInputElement | null>(null);

	let template = $state<SavedPrompt | null>(null);
	let variables = $derived(getPromptVariables(template?.text ?? ''));
	let values = $state<string[]>([]);

	function choose(item: SavedPrompt) {
		if (getPromptVariables(item.text).length) {
			template = item;
			values = getPromptVariables(item.text).map(() => '');
			return;
		}
		onUse(item.text);
		open = false;
	}

	function applyTemplate() {
		if (!template || values.some((value) => !value.trim())) return;
		onUse(fillPromptTemplate(template.text, new Map(variables.map((key, index) => [key, values[index]]))));
		open = false;
	}

	async function edit(item?: SavedPrompt) {
		editingId = item?.id ?? null;
		text = item?.text ?? draft.trim();
		name = item?.name ?? text.split('\n')[0].slice(0, 32);
		deletingId = null;
		editing = true;
		await tick();
		nameInput?.select();
	}

	function save() {
		if (!name.trim() || !text.trim()) return;
		const item = { id: editingId ?? crypto.randomUUID(), name: name.trim(), text: text.trim() };
		onChange(editingId ? prompts.map((prompt) => (prompt.id === editingId ? item : prompt)) : [item, ...prompts]);
		editing = false;
	}
</script>

<Dialog.Root
	bind:open
	onOpenChange={(next) => {
		if (next) {
			template = null;
			editing = false;
			deletingId = null;
		}
	}}
>
	<Dialog.Trigger>
		{#snippet child({ props })}
			<Button {...props} type="button" variant="ghost" size="xs" class="shrink-0">
				<BookOpen class="size-3.5" />常用提示词
			</Button>
		{/snippet}
	</Dialog.Trigger>
	<Dialog.Content class="flex max-h-[85dvh] flex-col gap-4 sm:max-w-lg">
		<Dialog.Header>
			<Dialog.Title
				>{template ? template.name : editing ? (editingId ? '编辑提示词' : '新建提示词') : '常用提示词'}</Dialog.Title
			>
		</Dialog.Header>
		{#if template}
			<form
				class="grid gap-3 overflow-y-auto"
				onsubmit={(event) => {
					event.preventDefault();
					applyTemplate();
				}}
			>
				{#each variables as key, index (key)}
					<label class="grid gap-1 text-sm">{key}<Input bind:value={values[index]} required /></label>
				{/each}
				<p class="bg-muted whitespace-pre-wrap break-words rounded-md p-3 text-sm">
					{fillPromptTemplate(template.text, new Map(variables.map((key, index) => [key, values[index]])))}
				</p>
				<div class="flex justify-end gap-2">
					<Button type="button" variant="outline" onclick={() => (template = null)}>返回</Button>
					<Button type="submit" disabled={values.some((value) => !value.trim())}
						>{draft.trim() ? '追加到输入框' : '填入输入框'}</Button
					>
				</div>
			</form>
		{:else if editing}
			<form
				class="flex min-h-0 flex-col gap-4 overflow-y-auto"
				onsubmit={(event) => {
					event.preventDefault();
					save();
				}}
			>
				<label class="grid gap-1.5 text-sm font-medium">
					名称
					<Input bind:ref={nameInput} bind:value={name} placeholder="例如：产品摄影" required />
				</label>
				<label class="grid gap-1.5 text-sm font-medium">
					提示词内容
					<Textarea
						bind:value={text}
						placeholder={'例如：为 {{商品}} 拍一张 {{背景}} 背景的产品照'}
						rows={5}
						class="resize-y font-normal"
						required
					/>
				</label>
				<p class="text-muted-foreground text-xs">用 <code>{'{{变量名}}'}</code> 标出每次使用时需要填写的内容。</p>
				<div class="flex justify-end gap-2">
					<Button type="button" variant="outline" onclick={() => (editing = false)}>取消</Button>
					<Button type="submit" disabled={!name.trim() || !text.trim()}>保存</Button>
				</div>
			</form>
		{:else}
			{#if prompts.length}
				<ul class="min-h-0 divide-y overflow-y-auto">
					{#each prompts as item (item.id)}
						<li class="flex items-center gap-1 py-2">
							<div class="min-w-0 flex-1">
								<p class="truncate font-medium">{item.name}</p>
								<p class="text-muted-foreground mt-1 line-clamp-2 whitespace-pre-wrap break-words text-xs">
									{item.text}
								</p>
							</div>
							{#if deletingId === item.id}
								<Button size="xs" variant="ghost" onclick={() => (deletingId = null)}>取消</Button>
								<Button
									size="xs"
									variant="destructive"
									onclick={() => {
										onChange(prompts.filter((prompt) => prompt.id !== item.id));
										deletingId = null;
									}}>确认删除</Button
								>
							{:else}
								<Button size="sm" variant="outline" onclick={() => choose(item)}>
									{draft.trim() ? '追加' : '使用'}
								</Button>
								<Button size="icon-sm" variant="ghost" aria-label={`编辑「${item.name}」`} onclick={() => edit(item)}>
									<Pencil />
								</Button>
								<Button
									size="icon-sm"
									variant="ghost"
									aria-label={`删除「${item.name}」`}
									onclick={() => (deletingId = item.id)}
								>
									<Trash2 />
								</Button>
							{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-muted-foreground rounded-lg border border-dashed p-5 text-center text-sm">还没有常用提示词</p>
			{/if}
			<div class="flex justify-end">
				<Button size="sm" onclick={() => edit()}><Plus />{draft.trim() ? '保存当前提示词' : '新建提示词'}</Button>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
