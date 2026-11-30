<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';

	/* The experimental transaction graph grew into Follow the money (#/flow); old links land there. */
	$effect(() => {
		const h = (page.params.hash ?? '').split('?')[0].toLowerCase();
		goto(`#/flow/${h}`, { replaceState: true });
	});
</script>
