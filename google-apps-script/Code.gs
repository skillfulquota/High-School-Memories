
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
  TARGET_ROOT_FOLDER_ID: '1ProEnZ7oSFdJcWDii0ADKBgg6L7AwM1X',
  TARGET_ROOT_FOLDER_NAME: 'High School Memories Submissions',

  REGISTRY_SPREADSHEET_NAME: 'High School Memories - Submission Registry',

  NOTIFICATION_EMAIL: 'sksakibhsm@gmail.com',

  MAX_FILES_PER_BATCH: 15,
  MAX_FILE_SIZE_BYTES: 15 * 1024 * 1024,
  MAX_TOTAL_PAYLOAD_BYTES: 35 * 1024 * 1024,
  MAX_STORY_NOTES_LENGTH: 500,
  RATE_LIMIT_SECONDS: 60,

  ALLOWED_MIME_TYPES: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif'
  ]
};

/**
 * HTTP GET Handler
 * Provides a basic service health check.
 * Does not expose private Drive configuration.
 */
function doGet(e) {
  const action =
    e && e.parameter && e.parameter.action
      ? e.parameter.action
      : 'ping';

  if (action === 'ping') {
    return createJsonResponse({
      status: 'online',
      service: 'High School Memories Submission API',
      timestamp: new Date().toISOString(),
      version: '1.2.0'
    });
  }

  return createJsonResponse({
    status: 'online',
    message: 'High School Memories Web App endpoint is active.'
  });
}

