// Apply the saved or OS theme before first paint, so there's no flash. A file (not inline) so the CSP needs no
// exception for it.
(function () {
	try {
		var t = localStorage.getItem('lens:theme');
		if (t !== 'yaci' && t !== 'yaci-dark') {
			t = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'yaci-dark' : 'yaci';
		}
		document.documentElement.setAttribute('data-theme', t);
	} catch (e) {}
})();
