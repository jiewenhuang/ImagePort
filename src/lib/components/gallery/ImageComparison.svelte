<script module lang="ts">
	export interface ComparisonSource {
		label: string;
		images: string[];
		index: number;
	}
	export type ComparisonPair = [ComparisonSource, ComparisonSource];
</script>

<script lang="ts">
	import * as Dialog from '$lib/components/ui/dialog';
	import { Button } from '$lib/components/ui/button';
	import { Select } from '$lib/components/ui/select';

	let { pair, onClose }: { pair: ComparisonPair; onClose: () => void } = $props();
	let overlay = $state(false);
	let zoom = $state(1);
	let split = $state(50);
	let dividerDrag = $state(false);
	let x = $state(50);
	let y = $state(50);
	let indices = $state([0, 0]);
	$effect(() => {
		indices = pair.map((side) => side.index);
	});
	let drag: { startX: number; startY: number; x: number; y: number } | null = null;
	function pan(event: PointerEvent) {
		if (!drag || zoom <= 1) return;
		const viewport = event.currentTarget as HTMLElement;
		x = Math.max(
			0,
			Math.min(100, drag.x - ((event.clientX - drag.startX) * 100) / (viewport.clientWidth * (zoom - 1)))
		);
		y = Math.max(
			0,
			Math.min(100, drag.y - ((event.clientY - drag.startY) * 100) / (viewport.clientHeight * (zoom - 1)))
		);
	}
</script>

{#snippet frame(side: number)}
	<div
		role="img"
		aria-label={pair[side].label}
		class="relative h-full min-w-0 flex-1 touch-none overflow-hidden bg-neutral-900 select-none"
		style:cursor={zoom > 1 ? 'grab' : 'default'}
		onpointerdown={(event) => {
			if (zoom <= 1 || event.button !== 0) return;
			(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
			drag = { startX: event.clientX, startY: event.clientY, x, y };
		}}
		onpointermove={pan}
		onpointerup={() => (drag = null)}
		onpointercancel={() => (drag = null)}
	>
		<img
			src={pair[side].images[indices[side]]}
			alt={pair[side].label}
			draggable="false"
			class="pointer-events-none h-full w-full object-contain"
			style:transform={`scale(${zoom})`}
			style:transform-origin={`${x}% ${y}%`}
		/>
	</div>
{/snippet}

<Dialog.Root
	open={true}
	onOpenChange={(open) => {
		if (!open) onClose();
	}}
>
	<Dialog.Content class="flex max-h-[94dvh] flex-col gap-3 sm:max-w-5xl">
		<Dialog.Header><Dialog.Title>图片对比</Dialog.Title></Dialog.Header>
		<div class="flex flex-wrap items-center gap-2">
			<Button
				size="sm"
				variant={overlay ? 'outline' : 'secondary'}
				aria-pressed={!overlay}
				onclick={() => (overlay = false)}>并排</Button
			>
			<Button
				size="sm"
				variant={overlay ? 'secondary' : 'outline'}
				aria-pressed={overlay}
				onclick={() => (overlay = true)}>滑动对比</Button
			>
			<label class="ml-auto flex items-center gap-2 text-xs"
				>同步缩放
				<input type="range" min="1" max="4" step="0.25" bind:value={zoom} class="w-24" />{Math.round(zoom * 100)}%
			</label>
		</div>
		<div class="grid grid-cols-2 gap-2">
			{#each pair as side, i}
				<div class="min-w-0">
					<p class="truncate text-xs" title={side.label}>{side.label}</p>
					{#if side.images.length > 1}
						<Select aria-label={i === 0 ? '左侧图片' : '右侧图片'} class="mt-1 h-8 text-xs" bind:value={indices[i]}>
							{#each side.images as _, j}<option value={j}>第 {j + 1} 张</option>{/each}
						</Select>
					{/if}
				</div>
			{/each}
		</div>
		<div class="relative flex h-[50dvh] min-h-0 gap-px overflow-hidden rounded-lg border bg-neutral-700">
			{@render frame(0)}
			{#if overlay}
				<div class="absolute inset-0 flex" style:clip-path={`inset(0 0 0 ${split}%)`}>{@render frame(1)}</div>
				<div
					class="pointer-events-none absolute inset-y-0 border-l-2 border-white shadow"
					style:left={`${split}%`}
				></div>
				<div
					role="slider"
					aria-label="拖动图片分界线"
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={split}
					tabindex="0"
					class="absolute inset-y-0 flex w-7 -translate-x-1/2 touch-none cursor-ew-resize items-center justify-center focus-visible:outline-2 focus-visible:outline-white"
					style:left={`${split}%`}
					onpointerdown={(event) => {
						if (event.button !== 0) return;
						event.currentTarget.setPointerCapture(event.pointerId);
						dividerDrag = true;
					}}
					onpointermove={(event) => {
						if (!dividerDrag) return;
						const rect = event.currentTarget.parentElement!.getBoundingClientRect();
						split = Math.round(Math.max(0, Math.min(100, ((event.clientX - rect.left) * 100) / rect.width)));
					}}
					onpointerup={() => (dividerDrag = false)}
					onpointercancel={() => (dividerDrag = false)}
					onkeydown={(event) => {
						if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
							event.preventDefault();
							split = Math.max(0, Math.min(100, split + (event.key === 'ArrowRight' ? 1 : -1)));
						} else if (event.key === 'Home' || event.key === 'End') {
							event.preventDefault();
							split = event.key === 'Home' ? 0 : 100;
						}
					}}
				>
					<span
						aria-hidden="true"
						class="flex size-6 items-center justify-center rounded-full bg-white text-neutral-900 shadow">↔</span
					>
				</div>
			{:else}
				{@render frame(1)}
			{/if}
		</div>
		{#if overlay}
			<label class="flex items-center gap-3 text-xs"
				>对比分界<input class="flex-1" type="range" min="0" max="100" bind:value={split} /></label
			>
		{/if}
	</Dialog.Content>
</Dialog.Root>
