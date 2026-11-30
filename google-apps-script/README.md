# High School Memories — Google Apps Script & Google Drive Integration Guide

This directory contains the production-grade serverless backend for the **High School Memories** photo submission system.

---

## 1. Designated Google Drive & Cloud Configuration

- **Target Root Folder**: `High School Memories Submissions`
- **Target Folder ID**: `1ProEnZ7oSFdJcWDii0ADKBgg6L7AwM1X`
- **Curator Notification Email**: `sksakibhsm@gmail.com`
- **Submission Registry**: `High School Memories - Submission Registry` (Google Sheet inside root folder)
- **Permissions**: **Restricted / Private**. The backend strictly maintains private access; submitted photographs and intake folders are never made public.

---

## 2. Architecture Overview

```mermaid
flowchart TD
    A["Client Browser (upload.html)"] -->|"Optimized JPEG Blobs + Metadata (POST)"| B["Google Apps Script Web App (Code.gs)"]
    B -->|"Validates Consent, Types, Honeypot"| B
    B -->|"Deduplicates & Rate Limits (CacheService)"| B
    B -->|"Archives into Intake Subfolder"| C["Google Drive (Folder: 1ProEnZ7oSFdJcWDii0ADKBgg6L7AwM1X)"]
    B -->|"Logs Submission Row"| D["Google Sheets Registry (Inside Target Folder)"]
    B -->|"Dispatches Intake Notification"| E["Curator Email (sksakibhsm@gmail.com)"]
```

1. **Client-side Preprocessing (`upload.js`)**:
   - Compresses large camera photos via HTML5 Canvas (max 2400px, JPEG quality 0.86).
   - Validates Full Name, Email, Optional Mobile Number, Gallery Selection, Consent, and Bot Honeypot.
2. **Backend Processing (`Code.gs`)**:
   - Concurrency locking with `LockService` (up to 30s).
   - Independent validation of metadata, consent, and media magic bytes (JPEG, PNG, WebP, GIF).
   - Enforces batch memory limit (35MB) and file limits (15MB per file, max 15 files).
   - Idempotency & deduplication via `CacheService` by `submissionId`.
   - Rate limiting per email (60-second window).
3. **Storage & Registry**:
   - Uses the designated folder `1ProEnZ7oSFdJcWDii0ADKBgg6L7AwM1X` as root.
   - Creates or locates the gallery subfolder (e.g. `JBNSTS Science Seminar`).
   - Creates an isolated intake folder: `YYYY-MM-DD_HH-mm_ContributorName_SubmissionID`.
   - Saves photographs and a `submission-manifest.json` backup file.
   - Logs details to `High School Memories - Submission Registry` spreadsheet.
   - Dispatches a curator email notification to `sksakibhsm@gmail.com`.
   - Returns a sanitized JSON confirmation to the client (without exposing private Drive folder URLs).

---

## 3. Step-by-Step Deployment Instructions

### Step 1: Create Google Apps Script Project
1. Open [Google Apps Script](https://script.google.com/home).
2. Click **+ New project**.
3. Rename the project to `High School Memories Intake Backend`.

### Step 2: Configure Script Properties (Recommended)
1. Click the **Project Settings** (gear icon ⚙️) in the left sidebar.
2. Scroll down to **Script Properties** and click **Add script property**:
   - **Property**: `ROOT_FOLDER_ID`
   - **Value**: `1ProEnZ7oSFdJcWDii0ADKBgg6L7AwM1X`
3. Click **Save script properties**.
   *(Note: `Code.gs` also has `1ProEnZ7oSFdJcWDii0ADKBgg6L7AwM1X` configured as the default fallback).*

### Step 3: Copy Code & Manifest
1. In the Apps Script code editor, open `Code.gs` and replace its entire contents with the code from [`google-apps-script/Code.gs`](file:///Users/sakibsk/Desktop/Programming/webdevlopment/HighschoolMemories/google-apps-script/Code.gs).
2. In **Project Settings**, ensure **"Show 'appsscript.json' manifest file in editor"** is checked.
3. Open `appsscript.json` in the editor and replace its contents with [`google-apps-script/appsscript.json`](file:///Users/sakibsk/Desktop/Programming/webdevlopment/HighschoolMemories/google-apps-script/appsscript.json):
   ```json
   {
     "timeZone": "Asia/Kolkata",
     "dependencies": {},
     "exceptionLogging": "STACKDRIVER",
     "runtimeVersion": "V8",
     "webapp": {
       "executeAs": "USER_DEPLOYING",
       "access": "ANYONE_ANONYMOUS"
     },
     "oauthScopes": [
       "https://www.googleapis.com/auth/drive",
       "https://www.googleapis.com/auth/spreadsheets",
       "https://www.googleapis.com/auth/script.send_mail"
     ]
   }
   ```

### Step 4: Deploy as a Web App
1. Click **Deploy** > **New deployment** (top right).
2. Select type: **Web app** (click the gear icon next to "Select type").
3. Configure the deployment:
   - **Description**: `Production Photo Intake API v1.2`
   - **Execute as**: `Me (your Google account)`
   - **Who has access**: `Anyone` *(Allows anonymous site visitors to submit photos)*
4. Click **Deploy**.
5. Grant authorizations when prompted (select your Google account, then click "Advanced" → "Go to High School Memories Intake Backend (unsafe)").
6. Copy the resulting **Web app URL** (ends in `/exec`).

### Step 5: Connect to the Frontend
Open [`upload.js`](file:///Users/sakibsk/Desktop/Programming/webdevlopment/HighschoolMemories/upload.js) in your repository and set `APPS_SCRIPT_URL`:

```javascript
APPS_SCRIPT_URL: 'https://script.google.com/macros/s/YOUR_DEPLOYED_SCRIPT_ID/exec',
```

Save and commit your changes to GitHub!

---

## 4. Security & CORS Notes

- **CORS Preflight**: The frontend sends payloads with `Content-Type: text/plain;charset=utf-8`. This bypasses browser `OPTIONS` preflight checks that Apps Script cannot answer.
- **Multi-Account Browser Note**: If a user is simultaneously logged into multiple Google accounts in the same browser, Google's auth redirect may occasionally intercept script requests. If this occurs, submitting in an incognito window or single-profile browser resolves it immediately.
- **Access Control**: Submitted files inherit private permissions from the target folder `1ProEnZ7oSFdJcWDii0ADKBgg6L7AwM1X`. They are never published directly without curator review.
