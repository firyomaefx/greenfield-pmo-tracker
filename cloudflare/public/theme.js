// Use the secure address. Local previews stay on http.
if (location.protocol === "http:" && location.hostname.endsWith(".duitpoket.fun")) {
	location.protocol = "https:";
}

try {
	const theme = localStorage.getItem("theme");
	if (theme === "dark" || theme === "light") {
		document.documentElement.dataset.theme = theme;
	}
} catch {
	// Storage is blocked. The page then follows the system setting.
}
