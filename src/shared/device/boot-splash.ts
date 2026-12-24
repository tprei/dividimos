import launchScreens from "@/shared/device/boot-splash-screens.json";
import { INSTALL_THEME_COLOR, THEME_COLORS } from "@/shared/device/theme";

export const LAUNCH_IMAGES = launchScreens.map(({ width, height, scale }) => {
  const sharesWidth = launchScreens.some(
    (other) => other.width === width && other.scale === scale && other.height !== height,
  );
  const deviceHeight = sharesWidth ? ` and (device-height: ${height}px)` : "";
  return {
    url: `/images/launch/${width * scale}x${height * scale}.png`,
    media: `screen and (device-width: ${width}px)${deviceHeight} and (-webkit-device-pixel-ratio: ${scale}) and (orientation: portrait)`,
  };
});

export const SPLASH_SEEN_KEY = "splash-seen";

export const BOOT_SPLASH_ID = "boot-splash";

export const BOOT_SPLASH_START_SCRIPT = `(function(){try{var c=window.Capacitor,n=!!(c&&c.isNativePlatform&&c.isNativePlatform()),m=function(q){return window.matchMedia(q).matches};if(!n&&!m("(display-mode: standalone)")&&!m("(display-mode: fullscreen)"))return;if(sessionStorage.getItem("${SPLASH_SEEN_KEY}"))return;sessionStorage.setItem("${SPLASH_SEEN_KEY}","1");if(m("(prefers-reduced-motion: reduce)"))return;var r=document.documentElement;r.dataset.splash="";if(window.navigator.standalone===true&&window.innerWidth===window.screen.width)r.style.setProperty("--splash-screen-height",window.screen.height+"px");var t=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<t.length;i++)t[i].setAttribute("content","${INSTALL_THEME_COLOR}")}catch(e){}})();`;

export const BOOT_SPLASH_HANDOFF_SCRIPT = `(function(){var s=document.getElementById("${BOOT_SPLASH_ID}"),c=window.Capacitor;if(s)s.addEventListener("animationend",function(e){if(e.target!==s)return;var r=document.documentElement;delete r.dataset.splash;var t=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<t.length;i++)t[i].setAttribute("content",r.classList.contains("dark")?"${THEME_COLORS.dark}":"${THEME_COLORS.light}")});if(!c||!c.isNativePlatform||!c.isNativePlatform())return;var done=false,hide=function(){if(done)return;done=true;c.nativePromise("SplashScreen","hide",{fadeOutDuration:200}).catch(function(e){console.error("[splash] hide failed:",e)})},drawn=function(){requestAnimationFrame(function(){requestAnimationFrame(hide)});setTimeout(hide,1000)};if(document.documentElement.dataset.splash===undefined&&document.readyState==="loading")document.addEventListener("DOMContentLoaded",drawn,{once:true});else drawn()})();`;
