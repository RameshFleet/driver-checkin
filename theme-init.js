/* Apply only the saved color preference before the page is painted. */
(()=>{try{const saved=localStorage.getItem("fo_theme")||localStorage.getItem("fo_theme_v1");document.documentElement.dataset.theme=saved==="dark"||saved==="light"?saved:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}catch{}})();