/**
 * HTTP POST Handler
 * Processes and archives photograph submissions from upload.html.
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  let lockAcquired = false;

  try {
    // 1. Acquire concurrency lock.
    lock.waitLock(30000);
    lockAcquired = true;

    // 2. Verify incoming request payload.
    if (!e || !e.postData || !e.postData.contents) {
      return createJsonResponse({
        success: false,
        error: 'Missing submission payload.'
      });
    }

    let payload;

    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return createJsonResponse({
        success: false,
        error: 'Malformed JSON payload.'
      });
    }

    // 3. Honeypot check.
    if (
      payload &&
      typeof payload === 'object' &&
      payload.website_hp &&
      String(payload.website_hp).trim() !== ''
    ) {
      console.warn('[Security] Bot detection triggered via honeypot.');

      return createJsonResponse({
        success: false,
        error: 'Bot verification failed.'
      });
    }

    // 4. Independent backend validation.
    const validationError = validatePayload(payload);

    if (validationError) {
      return createJsonResponse({
        success: false,
        error: validationError
      });
    }

    // 5. Duplicate submission check.
    const cache = CacheService.getScriptCache();
    const subId = payload.submissionId.trim();

    if (cache.get('sub_' + subId)) {
      return createJsonResponse({
        success: true,
        submissionId: subId,
        message: 'Submission already processed (duplicate suppressed).'
      });
    }

    // 6. Rate limiting by contributor email.
    const normalizedEmail = payload.contributor.email.trim().toLowerCase();

    const emailKey =
      'rate_' + Utilities.base64Encode(normalizedEmail);

    if (cache.get(emailKey)) {
      return createJsonResponse({
        success: false,
        error: 'Too many requests. Please wait a minute before submitting another batch.'
      });
    }

    // 7. Access the designated Google Drive root folder.
    const rootFolder = getRootFolder();

    // 8. Obtain or create gallery subfolder.
    const galleryName = sanitizeName(payload.gallery.name);
    const galleryFolder = getOrCreateSubFolder(rootFolder, galleryName);

    // 9. Create a dedicated intake folder.
    const dateStamp = Utilities.formatDate(
      new Date(),
      'GMT+05:30',
      'yyyy-MM-dd_HH-mm'
    );

    const contributorSafe = sanitizeName(
      payload.contributor.fullName
    ).replace(/\s+/g, '-');

    const intakeFolderName =
      `${dateStamp}_${contributorSafe}_${subId}`;

    const intakeFolder = galleryFolder.createFolder(intakeFolderName);

    // 10. Process, decode and store photographs.
    const savedFiles = [];
    let totalBatchBytes = 0;

    for (let i = 0; i < payload.photographs.length; i++) {
      const p = payload.photographs[i];

      if (!p.base64 || typeof p.base64 !== 'string') {
        throw new Error(
          `Photograph "${p.filename || i + 1}" is missing image data.`
        );
      }

      const decodedBytes = Utilities.base64Decode(p.base64);

      totalBatchBytes += decodedBytes.length;

      if (totalBatchBytes > CONFIG.MAX_TOTAL_PAYLOAD_BYTES) {
        throw new Error(
          'Total upload payload exceeded batch memory ceiling.'
        );
      }

      if (decodedBytes.length > CONFIG.MAX_FILE_SIZE_BYTES) {
        throw new Error(
          `File exceeds size limit: ${p.filename || 'photo'}`
        );
      }

      const verifiedMime = verifyImageMagicBytes(decodedBytes);

      const declaredMime = String(p.mimeType || '')
        .trim()
        .toLowerCase();

      if (
        !verifiedMime ||
        !CONFIG.ALLOWED_MIME_TYPES.includes(verifiedMime) ||
        verifiedMime !== declaredMime
      ) {
        throw new Error(
          `Unsupported or disguised file format in ${p.filename || 'photo'}`
        );
      }

      const cleanFileName = sanitizeFileName(
        p.filename || `photo_${i + 1}.jpg`
      );

      const blob = Utilities.newBlob(
        decodedBytes,
        verifiedMime,
        cleanFileName
      );

      const createdFile = intakeFolder.createFile(blob);

      savedFiles.push({
        name: createdFile.getName(),
        id: createdFile.getId(),
        size: decodedBytes.length
      });
    }

    // 11. Store intake manifest.
    const manifest = {
      submissionId: subId,
      submittedAt: new Date().toISOString(),

      contributor: {
        fullName: payload.contributor.fullName.trim(),
        email: normalizedEmail,
        mobileNumber: payload.contributor.mobileNumber
          ? payload.contributor.mobileNumber.trim()
          : ''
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

    // 12. Record submission in Google Sheets.
    recordInRegistry(
      rootFolder,
      manifest,
      intakeFolder.getUrl()
    );

    // 13. Send curator notification.
    sendCuratorNotification(
      manifest,
      intakeFolder.getUrl()
    );

    // 14. Cache submission ID and email rate limit.
    cache.put('sub_' + subId, 'processed', 7200);

    cache.put(
      emailKey,
      'active',
      CONFIG.RATE_LIMIT_SECONDS
    );

    // 15. Return sanitized response.
    return createJsonResponse({
      success: true,
      submissionId: subId,
      gallery: manifest.gallery.name,
      filesSaved: savedFiles.length,
      message: 'Submission successfully received and archived.'
    });

  } catch (err) {
    console.error('[Backend Error]', err);

    return createJsonResponse({
      success: false,
      error: err.message ||
        'An internal error occurred while processing the submission.'
    });

  } finally {
    if (lockAcquired) {
      lock.releaseLock();
    }
  }
}

/**
 * Access the designated Google Drive root folder.
 * Never creates an alternate root folder.
 * Does not expose the private folder ID in error messages.
 */
function getRootFolder() {
  const props = PropertiesService.getScriptProperties();

  const folderId =
    props.getProperty('ROOT_FOLDER_ID') ||
    CONFIG.TARGET_ROOT_FOLDER_ID;

  if (!folderId) {
    throw new Error(
      'Configuration error: Target Google Drive folder is not configured.'
    );
  }

  try {
    const folder = DriveApp.getFolderById(folderId);

    if (!props.getProperty('ROOT_FOLDER_ID')) {
      props.setProperty('ROOT_FOLDER_ID', folderId);
    }

    return folder;

  } catch (e) {
    console.error('[Drive Configuration Error]', e);

    throw new Error(
      'Configuration error: The designated Google Drive folder is inaccessible. Verify its permissions.'
    );
  }
}

/**
 * Retrieves a subfolder by name or creates it.
 */
function getOrCreateSubFolder(parentFolder, folderName) {
  const folders = parentFolder.getFoldersByName(folderName);

  if (folders.hasNext()) {
    return folders.next();
  }

  return parentFolder.createFolder(folderName);
}

/**
 * Validates the structure and constraints of incoming submission data.
 */
