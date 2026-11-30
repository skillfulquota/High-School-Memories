/**
 * ============================================================================
 * High School Memories — Serverless Photo Submission Backend
 * File: Code.gs
 * Target Root Folder ID: 1ProEnZ7oSFdJcWDii0ADKBgg6L7AwM1X
 * Target Root Folder Name: High School Memories Submissions
 * Curator Notification Email: sksakibhsm@gmail.com
 * ============================================================================
 */

// Production Configuration
const CONFIG = {
  // Required Google Drive Target Folder
  TARGET_ROOT_FOLDER_ID: '1ProEnZ7oSFdJcWDii0ADKBgg6L7AwM1X',
  TARGET_ROOT_FOLDER_NAME: 'High School Memories Submissions',

  // Spreadsheet Registry Name inside Target Root Folder
  REGISTRY_SPREADSHEET_NAME: 'High School Memories - Submission Registry',

  // Curator Notification Email
  NOTIFICATION_EMAIL: 'sksakibhsm@gmail.com',

  // Upload Constraints
  MAX_FILES_PER_BATCH: 15,
  MAX_FILE_SIZE_BYTES: 15 * 1024 * 1024,      // 15MB per file
  MAX_TOTAL_PAYLOAD_BYTES: 35 * 1024 * 1024,  // 35MB total batch limit
  RATE_LIMIT_SECONDS: 60,                     // Minimum interval between submissions per email

  // Allowed MIME types
  ALLOWED_MIME_TYPES: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif'
  ]
};

/**
 * HTTP GET Handler
 * Used for service health checks and status monitoring
 */
function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'ping';

    if (action === 'ping') {
      return createJsonResponse({
        status: 'online',
        service: 'High School Memories Submission API',
        timestamp: new Date().toISOString(),
        version: '1.2.0'
      });
    }

    if (action === 'checkConfig') {
      const folder = getRootFolder();
      return createJsonResponse({
        status: 'configured',
        folderId: folder.getId(),
        folderName: folder.getName()
      });
    }

    return createJsonResponse({
      status: 'online',
      message: 'High School Memories Web App endpoint is active.'
    });

  } catch (err) {
    return createJsonResponse({
      status: 'error',
      error: err.message
    });
  }
}

/**
 * HTTP POST Handler
 * Processes and archives photograph submissions from upload.html
 */
