export const SPLASH_SEEN_KEY = "splash-seen";

export const BOOT_SPLASH_ID = "boot-splash";

export const BOOT_SPLASH_START_SCRIPT = `(function(){try{var c=window.Capacitor,n=!!(c&&c.isNativePlatform&&c.isNativePlatform()),m=function(q){return window.matchMedia(q).matches};if(!n&&!m("(display-mode: standalone)")&&!m("(display-mode: fullscreen)"))return;if(sessionStorage.getItem("${SPLASH_SEEN_KEY}"))return;sessionStorage.setItem("${SPLASH_SEEN_KEY}","1");if(!m("(prefers-reduced-motion: reduce)"))document.documentElement.dataset.splash=""}catch(e){}})();`;

export const BOOT_SPLASH_HANDOFF_SCRIPT = `(function(){var s=document.getElementById("${BOOT_SPLASH_ID}"),c=window.Capacitor;if(s)s.addEventListener("animationend",function(e){if(e.target===s)delete document.documentElement.dataset.splash});if(c&&c.isNativePlatform&&c.isNativePlatform())c.nativePromise("SplashScreen","hide",{fadeOutDuration:200}).catch(function(e){console.error("[splash] hide failed:",e)})})();`;
