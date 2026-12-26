const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PORT = Number(process.env.PORT) || 3000;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID ||
  "1015258573255-j6338k8ebjk60qqge38bqsqdv64sf8tt.apps.googleusercontent.com";
const FRONTEND_URL = process.env.FRONTEND_URL ||
  "https://divyaps3054-hub.github.io/Poongodi-Farms/";
const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
const RECORDS_FILE = path.join(DATA_DIR, "records.json");
const ACCOUNTS_FILE = path.join(DATA_DIR, "accounts.json");
const RECORDS_BACKUP_FILE = `${RECORDS_FILE}.bak`;
const ACCOUNTS_BACKUP_FILE = `${ACCOUNTS_FILE}.bak`;
const YEAR_ARCHIVE_DIR = path.join(DATA_DIR, "yearly-records");
const SUPABASE_URL = String(
  process.env.SUPABASE_URL && process.env.SUPABASE_URL.startsWith("http")
    ? process.env.SUPABASE_URL
    : "https://tslrqgojisjqeyrnqdeg.supabase.co"
)
  .replace(/\/rest\/v1\/?$/, "")
  .replace(/\/$/, "");
const SUPABASE_SERVICE_ROLE_KEY = String(
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SECRET_KEY ||
  ""
)
  .trim()
  .replace(/^['"]|['"]$/g, "")
  .replace(/\/rest\/v1\/?$/, "");
const SUPABASE_ANON_KEY = String(
  process.env.SUPABASE_ANON_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  ""
)
  .trim()
  .replace(/^['"]|['"]$/g, "");

if (!SUPABASE_ANON_KEY) {
  console.error("Supabase Auth is not configured. Set SUPABASE_ANON_KEY in Render.");
}

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(YEAR_ARCHIVE_DIR, { recursive: true });
if (!fs.existsSync(RECORDS_FILE) && !fs.existsSync(RECORDS_BACKUP_FILE)) {
  fs.writeFileSync(RECORDS_FILE, "[]", "utf8");
}
if (!fs.existsSync(ACCOUNTS_FILE) && !fs.existsSync(ACCOUNTS_BACKUP_FILE)) {
  fs.writeFileSync(ACCOUNTS_FILE, process.env.FARM_USERS || "[]", "utf8");
}

function readJsonWithBackup(filePath, backupPath, fallback) {
  for (const candidate of [filePath, backupPath]) {
    try {
      return JSON.parse(fs.readFileSync(candidate, "utf8"));
    } catch {
      // Try the backup before failing so a damaged primary file does not hide data.
    }
  }
  return fallback;
}

function localReadRecords() {
  const records = readJsonWithBackup(RECORDS_FILE, RECORDS_BACKUP_FILE, null);
  const archived = [];
  for (const file of fs.readdirSync(YEAR_ARCHIVE_DIR)) {
    if (!file.endsWith(".json")) continue;
    const yearRecords = readJsonWithBackup(path.join(YEAR_ARCHIVE_DIR, file), "", []);
    if (Array.isArray(yearRecords)) archived.push(...yearRecords);
  }
  if (!Array.isArray(records)) return archived;
  if (records.length === 0 && archived.length > 0) return archived;
  return records;
}

function supabaseError(status, code, message) {
  const error = new Error(message || "Supabase request failed");
  error.status = status;
  error.code = code;
  return error;
}

async function supabaseAuthRequest(endpoint, options = {}) {
  if (!SUPABASE_ANON_KEY) {
    throw supabaseError(503, "auth_not_configured", "Supabase Auth is not configured.");
  }
  let response;
  try {
    response = await fetch(`${SUPABASE_URL}/auth/v1/${endpoint}`, {
      method: options.method || "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
        ...((options.accessToken || SUPABASE_ANON_KEY.startsWith("eyJ"))
          ? { Authorization: `Bearer ${options.accessToken || SUPABASE_ANON_KEY}` }
          : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw supabaseError(503, "auth_unavailable", "Supabase Auth is temporarily unavailable.");
  }
  const responseText = await response.text();
  let payload = {};
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch {
    throw supabaseError(502, "invalid_auth_response", "Supabase Auth returned an invalid response.");
  }
  if (!response.ok) {
    const errorCode = String(payload.code || payload.error_code || payload.error || "");
    const errorMessage = String(payload.msg || payload.message || payload.error_description || "");
    console.error("Supabase Auth API rejected request:", {
      endpoint: endpoint.split("?")[0],
      status: response.status,
      code: errorCode,
      message: errorMessage.slice(0, 300),
    });
    throw supabaseError(
      response.status,
      errorCode,
      errorMessage
    );
  }
  return payload;
}

async function supabaseRequest(pathname, accessToken, options = {}) {
  if (!SUPABASE_ANON_KEY || !accessToken) {
    throw supabaseError(503, "database_auth_not_configured", "Authenticated database access is not configured.");
  }
  let response;
  try {
    response = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
      ...options,
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
  } catch {
    throw supabaseError(503, "database_unavailable", "Farm data is temporarily unavailable.");
  }
  const responseText = await response.text();
  if (!response.ok) {
    console.error("Supabase database request failed:", response.status);
    throw supabaseError(response.status, "database_request_failed", "Farm data could not be loaded or saved.");
  }
  return responseText ? JSON.parse(responseText) : null;
}

async function supabaseAdminRequest(pathname, options = {}) {
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    throw supabaseError(503, "data_migration_not_configured", "Legacy farm data migration is not configured.");
  }
  let response;
  try {
    response = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
      ...options,
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
  } catch {
    throw supabaseError(503, "database_unavailable", "Farm data migration could not connect to Supabase.");
  }
  const responseText = await response.text();
  if (!response.ok) {
    console.error("Supabase legacy migration failed:", response.status);
    throw supabaseError(502, "data_migration_failed", "Legacy farm data could not be migrated.");
  }
  return responseText ? JSON.parse(responseText) : null;
}

async function readRecords(accessToken) {
  const rows = await supabaseRequest(
    "farm_records?select=record&order=record_date.asc",
    accessToken
  );
  if (rows.length) return rows.map((row) => row.record);
  const legacyRecords = localReadRecords();
  if (legacyRecords.length) {
    await writeRecords(legacyRecords);
    return legacyRecords;
  }
  return [];
}

async function writeRecords(records, changedRecord = null, deletedId = null, accessToken = null) {
  const content = JSON.stringify(records, null, 2);
  const tempFile = `${RECORDS_FILE}.tmp`;
  fs.writeFileSync(tempFile, content, "utf8");
  fs.renameSync(tempFile, RECORDS_FILE);
  fs.copyFileSync(RECORDS_FILE, RECORDS_BACKUP_FILE);
  for (const file of fs.readdirSync(YEAR_ARCHIVE_DIR)) {
    if (file.endsWith(".json")) fs.unlinkSync(path.join(YEAR_ARCHIVE_DIR, file));
  }
  const recordsByYear = new Map();
  records.forEach((record) => {
    const year = String(record.date || record.createdAt || "").slice(0, 4);
    if (!/^\d{4}$/.test(year)) return;
    if (!recordsByYear.has(year)) recordsByYear.set(year, []);
    recordsByYear.get(year).push(record);
  });
  for (const [year, yearRecords] of recordsByYear) {
    fs.writeFileSync(
      path.join(YEAR_ARCHIVE_DIR, `${year}.json`),
      JSON.stringify(yearRecords, null, 2),
      "utf8"
    );
  }
  if (changedRecord || deletedId) {
    if (!accessToken) {
      throw supabaseError(401, "auth_required", "Sign in before changing farm records.");
    }
    if (deletedId) {
      await supabaseRequest(
        `farm_records?id=eq.${encodeURIComponent(deletedId)}`,
        accessToken,
        { method: "DELETE" }
      );
    }
    if (changedRecord) {
      const databaseRecord = {
        ...changedRecord,
        updatedAt: normalizeRecordTimestamp(changedRecord.updatedAt),
      };
      await supabaseRequest("farm_records", accessToken, {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          id: changedRecord.id,
          record: databaseRecord,
          record_date: normalizeRecordDate(databaseRecord.date),
          user_name: databaseRecord.user,
          updated_at: databaseRecord.updatedAt,
        }),
      });
    }
  } else if (records.length) {
      await supabaseAdminRequest("farm_records", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(records.map((record) => {
          const databaseRecord = {
            ...record,
            updatedAt: normalizeRecordTimestamp(record.updatedAt),
          };
          return {
            id: databaseRecord.id,
            record: databaseRecord,
            record_date: normalizeRecordDate(databaseRecord.date),
            user_name: databaseRecord.user,
            updated_at: databaseRecord.updatedAt,
          };
        })),
      });
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": process.env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  response.end(JSON.stringify(body));
}

function sendFile(response, filePath) {
  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".png": "image/png",
  };
  const contentType = contentTypes[path.extname(filePath)] || "application/octet-stream";
  response.writeHead(200, { "Content-Type": contentType });
  response.end(fs.readFileSync(filePath));
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) reject(new Error("Request body is too large"));
    });
    request.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    request.on("error", reject);
  });
}