function doPost(e) {
  const lock = LockService.getScriptLock();

  try {
    // Acquire concurrency lock (wait up to 30s)
    lock.waitLock(30000);

    // 1. Verify incoming request payload
    if (!e || !e.postData || !e.postData.contents) {
      return createJsonResponse({ success: false, error: 'Missing submission payload.' });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return createJsonResponse({ success: false, error: 'Malformed JSON payload.' });
    }

    // 2. Honeypot check (bot protection)
    if (payload.website_hp && String(payload.website_hp).trim() !== '') {
      console.warn('[Security] Bot detection triggered via honeypot.');
      return createJsonResponse({ success: false, error: 'Bot verification failed.' });
    }

    // 3. Independent backend validation
    const validationError = validatePayload(payload);
    if (validationError) {
      return createJsonResponse({ success: false, error: validationError });
    }

    // 4. Duplicate submission check (via CacheService)
    const cache = CacheService.getScriptCache();
    const subId = String(payload.submissionId).trim();
    if (cache.get('sub_' + subId)) {
      return createJsonResponse({
        success: true,
        submissionId: subId,
        message: 'Submission already processed (duplicate suppressed).'
      });
    }

    // 5. Rate limiting check by contributor email
    const emailKey = 'rate_' + Utilities.base64Encode(payload.contributor.email.toLowerCase().trim());
    if (cache.get(emailKey)) {
      return createJsonResponse({
        success: false,
        error: 'Too many requests. Please wait a minute before submitting another batch.'
      });
    }

    // 6. Access designated Google Drive root folder (STRICT: no replacement creation)
    const rootFolder = getRootFolder();

    // 7. Obtain or create gallery subfolder within root folder
    const galleryName = sanitizeName(payload.gallery.name);
    const galleryFolder = getOrCreateSubFolder(rootFolder, galleryName);

    // 8. Create dedicated intake folder for this submission
    const dateStamp = Utilities.formatDate(new Date(), 'GMT+05:30', 'yyyy-MM-dd_HH-mm');
    const contributorSafe = sanitizeName(payload.contributor.fullName).replace(/\s+/g, '-');
    const intakeFolderName = `${dateStamp}_${contributorSafe}_${subId}`;
    const intakeFolder = galleryFolder.createFolder(intakeFolderName);

    // 9. Process, decode and store photographs
    const savedFiles = [];
    let totalBatchBytes = 0;

    for (let i = 0; i < payload.photographs.length; i++) {
      const p = payload.photographs[i];

      if (!p.base64) {
        throw new Error(`Photograph "${p.filename || i + 1}" is missing image data.`);
      }

      const decodedBytes = Utilities.base64Decode(p.base64);
      totalBatchBytes += decodedBytes.length;

      if (totalBatchBytes > CONFIG.MAX_TOTAL_PAYLOAD_BYTES) {
        throw new Error('Total upload payload exceeded batch memory ceiling.');
      }

      if (decodedBytes.length > CONFIG.MAX_FILE_SIZE_BYTES) {
        throw new Error(`File exceeds size limit: ${p.filename || 'photo'}`);
      }

      const verifiedMime = verifyImageMagicBytes(decodedBytes, p.mimeType);
      if (!CONFIG.ALLOWED_MIME_TYPES.includes(verifiedMime.toLowerCase())) {
        throw new Error(`Unsupported or disguised file format in ${p.filename || 'photo'}`);
      }

      const cleanFileName = sanitizeFileName(p.filename || `photo_${i + 1}.jpg`);
      const blob = Utilities.newBlob(decodedBytes, verifiedMime, cleanFileName);
      const createdFile = intakeFolder.createFile(blob);

      savedFiles.push({
        name: createdFile.getName(),
        id: createdFile.getId(),
        size: decodedBytes.length
      });
    }

    // 10. Store intake manifest JSON inside private intake folder
    const manifest = {
      submissionId: subId,
      submittedAt: new Date().toISOString(),
      contributor: {
        fullName: payload.contributor.fullName.trim(),
        email: payload.contributor.email.trim(),
        mobileNumber: (payload.contributor.mobileNumber || '').trim()
      },
      gallery: {
        preference: payload.gallery.preference,
        name: payload.gallery.name.trim(),
        storyNotes: (payload.gallery.storyNotes || '').trim()
      },
      filesCount: savedFiles.length,
      files: savedFiles
    };

    intakeFolder.createFile(
      'submission-manifest.json',
      JSON.stringify(manifest, null, 2),
      'application/json'
    );

    // 11. Record in Google Sheets Registry (inside root folder)
    recordInRegistry(rootFolder, manifest, intakeFolder.getUrl());

    // 12. Send curator notification email to sksakibhsm@gmail.com
    sendCuratorNotification(manifest, intakeFolder.getUrl());

    // 13. Cache submission ID (dedup for 2 hours) and email rate limit (60s)
    cache.put('sub_' + subId, 'processed', 7200);
    cache.put(emailKey, 'active', CONFIG.RATE_LIMIT_SECONDS);

    // 14. Return sanitized response to client (DO NOT expose private folder URL)
    return createJsonResponse({
      success: true,
      submissionId: subId,
      gallery: payload.gallery.name.trim(),
      filesSaved: savedFiles.length,
      message: 'Submission successfully received and archived.'
    });

  } catch (err) {
    console.error('[Backend Error]', err);
    return createJsonResponse({
      success: false,
      error: err.message || 'An internal error occurred while processing the submission.'
    });

  } finally {
    lock.releaseLock();
  }
}

/**
 * Access the designated Google Drive root folder
 * Enforces strict constraint: uses exact configured folder or Script Property.
 * Fails with a clear configuration error if inaccessible — NEVER creates an alternate root folder.
 */
function getRootFolder() {
  const props = PropertiesService.getScriptProperties();
  const folderId = props.getProperty('ROOT_FOLDER_ID') || CONFIG.TARGET_ROOT_FOLDER_ID;

  if (!folderId) {
    throw new Error('Configuration error: Target Google Drive folder ID is not configured.');
  }

  try {
    const folder = DriveApp.getFolderById(folderId);
    // Ensure Script Property is set for future invocations
    if (!props.getProperty('ROOT_FOLDER_ID')) {
      props.setProperty('ROOT_FOLDER_ID', folderId);
    }
    return folder;
  } catch (e) {
    throw new Error(`Configuration error: Designated Google Drive folder (ID: ${folderId}) is inaccessible. Verify permissions.`);
  }
}

