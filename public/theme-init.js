(function () {
  try {
    var saved = localStorage.getItem('shepherddesk-theme');
    if (saved === 'dark') {
      document.documentElement.classList.add('dark');
    }
  } catch (e) {}
})();
