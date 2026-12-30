const INSTALLED_KEY = "dividimos.install.installed";

export const INSTALL_BOOT_SCRIPT = `(function(){
window.__pwaInstallPrompt=null;
try{window.__pwaInstalled=localStorage.getItem("${INSTALLED_KEY}")==="1"}catch(e){window.__pwaInstalled=false}
window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__pwaInstallPrompt=e;window.__pwaInstalled=false;try{localStorage.removeItem("${INSTALLED_KEY}")}catch(_){}});
window.addEventListener("appinstalled",function(){window.__pwaInstalled=true;window.__pwaInstallPrompt=null;try{localStorage.setItem("${INSTALLED_KEY}","1")}catch(_){}});
})();`;