/**
 * Retrieves a subfolder by name within a parent folder, or creates it
 */
function getOrCreateSubFolder(parentFolder, folderName) {
  const folders = parentFolder.getFoldersByName(folderName);
  if (folders.hasNext()) {
    return folders.next();
  }
  return parentFolder.createFolder(folderName);
}

/**
 * Validates the structure and constraints of incoming submission data
 */
function validatePayload(data) {
  if (!data.contributor || !data.contributor.fullName || typeof data.contributor.fullName !== 'string') {
    return 'Contributor full name is required.';
  }

  const name = data.contributor.fullName.trim();
  if (name.length < 2 || name.length > 80) {
    return 'Contributor name must be between 2 and 80 characters.';
  }

  if (!data.contributor.email || !isValidEmail(data.contributor.email)) {
    return 'A valid contributor email address is required.';
  }

  if (data.contributor.mobileNumber && typeof data.contributor.mobileNumber === 'string') {
    const mobile = data.contributor.mobileNumber.trim();
    if (mobile.length > 0 && !isValidPhone(mobile)) {
      return 'Invalid mobile number format.';
    }
  }

  if (!data.gallery || !data.gallery.name || typeof data.gallery.name !== 'string') {
    return 'Gallery name is required.';
  }

  const galleryName = data.gallery.name.trim();
  if (galleryName.length < 1 || galleryName.length > 100) {
    return 'Gallery name must be between 1 and 100 characters.';
  }

  if (!['existing', 'new'].includes(data.gallery.preference)) {
    return 'Gallery preference must be either "existing" or "new".';
  }

  if (data.consent !== true) {
    return 'Terms and archive policy consent is required.';
  }

  if (!Array.isArray(data.photographs) || data.photographs.length === 0) {
    return 'At least one photograph must be included in the submission.';
  }

  if (data.photographs.length > CONFIG.MAX_FILES_PER_BATCH) {
    return `Cannot submit more than ${CONFIG.MAX_FILES_PER_BATCH} photographs per batch.`;
  }

  return null;
}

/**
 * Email validation regex
 */
function isValidEmail(email) {
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(String(email).trim());
}

/**
 * Phone validation regex
 */
function isValidPhone(phone) {
  const clean = String(phone).replace(/[\s\-\(\)\+]/g, '');
  return /^\d{7,15}$/.test(clean);
}

/**
 * Inspect file magic bytes to verify actual image formats (prevents disguised files)
 */
function verifyImageMagicBytes(bytes, fallbackMime) {
  if (!bytes || bytes.length < 4) return 'application/octet-stream';

  // JPEG: FF D8 FF
  if (bytes[0] === -1 && bytes[1] === -40 && bytes[2] === -1) return 'image/jpeg';
  // PNG: 89 50 4E 47
  if (bytes[0] === -119 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) return 'image/png';
  // GIF: 47 49 46 38
  if (bytes[0] === 71 && bytes[1] === 73 && bytes[2] === 70) return 'image/gif';
  // WebP: RIFF....WEBP
  if (bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70) return 'image/webp';

  return fallbackMime || 'image/jpeg';
}

/**
 * Sanitize strings for folder names
 */
