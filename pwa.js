/* =========================================================================
   High School Memories - PWA Client Controller
   Handles Service Worker registration, install prompts, and connection state.
   ========================================================================= */

(function () {
    'use strict';

    let deferredPrompt = null;
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches ||
                         window.navigator.standalone === true;

    // Detect iOS devices
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;

    /* -------------------------------------------------------------------------
       1. Service Worker Registration
       ------------------------------------------------------------------------- */
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            // Register sw.js with relative scope to support GitHub Pages and root hosting
            navigator.serviceWorker.register('sw.js', { scope: './' })
                .then((reg) => {
                    console.log('[PWA] Service Worker registered. Scope:', reg.scope);

                    // Check for updates
                    reg.addEventListener('updatefound', () => {
                        const installingWorker = reg.installing;
                        if (installingWorker) {
                            installingWorker.addEventListener('statechange', () => {
                                if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
                                    console.log('[PWA] New version available. Refreshing content.');
                                }
                            });
                        }
                    });
                })
                .catch((err) => {
                    console.error('[PWA] Service Worker registration failed:', err);
                });
        });
    }

    /* -------------------------------------------------------------------------
       2. Install Prompt Management
       ------------------------------------------------------------------------- */
    function setupInstallUI() {
        const installBtn = document.getElementById('pwaInstallBtn');
        const installContainer = document.getElementById('pwaInstallItem');
        if (!installBtn) return;

        function setInstallVisibility(visible) {
            installBtn.style.display = visible ? 'flex' : 'none';
            if (installContainer) {
                installContainer.style.display = visible ? 'block' : 'none';
            }
        }

        // If app is already installed in standalone mode, keep button hidden
        if (isStandalone) {
            setInstallVisibility(false);
            return;
        }

        // On Chrome/Edge/Android, wait for beforeinstallprompt
        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            deferredPrompt = e;
            setInstallVisibility(true);
        });

        // On iOS devices, offer manual installation guide
        if (isIOS && !isStandalone) {
            setInstallVisibility(true);
        }

        installBtn.addEventListener('click', async (e) => {
            e.preventDefault();

            if (deferredPrompt) {
                // Show native install prompt
                deferredPrompt.prompt();
                const choiceResult = await deferredPrompt.userChoice;
                if (choiceResult.outcome === 'accepted') {
                    console.log('[PWA] User accepted installation prompt');
                } else {
                    console.log('[PWA] User dismissed installation prompt');
                }
                deferredPrompt = null;
                setInstallVisibility(false);
            } else if (isIOS) {
                // Show iOS guide modal
                showIOSModal();
            } else {
                showToast('To install, use your browser menu and choose "Install" or "Add to Home Screen".');
            }
        });

        // Hide button upon successful installation
        window.addEventListener('appinstalled', () => {
            deferredPrompt = null;
            setInstallVisibility(false);
            showToast('High School Memories was successfully installed!');
            console.log('[PWA] Application successfully installed.');
        });
    }

    /* -------------------------------------------------------------------------
       3. iOS Installation Guide Modal
       ------------------------------------------------------------------------- */
    function showIOSModal() {
        let modal = document.getElementById('pwaIOSModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'pwaIOSModal';
            modal.className = 'pwa-modal-backdrop';
            modal.innerHTML = `
                <div class="pwa-modal" role="dialog" aria-modal="true" aria-labelledby="pwaModalTitle">
                    <h3 id="pwaModalTitle">Install on your iPhone/iPad</h3>
                    <p>Install High School Memories to your home screen for quick access and offline browsing:</p>
                    <ol>
                        <li>Tap the <strong>Share</strong> button at the bottom of Safari (<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align: middle;"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>).</li>
                        <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                        <li>Tap <strong>Add</strong> in the top right corner.</li>
                    </ol>
                    <button type="button" class="pwa-modal-close" id="pwaCloseIOSModal">Got it</button>
                </div>
            `;
            document.body.appendChild(modal);

            document.getElementById('pwaCloseIOSModal').addEventListener('click', () => {
                modal.classList.remove('open');
            });

            modal.addEventListener('click', (ev) => {
                if (ev.target === modal) {
                    modal.classList.remove('open');
                }
            });
        }
        modal.classList.add('open');
    }

    /* -------------------------------------------------------------------------
       4. Online / Offline Toast Notifications
       ------------------------------------------------------------------------- */
    let toastTimeout = null;

    function showToast(message, type = 'info') {
        let toast = document.getElementById('pwaToast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'pwaToast';
            toast.className = 'pwa-toast';
            toast.setAttribute('role', 'status');
            toast.setAttribute('aria-live', 'polite');
            document.body.appendChild(toast);
        }

        const dotClass = type === 'offline' ? 'offline' : 'online';
        toast.innerHTML = `
            <span class="pwa-toast-dot ${dotClass}"></span>
            <span>${message}</span>
        `;

        toast.classList.add('visible');

        if (toastTimeout) clearTimeout(toastTimeout);
        toastTimeout = setTimeout(() => {
            toast.classList.remove('visible');
        }, 3600);
    }

    window.addEventListener('online', () => {
        showToast('Back online. Content is up to date.', 'online');
    });

    window.addEventListener('offline', () => {
        showToast('You are offline. Cached memories remain available.', 'offline');
    });

    /* -------------------------------------------------------------------------
       Initialization
       ------------------------------------------------------------------------- */
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupInstallUI);
    } else {
        setupInstallUI();
    }
})();
