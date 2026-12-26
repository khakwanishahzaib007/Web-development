// Runs before first paint so a saved dark theme does not flash light.
try {
  if (localStorage.getItem('clinicos.theme') === 'dark') document.documentElement.dataset.theme = 'dark';
} catch { /* storage unavailable: stay light */ }