function validatePayload(data) {
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data)
  ) {
    return 'Invalid submission payload.';
  }

  // Submission ID validation.
  if (
    typeof data.submissionId !== 'string' ||
    !/^[A-Za-z0-9_-]{8,80}$/.test(data.submissionId.trim())
  ) {
    return 'Invalid submission ID.';
  }

  // Contributor object validation.
  if (
    !data.contributor ||
    typeof data.contributor !== 'object' ||
    Array.isArray(data.contributor)
  ) {
    return 'Contributor information is required.';
  }

  // Full name validation.
  if (
    typeof data.contributor.fullName !== 'string'
  ) {
    return 'Contributor full name is required.';
  }

  const name = data.contributor.fullName.trim();

  if (name.length < 2 || name.length > 80) {
    return 'Contributor name must be between 2 and 80 characters.';
  }

  // Email validation.
  if (
    typeof data.contributor.email !== 'string' ||
    !isValidEmail(data.contributor.email)
  ) {
    return 'A valid contributor email address is required.';
  }

  // Mobile number validation.
  const mobileNumber = data.contributor.mobileNumber;

  if (
    mobileNumber !== undefined &&
    mobileNumber !== null &&
    typeof mobileNumber !== 'string'
  ) {
    return 'Mobile number must be provided as text.';
  }

  if (
    typeof mobileNumber === 'string' &&
    mobileNumber.trim().length > 0 &&
    !isValidPhone(mobileNumber.trim())
  ) {
    return 'Invalid mobile number format.';
  }

  // Gallery object validation.
  if (
    !data.gallery ||
    typeof data.gallery !== 'object' ||
    Array.isArray(data.gallery)
  ) {
    return 'Gallery information is required.';
  }

  if (typeof data.gallery.name !== 'string') {
    return 'Gallery name is required.';
  }

  const galleryName = data.gallery.name.trim();

  if (galleryName.length < 1 || galleryName.length > 100) {
    return 'Gallery name must be between 1 and 100 characters.';
  }

  if (!['existing', 'new'].includes(data.gallery.preference)) {
    return 'Gallery preference must be either "existing" or "new".';
  }

  // Story notes validation.
  const storyNotes =
    data.gallery.storyNotes == null
      ? ''
      : data.gallery.storyNotes;

  if (typeof storyNotes !== 'string') {
    return 'Memory notes must be text.';
  }

  if (storyNotes.length > CONFIG.MAX_STORY_NOTES_LENGTH) {
    return `Memory notes cannot exceed ${CONFIG.MAX_STORY_NOTES_LENGTH} characters.`;
  }

  // Consent validation.
  if (data.consent !== true) {
    return 'Terms and archive policy consent is required.';
  }

  // Photograph array validation.
  if (
    !Array.isArray(data.photographs) ||
    data.photographs.length === 0
  ) {
    return 'At least one photograph must be included in the submission.';
  }

  if (data.photographs.length > CONFIG.MAX_FILES_PER_BATCH) {
    return `Cannot submit more than ${CONFIG.MAX_FILES_PER_BATCH} photographs per batch.`;
  }

  // Photograph entry structure validation.
  for (let i = 0; i < data.photographs.length; i++) {
    const photo = data.photographs[i];

    if (
      !photo ||
      typeof photo !== 'object' ||
      Array.isArray(photo)
    ) {
      return `Invalid photograph entry at position ${i + 1}.`;
    }

    if (
      typeof photo.filename !== 'string' ||
      photo.filename.trim().length === 0
    ) {
      return `Photograph ${i + 1} must have a filename.`;
    }

    if (
      typeof photo.mimeType !== 'string' ||
      typeof photo.base64 !== 'string' ||
      photo.base64.length === 0
    ) {
      return `Photograph ${i + 1} has invalid image data.`;
    }
  }

  return null;
}

/**
 * Email validation.
 */
function isValidEmail(email) {
  if (typeof email !== 'string') {
    return false;
  }

  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  return re.test(email.trim());
}

/**
 * Phone validation.
 */
function isValidPhone(phone) {
  if (typeof phone !== 'string') {
    return false;
  }

  const clean = phone.replace(/[\s\-\(\)\+]/g, '');

  return /^\d{7,15}$/.test(clean);
}

/**
 * Inspect file magic bytes to verify actual image formats.
 */