function validateRecord(record) {
  if (!record || typeof record !== "object" || !record.date || !record.user) {
    return "date and user are required";
  }
  return null;
}

function normalizeRecordDate(value) {
  const text = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return "";
}

function normalizeRecordTimestamp(value) {
  const text = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(text)) {
    return text;
  }
  return new Date().toISOString();
}

let accounts = readJsonWithBackup(ACCOUNTS_FILE, ACCOUNTS_BACKUP_FILE, []);
if (!Array.isArray(accounts)) accounts = [];
if (process.env.FARM_USERS) {
  let configuredAccounts;
  try {
    configuredAccounts = JSON.parse(process.env.FARM_USERS);
  } catch {
    console.error("FARM_USERS is not valid JSON; login alerts will use the saved account list only.");
  }
  if (Array.isArray(configuredAccounts)) {
    accounts.push(...configuredAccounts.filter((account) => account && typeof account === "object"));
  }
}
function accountForEmail(email) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!normalizedEmail || !Array.isArray(accounts)) return null;
  return accounts.find((account) =>
    [account.email, account.googleEmail]
      .some((candidate) => String(candidate || "").trim().toLowerCase() === normalizedEmail)
  ) || null;
}

function responseSession(authSession) {
  if (!authSession || !authSession.access_token || !authSession.refresh_token) {
    throw supabaseError(502, "invalid_auth_response", "Supabase Auth did not return a valid session.");
  }
  const expiresIn = Number(authSession.expires_in) || 3600;
  return {
    access_token: authSession.access_token,
    refresh_token: authSession.refresh_token,
    expires_in: expiresIn,
    expires_at: Number(authSession.expires_at) || Math.floor(Date.now() / 1000) + expiresIn,
    token_type: authSession.token_type || "bearer",
  };
}

