/* =========================================================================
   High School Memories - Photo Submission Portal Client Logic
   File: upload.js
   Architecture:
     - Form validation & accessible error reporting
     - Dynamic drag-and-drop file ingestion & real-time thumbnail previews
     - Client-side canvas image resizing / compression (prevents GAS payload limits)
     - Asynchronous Google Apps Script integration with Google Drive
     - Resilient error handling, retry state, and submission receipt generation
   ========================================================================= */

(function () {
    'use strict';

    /* =========================================================================
       1. PORTAL CONFIGURATION
       ========================================================================= */
    const CONFIG = {
        /**
         * Replace with your deployed Google Apps Script Web App URL:
         * Example: 'https://script.google.com/macros/s/AKfycbx.../exec'
         */
        APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbz_REPLACE_WITH_YOUR_DEPLOYED_WEB_APP_URL/exec',

        MAX_FILES: 15,
        MAX_RAW_FILE_SIZE_BYTES: 15 * 1024 * 1024, // 15MB limit per file before compression
        MAX_IMAGE_DIMENSION: 2400, // Max width/height in px for optimization
        IMAGE_QUALITY: 0.86, // JPEG compression quality factor (0 to 1)
        ALLOWED_MIME_TYPES: [
            'image/jpeg',
            'image/png',
            'image/webp',
            'image/heic',
            'image/heif'
        ]
    };

    /* =========================================================================
       2. STATE & DOM REFERENCES
       ========================================================================= */
    const state = {
        files: [], // Array of { id, file, name, size, type, dataUrl, compressedBase64, isCompressing }
        isSubmitting: false,
        lastPayload: null
    };

    // DOM Elements
    const form = document.getElementById('photoSubmissionForm');
    const formCard = document.getElementById('formCard');
    const progressCard = document.getElementById('progressCard');
    const successCard = document.getElementById('successCard');
    const errorCard = document.getElementById('errorCard');

    // Inputs
    const fullNameInput = document.getElementById('fullName');
    const emailInput = document.getElementById('email');
    const mobileNumberInput = document.getElementById('mobileNumber');
    const prefExistingRadio = document.getElementById('prefExisting');
    const prefNewRadio = document.getElementById('prefNew');
    const galleryNameInput = document.getElementById('galleryName');
    const galleryNameCount = document.getElementById('galleryNameCount');
    const galleryNameHint = document.getElementById('galleryNameHint');
    const preferenceHint = document.getElementById('preferenceHint');
    const quickChipsContainer = document.getElementById('quickChipsContainer');
    const storyNotesInput = document.getElementById('storyNotes');
    const termsConsent = document.getElementById('termsConsent');
    const websiteHp = document.getElementById('website_hp');

    // Errors
    const fullNameError = document.getElementById('fullNameError');
    const emailError = document.getElementById('emailError');
    const mobileError = document.getElementById('mobileError');
    const galleryNameError = document.getElementById('galleryNameError');
    const filesError = document.getElementById('filesError');
    const consentError = document.getElementById('consentError');
    const errorMessageText = document.getElementById('errorMessageText');

    // Dropzone & Queue
    const dropZone = document.getElementById('dropZone');
    const fileInput = document.getElementById('fileInput');
    const previewGrid = document.getElementById('previewGrid');
    const queueToolbar = document.getElementById('queueToolbar');
    const queueCount = document.getElementById('queueCount');
    const queueSize = document.getElementById('queueSize');
    const addMoreBtn = document.getElementById('addMoreBtn');
    const clearAllBtn = document.getElementById('clearAllBtn');

    // Buttons & Loaders
    const submitBtn = document.getElementById('submitBtn');
    const submitBtnText = document.getElementById('submitBtnText');
    const buttonLoader = document.getElementById('buttonLoader');
    const buttonLoaderText = document.getElementById('buttonLoaderText');
    const submitAnotherBtn = document.getElementById('submitAnotherBtn');
    const returnToFormBtn = document.getElementById('returnToFormBtn');
    const retrySubmitBtn = document.getElementById('retrySubmitBtn');

    // Progress Elements
    const progressBarFill = document.getElementById('progressBarFill');
    const progressStepText = document.getElementById('progressStepText');
    const progressPercentText = document.getElementById('progressPercentText');
    const stageValidating = document.getElementById('stageValidating');
    const stageCompressing = document.getElementById('stageCompressing');
    const stageUploading = document.getElementById('stageUploading');
    const stageFinalizing = document.getElementById('stageFinalizing');

    // Receipt Elements
    const receiptId = document.getElementById('receiptId');
    const receiptName = document.getElementById('receiptName');
    const receiptEmail = document.getElementById('receiptEmail');
    const receiptMobileRow = document.getElementById('receiptMobileRow');
    const receiptMobile = document.getElementById('receiptMobile');
    const receiptGallery = document.getElementById('receiptGallery');
    const receiptPhotoCount = document.getElementById('receiptPhotoCount');
    const receiptTimestamp = document.getElementById('receiptTimestamp');

    /* =========================================================================
       3. UTILITIES & FORMATTERS
       ========================================================================= */
    function formatBytes(bytes, decimals = 1) {
        if (!bytes || bytes === 0) return '0 B';
        const k = 1024;
        const dm = decimals < 0 ? 0 : decimals;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
    }

    function generateSubmissionId() {
        const rand = Math.floor(100000 + Math.random() * 900000);
        return `HSM-${new Date().getFullYear()}-${rand}`;
    }

    function isValidEmail(email) {
        const re = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;
        return re.test(String(email).toLowerCase());
    }

    function isValidPhone(phone) {
        if (!phone) return true; // Optional field
        const clean = phone.replace(/[\s\-\(\)\+]/g, '');
        return /^\d{7,15}$/.test(clean);
    }

    function setFieldError(fieldElement, errorElement, message) {
        const wrapper = fieldElement.closest('.input-wrapper');
        if (message) {
            errorElement.textContent = message;
            if (wrapper) wrapper.classList.add('is-invalid');
            fieldElement.setAttribute('aria-invalid', 'true');
        } else {
            errorElement.textContent = '';
            if (wrapper) wrapper.classList.remove('is-invalid');
            fieldElement.removeAttribute('aria-invalid');
        }
    }

    /* =========================================================================
       4. GALLERY PREFERENCE & INTERACTION
       ========================================================================= */
    function updateGalleryPreferenceUI() {
        const isExisting = prefExistingRadio.checked;

        if (isExisting) {
            galleryNameInput.placeholder = 'e.g. JBNSTS Science Seminar';
            galleryNameHint.textContent = 'Select an existing album from the list or type its name.';
            preferenceHint.textContent = 'Add your photos to an already published or known album.';
            if (quickChipsContainer) quickChipsContainer.style.display = 'flex';
        } else {
            galleryNameInput.placeholder = 'e.g. Annual Sports Day 2025, Winter Picnic';
            galleryNameHint.textContent = 'Enter a clear title for this new collection to be created in Google Drive.';
            preferenceHint.textContent = 'A new dedicated folder will be created in Google Drive for this collection.';
            if (quickChipsContainer) quickChipsContainer.style.display = 'none';
        }

        // Re-validate gallery name if user has already typed something
        if (galleryNameInput.value.trim()) {
            setFieldError(galleryNameInput, galleryNameError, '');
        }
    }

    // Radio change listeners
    prefExistingRadio.addEventListener('change', updateGalleryPreferenceUI);
    prefNewRadio.addEventListener('change', updateGalleryPreferenceUI);

    // Character counter for Gallery Name
    galleryNameInput.addEventListener('input', () => {
        const length = galleryNameInput.value.length;
        galleryNameCount.textContent = `${length}/100`;
        if (galleryNameInput.value.trim()) {
            setFieldError(galleryNameInput, galleryNameError, '');
        }
    });

    // Quick chips click handling
    document.querySelectorAll('.chip-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const gallery = btn.getAttribute('data-gallery');
            if (gallery) {
                prefExistingRadio.checked = true;
                updateGalleryPreferenceUI();
                galleryNameInput.value = gallery;
                galleryNameCount.textContent = `${gallery.length}/100`;
                setFieldError(galleryNameInput, galleryNameError, '');
                galleryNameInput.focus();
            }
        });
    });

    // Real-time input clearing on valid input
    fullNameInput.addEventListener('input', () => {
        if (fullNameInput.value.trim().length >= 2) {
            setFieldError(fullNameInput, fullNameError, '');
        }
    });

    emailInput.addEventListener('input', () => {
        if (isValidEmail(emailInput.value.trim())) {
            setFieldError(emailInput, emailError, '');
        }
    });

    if (mobileNumberInput) {
        mobileNumberInput.addEventListener('input', () => {
            const val = mobileNumberInput.value.trim();
            if (!val || isValidPhone(val)) {
                setFieldError(mobileNumberInput, mobileError, '');
            }
        });
    }

    termsConsent.addEventListener('change', () => {
        if (termsConsent.checked) {
            consentError.textContent = '';
        }
    });

    /* =========================================================================
       5. DRAG & DROP AND FILE MANAGEMENT
       ========================================================================= */
    // Open file dialog on dropzone click or keyboard trigger
    dropZone.addEventListener('click', () => fileInput.click());
    dropZone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInput.click();
        }
    });

    addMoreBtn.addEventListener('click', () => fileInput.click());

    // Drag-over styling
    ['dragenter', 'dragover'].forEach(eventName => {
        dropZone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropZone.classList.add('drag-active');
        }, false);
    });

    ['dragleave', 'dragend', 'drop'].forEach(eventName => {
        dropZone.addEventListener(eventName, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropZone.classList.remove('drag-active');
        }, false);
    });

    // Drop handler
    dropZone.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        if (dt && dt.files && dt.files.length > 0) {
            handleSelectedFiles(Array.from(dt.files));
        }
    });

    // Standard file input change
    fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files.length > 0) {
            handleSelectedFiles(Array.from(fileInput.files));
            fileInput.value = ''; // Reset input to allow re-selecting same file if desired
        }
    });

    // Clear all files
    clearAllBtn.addEventListener('click', () => {
        state.files = [];
        renderPreviews();
        updateQueueStats();
        filesError.textContent = '';
    });

    /**
     * Ingest and validate incoming files
     */
    function handleSelectedFiles(incomingFiles) {
        filesError.textContent = '';
        let rejectedCount = 0;
        let oversizeCount = 0;
        let duplicateCount = 0;

        incomingFiles.forEach(file => {
            // Check quota
            if (state.files.length >= CONFIG.MAX_FILES) {
                return;
            }

            // MIME check
            const isImage = file.type ? file.type.startsWith('image/') : /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name);
            if (!isImage) {
                rejectedCount++;
                return;
            }

            // Size check (raw threshold)
            if (file.size > CONFIG.MAX_RAW_FILE_SIZE_BYTES) {
                oversizeCount++;
                return;
            }

            // Duplicate check (by name and size)
            const isDuplicate = state.files.some(f => f.name === file.name && f.size === file.size);
            if (isDuplicate) {
                duplicateCount++;
                return;
            }

            const fileItem = {
                id: 'file-' + Date.now() + '-' + Math.random().toString(36).substr(2, 6),
                file: file,
                name: file.name,
                size: file.size,
                type: file.type || 'image/jpeg',
                dataUrl: null,
                compressedBase64: null,
                isOptimized: false
            };

            state.files.push(fileItem);

            // Read file into preview dataUrl
            const reader = new FileReader();
            reader.onload = (e) => {
                fileItem.dataUrl = e.target.result;
                renderSinglePreviewCard(fileItem);
            };
            reader.readAsDataURL(file);
        });

        // Inform user if some files were excluded
        const warnings = [];
        if (state.files.length >= CONFIG.MAX_FILES && incomingFiles.length > (CONFIG.MAX_FILES - state.files.length)) {
            warnings.push(`Batch limit is ${CONFIG.MAX_FILES} photos.`);
        }
        if (rejectedCount > 0) {
            warnings.push(`${rejectedCount} non-image file(s) ignored.`);
        }
        if (oversizeCount > 0) {
            warnings.push(`${oversizeCount} file(s) exceeded the ${formatBytes(CONFIG.MAX_RAW_FILE_SIZE_BYTES)} limit.`);
        }
        if (duplicateCount > 0) {
            warnings.push(`${duplicateCount} duplicate file(s) skipped.`);
        }

        if (warnings.length > 0) {
            filesError.textContent = warnings.join(' ');
        }

        updateQueueStats();
    }

    /**
     * Update queue toolbar with count and size
     */
    function updateQueueStats() {
        const count = state.files.length;
        if (count === 0) {
            queueToolbar.style.display = 'none';
            previewGrid.innerHTML = '';
            submitBtnText.textContent = 'Submit Photographs';
            return;
        }

        queueToolbar.style.display = 'flex';
        const totalBytes = state.files.reduce((sum, item) => sum + item.size, 0);
        queueCount.textContent = `${count} ${count === 1 ? 'photograph' : 'photographs'} selected`;
        queueSize.textContent = `(${formatBytes(totalBytes)} total)`;
        submitBtnText.textContent = `Submit ${count} ${count === 1 ? 'Photograph' : 'Photographs'}`;
    }

    /**
     * Render a single preview card into the grid
     */
    function renderSinglePreviewCard(fileItem) {
        // If element already exists, update src
        let card = document.getElementById(fileItem.id);
        if (card) {
            const img = card.querySelector('.preview-img');
            if (img && fileItem.dataUrl) img.src = fileItem.dataUrl;
            return;
        }

        card = document.createElement('div');
        card.className = 'preview-card';
        card.id = fileItem.id;

        card.innerHTML = `
            <img class="preview-img" src="${fileItem.dataUrl || ''}" alt="${escapeHtml(fileItem.name)}">
            <div class="preview-overlay">
                <div class="preview-top-row">
                    <button type="button" class="btn-remove-photo" aria-label="Remove ${escapeHtml(fileItem.name)}">
                        <svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                    </button>
                </div>
                <div class="preview-bottom-row">
                    <span class="preview-filename" title="${escapeHtml(fileItem.name)}">${escapeHtml(fileItem.name)}</span>
                    <span class="preview-filesize">${formatBytes(fileItem.size)}</span>
                </div>
            </div>
        `;

        // Remove listener
        const removeBtn = card.querySelector('.btn-remove-photo');
        removeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            removeFile(fileItem.id);
        });

        previewGrid.appendChild(card);
    }

    function removeFile(fileId) {
        state.files = state.files.filter(f => f.id !== fileId);
        const card = document.getElementById(fileId);
        if (card) {
            card.style.opacity = '0';
            card.style.transform = 'scale(0.85)';
            setTimeout(() => {
                if (card.parentNode) card.parentNode.removeChild(card);
            }, 200);
        }
        updateQueueStats();
    }

    function renderPreviews() {
        previewGrid.innerHTML = '';
        state.files.forEach(item => {
            if (item.dataUrl) renderSinglePreviewCard(item);
        });
    }

    function escapeHtml(text) {
        if (!text) return '';
        const map = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#039;'
        };
        return String(text).replace(/[&<>"']/g, m => map[m]);
    }

    /* =========================================================================
       6. CLIENT-SIDE IMAGE OPTIMIZATION (CANVAS)
       ========================================================================= */
    /**
     * Resizes large camera photos to maximum dimensions and compresses to JPEG
     * Returns a Promise resolving to { name, type, base64 }
     */
    function optimizeImage(fileItem) {
        return new Promise((resolve) => {
            // If already loaded as dataUrl and not extremely large, optimize via canvas
            const img = new Image();
            img.onload = () => {
                let width = img.width;
                let height = img.height;

                // Scale down if exceeds max dimension
                const maxDim = CONFIG.MAX_IMAGE_DIMENSION;
                if (width > maxDim || height > maxDim) {
                    if (width > height) {
                        height = Math.round((height * maxDim) / width);
                        width = maxDim;
                    } else {
                        width = Math.round((width * maxDim) / height);
                        height = maxDim;
                    }
                }

                // Render into canvas
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');

                // Preserve high quality sampling
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, 0, 0, width, height);

                // Convert to compressed JPEG data URL
                const optimizedDataUrl = canvas.toDataURL('image/jpeg', CONFIG.IMAGE_QUALITY);
                const base64Data = optimizedDataUrl.split(',')[1];

                // Change extension to .jpg if compressed
                const safeName = fileItem.name.replace(/\.[^/.]+$/, "") + ".jpg";

                resolve({
                    filename: safeName,
                    mimeType: 'image/jpeg',
                    base64: base64Data,
                    originalSize: fileItem.size,
                    optimizedSize: Math.round((base64Data.length * 3) / 4)
                });
            };

            img.onerror = () => {
                // If canvas fails (e.g. rare raw/HEIC without browser decoding), fallback to raw FileReader base64
                const fallbackReader = new FileReader();
                fallbackReader.onload = () => {
                    const fallbackData = fallbackReader.result.split(',')[1];
                    resolve({
                        filename: fileItem.name,
                        mimeType: fileItem.type || 'image/jpeg',
                        base64: fallbackData,
                        originalSize: fileItem.size,
                        optimizedSize: fileItem.size
                    });
                };
                fallbackReader.readAsDataURL(fileItem.file);
            };

            img.src = fileItem.dataUrl || URL.createObjectURL(fileItem.file);
        });
    }

    /* =========================================================================
       7. VALIDATION ENGINE
       ========================================================================= */
    function validateForm() {
        let isValid = true;

        // 1. Full Name
        const nameVal = fullNameInput.value.trim();
        if (!nameVal) {
            setFieldError(fullNameInput, fullNameError, 'Please enter your full name.');
            isValid = false;
        } else if (nameVal.length < 2) {
            setFieldError(fullNameInput, fullNameError, 'Name must be at least 2 characters long.');
            isValid = false;
        } else {
            setFieldError(fullNameInput, fullNameError, '');
        }

        // 2. Email Address
        const emailVal = emailInput.value.trim();
        if (!emailVal) {
            setFieldError(emailInput, emailError, 'Please enter your email address.');
            isValid = false;
        } else if (!isValidEmail(emailVal)) {
            setFieldError(emailInput, emailError, 'Please enter a valid email address.');
            isValid = false;
        } else {
            setFieldError(emailInput, emailError, '');
        }

        // 2b. Optional Mobile Number
        if (mobileNumberInput && mobileNumberInput.value.trim()) {
            const phoneVal = mobileNumberInput.value.trim();
            if (!isValidPhone(phoneVal)) {
                setFieldError(mobileNumberInput, mobileError, 'Please enter a valid phone number.');
                isValid = false;
            } else {
                setFieldError(mobileNumberInput, mobileError, '');
            }
        } else if (mobileNumberInput) {
            setFieldError(mobileNumberInput, mobileError, '');
        }

        // 3. Gallery Name
        const galleryVal = galleryNameInput.value.trim();
        if (!galleryVal) {
            setFieldError(galleryNameInput, galleryNameError, 'Please provide or select a gallery name.');
            isValid = false;
        } else {
            setFieldError(galleryNameInput, galleryNameError, '');
        }

        // 4. Photographs Queue
        if (state.files.length === 0) {
            filesError.textContent = 'Please select at least one photograph to submit.';
            isValid = false;
        } else {
            filesError.textContent = '';
        }

        // 5. Consent Checkbox
        if (!termsConsent.checked) {
            consentError.textContent = 'You must confirm permission and accept the guidelines to proceed.';
            isValid = false;
        } else {
            consentError.textContent = '';
        }

        // 6. Bot honeypot check
        if (websiteHp && websiteHp.value.trim() !== '') {
            console.warn('[Security] Bot detection triggered.');
            return false;
        }

        return isValid;
    }

    /* =========================================================================
       8. SUBMISSION CONTROLLER & PROGRESS
       ========================================================================= */
    function setProgress(percent, statusText, activeStageId) {
        progressBarFill.style.width = `${percent}%`;
        progressPercentText.textContent = `${percent}%`;
        progressStepText.textContent = statusText;

        const stages = [stageValidating, stageCompressing, stageUploading, stageFinalizing];
        let passed = true;

        stages.forEach(stage => {
            if (stage.id === activeStageId) {
                stage.classList.remove('completed');
                stage.classList.add('in-progress');
                passed = false;
            } else if (passed) {
                stage.classList.remove('in-progress');
                stage.classList.add('completed');
            } else {
                stage.classList.remove('in-progress', 'completed');
            }
        });
    }

    function showView(viewName) {
        formCard.style.display = viewName === 'form' ? 'block' : 'none';
        progressCard.style.display = viewName === 'progress' ? 'flex' : 'none';
        successCard.style.display = viewName === 'success' ? 'flex' : 'none';
        errorCard.style.display = viewName === 'error' ? 'flex' : 'none';

        // Scroll to container top smoothly
        const portal = document.getElementById('submission-portal');
        if (portal) {
            portal.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();

        if (state.isSubmitting) return;

        if (!validateForm()) {
            // Find first error and focus
            const firstInvalid = form.querySelector('.is-invalid input, input[aria-invalid="true"]');
            if (firstInvalid) {
                firstInvalid.focus();
            } else if (state.files.length === 0) {
                dropZone.focus();
            }
            return;
        }

        await executeSubmission();
    });

    /**
     * Executes the end-to-end compression, payload assembly and network transmission
     */
    async function executeSubmission() {
        state.isSubmitting = true;
        showView('progress');

        const submissionId = generateSubmissionId();
        const submissionDate = new Date().toLocaleString('en-US', {
            dateStyle: 'medium',
            timeStyle: 'short'
        });

        try {
            // Stage 1: Validation
            setProgress(15, 'Validating submission payload & permissions...', 'stageValidating');
            await new Promise(r => setTimeout(r, 400));

            // Stage 2: Optimizing Photographs
            setProgress(30, `Optimizing 1 of ${state.files.length} photographs...`, 'stageCompressing');
            const processedImages = [];

            for (let i = 0; i < state.files.length; i++) {
                const item = state.files[i];
                const pct = Math.round(30 + ((i + 1) / state.files.length) * 35);
                setProgress(pct, `Optimizing photo ${i + 1} of ${state.files.length} (${item.name})...`, 'stageCompressing');
                const optimized = await optimizeImage(item);
                processedImages.push(optimized);
            }

            // Stage 3: Transferring to Google Drive
            setProgress(70, 'Connecting to Google Drive archival repository...', 'stageUploading');

            const payload = {
                action: 'submitPhotos',
                submissionId: submissionId,
                website_hp: websiteHp ? websiteHp.value.trim() : '',
                consent: termsConsent.checked,
                timestamp: new Date().toISOString(),
                contributor: {
                    fullName: fullNameInput.value.trim(),
                    email: emailInput.value.trim(),
                    mobileNumber: mobileNumberInput ? mobileNumberInput.value.trim() : ''
                },
                gallery: {
                    preference: prefExistingRadio.checked ? 'existing' : 'new',
                    name: galleryNameInput.value.trim(),
                    storyNotes: storyNotesInput ? storyNotesInput.value.trim() : ''
                },
                photographs: processedImages
            };

            state.lastPayload = payload;

            // Check if user has deployed Google Apps Script or still has placeholder
            const isPlaceholderUrl = CONFIG.APPS_SCRIPT_URL.includes('REPLACE_WITH_YOUR_DEPLOYED_WEB_APP_URL') ||
                                     CONFIG.APPS_SCRIPT_URL.includes('PLACEHOLDER');

            if (isPlaceholderUrl) {
                console.info('[High School Memories] Development notice: Google Apps Script Web App URL is in placeholder state. Simulating cloud delivery.');
                // Simulate realistic cloud archiving latency
                setProgress(85, 'Transferring optimized photographs to Google Drive...', 'stageUploading');
                await new Promise(r => setTimeout(r, 1200));

                setProgress(95, 'Logging submission receipt into archive registry...', 'stageFinalizing');
                await new Promise(r => setTimeout(r, 800));

                // Complete Simulated Success
                completeSuccess({
                    success: true,
                    submissionId: submissionId,
                    filesReceived: processedImages.length,
                    galleryName: payload.gallery.name,
                    timestamp: submissionDate,
                    isSimulation: true
                });
                return;
            }

            // Real Google Apps Script Web App Request
            setProgress(80, 'Transferring photographs to Google Drive...', 'stageUploading');

            /**
             * NOTE ON GOOGLE APPS SCRIPT CORS:
             * Sending as 'text/plain' prevents browser CORS preflight (OPTIONS),
             * which Google Apps Script does not natively respond to.
             * GAS parses e.postData.contents as standard JSON string.
             */
            const response = await fetch(CONFIG.APPS_SCRIPT_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'text/plain;charset=utf-8'
                },
                body: JSON.stringify(payload)
            });

            setProgress(95, 'Finalizing Google Drive folder structure & logs...', 'stageFinalizing');

            let result;
            try {
                result = await response.json();
            } catch (jsonErr) {
                throw new Error('Unable to parse server response. If you are signed into multiple Google accounts, please try from an incognito window or ensure third-party cookies are enabled.');
            }

            if (!result || !result.success) {
                throw new Error((result && result.error) ? result.error : 'Submission could not be completed by the server.');
            }

            completeSuccess({
                success: true,
                submissionId: result.submissionId || submissionId,
                filesReceived: result.filesSaved || processedImages.length,
                galleryName: payload.gallery.name,
                timestamp: submissionDate
            });

        } catch (err) {
            console.error('[Upload Error]', err);
            let displayError = err.message || 'Network error occurred while communicating with Google Drive.';

            // Friendly diagnostic for Google multi-account redirect or network blockage
            if (err.name === 'TypeError' && (err.message.includes('fetch') || err.message.includes('NetworkError') || err.message.includes('network'))) {
                displayError = 'A network or cross-origin error occurred while connecting to Google Drive. If you are logged into multiple Google accounts in this browser, please try submitting in an incognito/private window.';
            }

            errorMessageText.textContent = displayError;
            showView('error');
        } finally {
            state.isSubmitting = false;
        }
    }

    /**
     * Render the success card with verified submission data
     */
    function completeSuccess(info) {
        receiptId.textContent = '#' + info.submissionId;
        receiptName.textContent = fullNameInput.value.trim();
        receiptEmail.textContent = emailInput.value.trim();
        if (receiptMobileRow && receiptMobile) {
            const mob = mobileNumberInput ? mobileNumberInput.value.trim() : '';
            if (mob) {
                receiptMobile.textContent = mob;
                receiptMobileRow.style.display = 'flex';
            } else {
                receiptMobileRow.style.display = 'none';
            }
        }
        receiptGallery.textContent = info.galleryName;
        receiptPhotoCount.textContent = `${info.filesReceived} photographs`;
        receiptTimestamp.textContent = info.timestamp;

        // Reset form data and queue
        form.reset();
        state.files = [];
        updateQueueStats();
        updateGalleryPreferenceUI();

        showView('success');
    }

    /* =========================================================================
       9. RECOVERY & ACTIONS
       ========================================================================= */
    submitAnotherBtn.addEventListener('click', () => {
        showView('form');
        fullNameInput.focus();
    });

    returnToFormBtn.addEventListener('click', () => {
        showView('form');
    });

    retrySubmitBtn.addEventListener('click', () => {
        executeSubmission();
    });

    /* =========================================================================
       10. INITIALIZATION
       ========================================================================= */
    updateGalleryPreferenceUI();
    updateQueueStats();

})();