function verifyImageMagicBytes(bytes) {
  if (!bytes) return null;

  // JPEG: FF D8 FF
  if (
    bytes.length >= 3 &&
    bytes[0] === -1 &&
    bytes[1] === -40 &&
    bytes[2] === -1
  ) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === -119 &&
    bytes[1] === 80 &&
    bytes[2] === 78 &&
    bytes[3] === 71 &&
    bytes[4] === 13 &&
    bytes[5] === 10 &&
    bytes[6] === 26 &&
    bytes[7] === 10
  ) {
    return 'image/png';
  }

  // GIF: GIF87a or GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 71 &&
    bytes[1] === 73 &&
    bytes[2] === 70 &&
    bytes[3] === 56 &&
    (bytes[4] === 55 || bytes[4] === 57) &&
    bytes[5] === 97
  ) {
    return 'image/gif';
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 82 &&
    bytes[1] === 73 &&
    bytes[2] === 70 &&
    bytes[3] === 70 &&
    bytes[8] === 87 &&
    bytes[9] === 69 &&
    bytes[10] === 66 &&
    bytes[11] === 80
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Sanitize strings for folder names.
 */
function sanitizeName(str) {
  return String(str || 'Untitled')
    .replace(/[\\/:*?"<>|.]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 100);
}

/**
 * Sanitize filenames while preserving valid extensions.
 */
function sanitizeFileName(filename) {
  const clean = String(filename || 'photo.jpg')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\.\./g, '_')
    .trim();

  return clean.length > 120
    ? clean.substring(clean.length - 120)
    : clean;
}

/**
 * Prevent user-controlled strings from being interpreted as spreadsheet formulas.
 */
function toLiteralSheetValue(value) {
  const text = String(value == null ? '' : value);

  return /^[\s\u200B\uFEFF]*[=+\-@]/.test(text)
    ? `'${text}`
    : text;
}

/**
 * Logs submission entries into the Google Sheets Registry.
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
        console.warn(
          'Configured REGISTRY_SPREADSHEET_ID not found, searching root folder.'
        );
      }
    }

    if (!spreadsheet) {
      const files = rootFolder.getFilesByName(
        CONFIG.REGISTRY_SPREADSHEET_NAME
      );

      if (files.hasNext()) {
        spreadsheet = SpreadsheetApp.open(files.next());

      } else {
        spreadsheet = SpreadsheetApp.create(
          CONFIG.REGISTRY_SPREADSHEET_NAME
        );

        const file = DriveApp.getFileById(spreadsheet.getId());

        rootFolder.addFile(file);
        DriveApp.getRootFolder().removeFile(file);
      }

      props.setProperty(
        'REGISTRY_SPREADSHEET_ID',
        spreadsheet.getId()
      );
    }

    const sheet = spreadsheet.getActiveSheet();

    // Setup headers if sheet is empty.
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

    // Append submission entry.
    sheet.appendRow([
      toLiteralSheetValue(manifest.submittedAt),
      toLiteralSheetValue(manifest.submissionId),
      toLiteralSheetValue(manifest.contributor.fullName),
      toLiteralSheetValue(manifest.contributor.email),
      toLiteralSheetValue(manifest.contributor.mobileNumber || '—'),
      toLiteralSheetValue(manifest.gallery.preference.toUpperCase()),
      toLiteralSheetValue(manifest.gallery.name),
      manifest.filesCount,
      toLiteralSheetValue(folderUrl),
      toLiteralSheetValue(manifest.gallery.storyNotes || ''),
      'Pending Review'
    ]);

  } catch (sheetErr) {
    console.error(
      'Non-fatal: Failed to update Google Sheet registry:',
      sheetErr
    );
  }
}

/**
 * Dispatches an email notification to the curator.
 */
function sendCuratorNotification(manifest, folderUrl) {
  try {
    const subject =
      `[High School Memories] New Submission: ${manifest.gallery.name} (${manifest.filesCount} photos)`;

    const mobileText =
      manifest.contributor.mobileNumber || 'Not provided';

    const notesText =
      manifest.gallery.storyNotes || 'None';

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

    console.info(
      `Notification email dispatched to ${CONFIG.NOTIFICATION_EMAIL}`
    );

  } catch (mailErr) {
    console.error(
      'Non-fatal: Failed to dispatch curator notification email:',
      mailErr
    );
  }
}

/**
 * Helper to construct standard JSON response.
 * Apps Script Web Apps do not support custom HTTP status codes.
 */
function createJsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