async function authenticatedFarmUser(request) {
  const header = request.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  const accessToken = header.slice(7);
  if (!accessToken) return null;
  let user;
  try {
    user = await supabaseAuthRequest("user", {
      method: "GET",
      accessToken,
    });
  } catch (error) {
    if (error.status === 401 || error.status === 403) return null;
    throw error;
  }
  if (!user || !user.email) return null;
  return {
    user: "PRS",
    email: user.email,
    account: accountForEmail(user.email),
    accessToken,
    canEdit: true,
  };
}

async function notifyLogin(account, request) {
  if (!account || !process.env.RESEND_API_KEY || !account.email) return;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.LOGIN_ALERT_FROM || "Poongodi Farms <onboarding@resend.dev>",
      to: [account.email],
      subject: `Farm login: ${account.user}`,
      text: `${account.user} signed in with ${account.email} from ${request.headers["user-agent"] || "unknown device"}.`,
    }),
  });
  if (!response.ok) console.error("Login notification failed:", await response.text());
}

function authFailureMessage(error, flow) {
  const code = String(error.code || "").toLowerCase();
  const providerMessage = String(error.message || "").toLowerCase();
  if (code === "auth_not_configured") {
    return { status: 503, message: "Supabase Auth is not configured on the backend. Set SUPABASE_ANON_KEY in Render." };
  }
  if (flow === "signup") {
    if (
      ["user_already_exists", "email_exists", "identity_already_exists"].includes(code) ||
      /already (registered|exists)/i.test(providerMessage)
    ) {
      return {
        status: 409,
        message: "An account already exists for this email. Sign in using its existing authentication method.",
      };
    }
    if (code.includes("weak_password") || providerMessage.includes("password")) {
      return { status: 400, message: "Password does not meet the Supabase password requirements." };
    }
    if (error.status === 400 || error.status === 422) {
      return { status: 400, message: "Unable to create the account. Check the email and password requirements, or try signing in if you already have an account." };
    }
  }
  if (flow === "password") {
    if (code.includes("email_not_confirmed") || providerMessage.includes("email not confirmed")) {
      return { status: 403, message: "This account's email is not verified. Verify it in Supabase Auth, then try again." };
    }
    if (error.status === 400 || error.status === 401 || code.includes("invalid_credentials")) {
      return { status: 401, message: "Invalid email or password." };
    }
  }
  if (flow === "password-update") {
    if (error.status === 400 || error.status === 422 || code.includes("weak_password")) {
      return { status: 400, message: "Password does not meet the Supabase password requirements." };
    }
    if (error.status === 401 || error.status === 403) {
      return { status: 401, message: "This reset link is invalid or expired. Request a new link." };
    }
  }
  if (flow === "google" && [400, 401, 403].includes(error.status)) {
    return {
      status: 401,
      message: "Google verified your account, but Supabase rejected the sign-in. In Supabase Auth > Providers > Google, enable Google and use the same OAuth client ID and secret. If new sign-ups are disabled, add this email under Authentication > Users first.",
    };
  }
  if (error.status === 429) {
    return { status: 429, message: "Too many attempts. Please wait and try again." };
  }
  console.error("Supabase authentication request failed:", error.status || "network", code || "unknown");
  return { status: 503, message: "Authentication is temporarily unavailable. Please try again later." };
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  const parts = url.pathname.split("/").filter(Boolean);

  try {
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Origin": process.env.ALLOWED_ORIGIN || "*",
        "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      });
      return response.end();
    }
    if (request.method === "GET" && url.pathname === "/api/auth/status") {
      return sendJson(response, 200, {
        configured: Boolean(SUPABASE_URL && SUPABASE_ANON_KEY),
        googleConfigured: Boolean(GOOGLE_CLIENT_ID),
        googleClientId: GOOGLE_CLIENT_ID,
        supabaseUrlConfigured: Boolean(process.env.SUPABASE_URL),
      });
    }
    if (request.method === "POST" && url.pathname === "/api/signup") {
      const body = await readBody(request);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(response, 400, { error: "Enter a valid email address." });
      }
      if (password.length < 8) {
        return sendJson(response, 400, { error: "Password must be at least 8 characters." });
      }
      try {
        const authSession = await supabaseAuthRequest(
          `signup?redirect_to=${encodeURIComponent(FRONTEND_URL)}`,
          { body: { email, password } }
        );
        if (authSession.access_token && authSession.refresh_token) {
          return sendJson(response, 201, {
            user: "PRS",
            canEdit: true,
            email,
            session: responseSession(authSession),
          });
        }
        return sendJson(response, 202, { confirmationRequired: true });
      } catch (error) {
        const failure = authFailureMessage(error, "signup");
        return sendJson(response, failure.status, { error: failure.message });
      }
    }
    if (request.method === "POST" && url.pathname === "/api/login") {
      const body = await readBody(request);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) {
        return sendJson(response, 401, { error: "Invalid email or password." });
      }
      try {
        const authSession = await supabaseAuthRequest("token?grant_type=password", {
          body: { email, password },
        });
        const account = accountForEmail(email);
        void notifyLogin(account, request).catch((error) =>
          console.error("Login notification failed:", error)
        );
        return sendJson(response, 200, {
          user: "PRS",
          canEdit: true,
          email,
          session: responseSession(authSession),
        });
      } catch (error) {
        const failure = authFailureMessage(error, "password");
        return sendJson(response, failure.status, { error: failure.message });
      }
    }

    if (request.method === "POST" && url.pathname === "/api/auth/password/recovery") {
      const body = await readBody(request);
      const email = String(body.email || "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(response, 400, { error: "Enter a valid email address." });
      }
      try {
        await supabaseAuthRequest(
          `recover?redirect_to=${encodeURIComponent(FRONTEND_URL)}`,
          { body: { email } }
        );
        return sendJson(response, 200, { success: true });
      } catch (error) {
        const failure = authFailureMessage(error, "password-recovery");
        return sendJson(response, failure.status, { error: failure.message });
      }
    }

    if (request.method === "POST" && url.pathname === "/api/auth/password/update") {
      const body = await readBody(request);
      const farmUser = await authenticatedFarmUser(request);
      if (!farmUser) {
        return sendJson(response, 401, { error: "This reset link is invalid or expired. Request a new link." });
      }
      const password = String(body.password || "");
      if (password.length < 8) {
        return sendJson(response, 400, { error: "Password must be at least 8 characters." });
      }
      try {
        await supabaseAuthRequest("user", {
          method: "PUT",
          accessToken: farmUser.accessToken,
          body: { password },
        });
        return sendJson(response, 200, { success: true });
      } catch (error) {
        const failure = authFailureMessage(error, "password-update");
        return sendJson(response, failure.status, { error: failure.message });
      }
    }

    if (request.method === "POST" && url.pathname === "/api/auth/refresh") {
      const body = await readBody(request);
      const refreshToken = String(body.refresh_token || "");
      if (!refreshToken) return sendJson(response, 401, { error: "Your session expired. Please sign in again." });
      try {
        const authSession = await supabaseAuthRequest("token?grant_type=refresh_token", {
          body: { refresh_token: refreshToken },
        });
        return sendJson(response, 200, { session: responseSession(authSession) });
      } catch (error) {
        if (error.status === 400 || error.status === 401) {
          return sendJson(response, 401, { error: "Your session expired. Please sign in again." });
        }
        const failure = authFailureMessage(error, "refresh");
        return sendJson(response, failure.status, { error: failure.message });
      }
    }

    if (request.method === "POST" && url.pathname === "/api/auth/google/token") {
      const body = await readBody(request);
      let profile;
      try {
        const tokenResponse = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(body.credential || "")}`);
        if (!tokenResponse.ok) {
          return sendJson(response, 401, {
            error: "Google rejected this sign-in token. Check that the Google OAuth client allows https://divyaps3054-hub.github.io and matches the app's client ID.",
          });
        }
        profile = await tokenResponse.json();
      } catch {
        return sendJson(response, 503, { error: "Google sign-in is temporarily unavailable. Please try again." });
      }
      const emailVerified = profile.email_verified === true ||
        String(profile.email_verified || "").toLowerCase() === "true";
      if (profile.aud !== GOOGLE_CLIENT_ID) {
        return sendJson(response, 401, {
          error: "Google OAuth client ID does not match the backend. Set the same client ID in Render and backend-config.js.",
        });
      }
      if (!emailVerified || !profile.email) {
        return sendJson(response, 401, {
          error: "Google did not confirm this account's email address. Try a verified Google account.",
        });
      }
      const account = accountForEmail(profile.email);
      try {
        const authSession = await supabaseAuthRequest("token?grant_type=id_token", {
          body: { provider: "google", id_token: body.credential },
        });
        void notifyLogin(account, request).catch((error) =>
          console.error("Login notification failed:", error)
        );
        return sendJson(response, 200, {
          user: "PRS",
          canEdit: true,
          session: responseSession(authSession),
        });
      } catch (error) {
        const failure = authFailureMessage(error, "google");
        return sendJson(response, failure.status, { error: failure.message });
      }
    }

    if (request.method === "POST" && url.pathname === "/api/logout") {
      const header = request.headers.authorization || "";
      const accessToken = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (accessToken) {
        try {
          await supabaseAuthRequest("logout?scope=local", {
            accessToken,
            body: {},
          });
        } catch (error) {
          console.error("Supabase logout failed:", error.status || "network");
        }
      }
      return sendJson(response, 200, { success: true });
    }

    if (url.pathname === "/api/records" && request.method === "GET") {
      const farmUser = await authenticatedFarmUser(request);
      if (!farmUser) return sendJson(response, 401, { error: "Your session is invalid or expired. Please sign in again." });
      return sendJson(response, 200, await readRecords(farmUser.accessToken));
    }

    if (parts[0] === "api" && parts[1] === "records" && request.method === "POST") {
      const body = await readBody(request);
      const farmUser = await authenticatedFarmUser(request);
      if (!farmUser) return sendJson(response, 401, { error: "Your session is invalid or expired. Please sign in again." });
      body.user = farmUser.user;
      const validationError = validateRecord(body);
      if (validationError) return sendJson(response, 400, { error: validationError });
      const records = await readRecords(farmUser.accessToken);
      if (records.some((record) => record.date === normalizeRecordDate(body.date))) {
        return sendJson(response, 409, {
          error: "A daily record already exists for this date. Refresh and edit that record instead of adding a duplicate.",
        });
      }
      const recordId = typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `record-${Date.now()}-${crypto.randomBytes(8).toString("hex")}`;
      const normalizedDate = normalizeRecordDate(body.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) {
        return sendJson(response, 400, { error: "Date must be in YYYY-MM-DD format" });
      }
      const record = {
        ...body,
        date: normalizedDate,
        id: recordId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      records.push(record);
      await writeRecords(records, record, null, farmUser.accessToken);
      return sendJson(response, 201, record);
    }

    if (parts[0] === "api" && parts[1] === "records" && parts[2] && request.method === "PUT") {
      const body = await readBody(request);
      const farmUser = await authenticatedFarmUser(request);
      if (!farmUser) return sendJson(response, 401, { error: "Your session is invalid or expired. Please sign in again." });
      const records = await readRecords(farmUser.accessToken);
      const index = records.findIndex((record) => record.id === parts[2]);
      if (index < 0) return sendJson(response, 404, { error: "Record not found" });
      const normalizedDate = normalizeRecordDate(body.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) {
        return sendJson(response, 400, { error: "Date must be in YYYY-MM-DD format" });
      }
      if (normalizedDate !== records[index].date &&
          records.some((record, recordIndex) => recordIndex !== index && record.date === normalizedDate)) {
        return sendJson(response, 409, { error: "Another daily record already exists for this date." });
      }
      records[index] = {
        ...records[index],
        ...body,
        user: farmUser.user,
        date: normalizedDate,
        id: records[index].id,
        updatedAt: new Date().toISOString(),
      };
      await writeRecords(records, records[index], null, farmUser.accessToken);
      return sendJson(response, 200, records[index]);
    }

    if (parts[0] === "api" && parts[1] === "records" && parts[2] && request.method === "DELETE") {
      const farmUser = await authenticatedFarmUser(request);
      if (!farmUser) return sendJson(response, 401, { error: "Your session is invalid or expired. Please sign in again." });
      const records = await readRecords(farmUser.accessToken);
      const nextRecords = records.filter((record) => record.id !== parts[2]);
      if (nextRecords.length === records.length) return sendJson(response, 404, { error: "Record not found" });
      await writeRecords(nextRecords, null, parts[2], farmUser.accessToken);
      return sendJson(response, 204, {});
    }

    if (request.method === "GET") {
      if (url.pathname === "/" && request.headers.host && request.headers.host.includes("onrender.com")) {
        response.writeHead(302, { Location: FRONTEND_URL });
        return response.end();
      }
      const publicFiles = {
        "/": "index.html",
        "/index.html": "index.html",
        "/logo.png": "logo.png",
        "/backend-config.js": "backend-config.js",
      };
      const requestedFile = publicFiles[url.pathname];
      const filePath = requestedFile ? path.join(ROOT, requestedFile) : "";
      if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        return sendFile(response, filePath);
      }
    }

    sendJson(response, 404, { error: "Not found" });
  } catch (error) {
    console.error(error);
    sendJson(response, 500, { error: "The server could not complete the request. Please try again later." });
  }
});

server.listen(PORT, () => {
  console.log(`Poongodi Farms is running at http://localhost:${PORT}`);
});