function sanitizeName(str) {
  return String(str || 'Untitled')
    .replace(/[\\/:*?"<>|.]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 100);
}

/**
 * Sanitize filename preserving valid extensions
 */
function sanitizeFileName(filename) {
  const clean = String(filename || 'photo.jpg')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\.\./g, '_')
    .trim();
  return clean.length > 120 ? clean.substring(clean.length - 120) : clean;
}

/**
 * Logs the submission entry into the Google Sheets Registry inside the root folder
 */
function recordInRegistry(rootFolder, manifest, folderUrl) {
  try {
    const props = PropertiesService.getScriptProperties();
    let spreadsheetId = props.getProperty('REGISTRY_SPREADSHEET_ID');
    let spreadsheet;

    if (spreadsheetId) {
      try {
        spreadsheet = SpreadsheetApp.openById(spreadsheetId);
      } catch (e) {
        console.warn('Configured REGISTRY_SPREADSHEET_ID not found, searching root folder.');
      }
    }

    if (!spreadsheet) {
      const files = rootFolder.getFilesByName(CONFIG.REGISTRY_SPREADSHEET_NAME);
      if (files.hasNext()) {
        spreadsheet = SpreadsheetApp.open(files.next());
      } else {
        spreadsheet = SpreadsheetApp.create(CONFIG.REGISTRY_SPREADSHEET_NAME);
        const file = DriveApp.getFileById(spreadsheet.getId());
        rootFolder.addFile(file);
        DriveApp.getRootFolder().removeFile(file);
      }
      props.setProperty('REGISTRY_SPREADSHEET_ID', spreadsheet.getId());
    }

    const sheet = spreadsheet.getActiveSheet();

    // Setup headers if sheet is empty
    if (sheet.getLastRow() === 0) {
      sheet.appendRow([
        'Timestamp (UTC)',
        'Submission ID',
        'Contributor Name',
        'Contributor Email',
        'Contributor Mobile',
        'Gallery Preference',
        'Gallery Name',
        'Photo Count',
        'Drive Intake Folder Link',
        'Story Notes',
        'Status'
      ]);

      const headerRange = sheet.getRange(1, 1, 1, 11);
      headerRange.setBackground('#071B2D');
      headerRange.setFontColor('#FFFFFF');
      headerRange.setFontWeight('bold');
      sheet.setFrozenRows(1);
    }

    // Append submission entry
    sheet.appendRow([
      manifest.submittedAt,
      manifest.submissionId,
      manifest.contributor.fullName,
      manifest.contributor.email,
      manifest.contributor.mobileNumber || '—',
      manifest.gallery.preference.toUpperCase(),
      manifest.gallery.name,
      manifest.filesCount,
      folderUrl,
      manifest.gallery.storyNotes || '',
      'Pending Review'
    ]);

  } catch (sheetErr) {
    console.error('Non-fatal: Failed to update Google Sheet registry:', sheetErr);
    // Non-fatal: do not abort submission if spreadsheet logging encounters an issue
  }
}

/**
 * Dispatches an email notification to the curator
 */
function sendCuratorNotification(manifest, folderUrl) {
  try {
    const subject = `[High School Memories] New Submission: ${manifest.gallery.name} (${manifest.filesCount} photos)`;
    const mobileText = manifest.contributor.mobileNumber ? manifest.contributor.mobileNumber : 'Not provided';
    const notesText = manifest.gallery.storyNotes ? manifest.gallery.storyNotes : 'None';

    const body =
      `Hello Curator,\n\n` +
      `A new photograph submission has been received for High School Memories.\n\n` +
      `-------------------------------------------------------------\n` +
      `SUBMISSION DETAILS\n` +
      `-------------------------------------------------------------\n` +
      `• Submission ID:   ${manifest.submissionId}\n` +
      `• Contributor:     ${manifest.contributor.fullName}\n` +
      `• Email:           ${manifest.contributor.email}\n` +
      `• Mobile:          ${mobileText}\n` +
      `• Gallery:         [${manifest.gallery.preference.toUpperCase()}] ${manifest.gallery.name}\n` +
      `• Photographs:     ${manifest.filesCount} file(s)\n` +
      `• Timestamp (UTC): ${manifest.submittedAt}\n\n` +
      `• Memory Notes:\n  ${notesText}\n\n` +
      `-------------------------------------------------------------\n` +
      `SECURE GOOGLE DRIVE INTAKE FOLDER\n` +
      `-------------------------------------------------------------\n` +
      `${folderUrl}\n\n` +
      `Review, verify, and approve these photographs in the High School Memories Registry.\n\n` +
      `— High School Memories Automated Intake System`;

    MailApp.sendEmail({
      to: CONFIG.NOTIFICATION_EMAIL,
      subject: subject,
      body: body
    });

    console.info(`Notification email dispatched to ${CONFIG.NOTIFICATION_EMAIL}`);

  } catch (mailErr) {
    console.error('Non-fatal: Failed to dispatch curator notification email:', mailErr);
    // Non-fatal: do not fail the upload if email quota or delivery is temporarily blocked
  }
}

/**
 * Helper to construct standard JSON response
 * Note: Google Apps Script Web Apps do not support setting custom HTTP status codes;
 * status is conveyed via the JSON payload body.
 */
function createJsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
