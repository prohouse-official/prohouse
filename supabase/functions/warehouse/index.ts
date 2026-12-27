// Same custom employee-session pattern as functions/forms/index.ts.
// Server-only service-role transport; no new anonymous table/RPC privileges.
import { createClient } from "npm:@supabase/supabase-js@2.121.0";

const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const allowedOrigins = new Set((Deno.env.get("WAREHOUSE_ALLOWED_ORIGINS") || "https://prohouse-ashen.vercel.app").split(",").map(s => s.trim()).filter(Boolean));
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const actions = new Set(["overview", "opening_save", "opening_approve", "receipt_save", "receipt_post", "receipt_reverse"]);
const ownerOnly = new Set(["opening_approve", "receipt_reverse"]);

function headers(origin: string | null) {
  return {
    ...(origin && allowedOrigins.has(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
    "Vary": "Origin", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-session-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json", "Cache-Control": "no-store",
  };
}
function respond(origin: string | null, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) });
}

Deno.serve(async req => {
  const origin = req.headers.get("origin");
  if (origin && !allowedOrigins.has(origin)) return respond(origin, { error: "هذا المصدر غير مصرح", code: "origin_denied" }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers(origin) });
  if (req.method !== "POST") return respond(origin, { error: "استخدم POST", code: "method_not_allowed" }, 405);
  const token = req.headers.get("x-session-token") || "";
  if (!token || token.length > 512) return respond(origin, { error: "لازم تسجل دخول", code: "session_required" }, 401);
  const { data: session, error: sessionError } = await admin.from("sessions")
    .select("employee_id,employees!inner(id,name,active,role)").eq("token", token)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (sessionError) return respond(origin, { error: "تعذر التحقق من جلسة الدخول", code: "session_check_failed" }, 503);
  const employeeValue = session?.employees;
  const employee = (Array.isArray(employeeValue) ? employeeValue[0] : employeeValue) as { id: string; active: boolean; role: string } | undefined;
  if (!session || !employee?.active) return respond(origin, { error: "جلسة الدخول انتهت", code: "session_expired" }, 401);
  if (!["owner", "accountant", "chef"].includes(employee.role)) return respond(origin, { error: "ما عندك صلاحية للمخزون", code: "role_denied" }, 403);
  let body: Record<string, unknown>;
  try {
    if (Number(req.headers.get("content-length") || 0) > 1_000_000) return respond(origin, { error: "الطلب كبير", code: "payload_too_large" }, 413);
    const text = await req.text();
    if (new TextEncoder().encode(text).byteLength > 1_000_000) return respond(origin, { error: "الطلب كبير", code: "payload_too_large" }, 413);
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid body");
    body = parsed;
  } catch { return respond(origin, { error: "صيغة الطلب غير صالحة", code: "invalid_json" }, 400); }
  const action = String(body.action || "");
  if (!actions.has(action)) return respond(origin, { error: "إجراء مخزون غير معروف", code: "unknown_action" }, 400);
  if (action !== "overview" && !["owner", "chef"].includes(employee.role)) return respond(origin, { error: "حساب المحاسب للقراءة فقط", code: "readonly" }, 403);
  if (ownerOnly.has(action) && employee.role !== "owner") return respond(origin, { error: "هذا الإجراء للمالك فقط", code: "owner_required" }, 403);
  let args: Record<string, unknown>;
  switch (action) {
    case "overview": args = { p_location: body.p_location || "main_warehouse", p_as_of: body.p_as_of || null }; break;
    case "opening_save": case "receipt_save": args = { p_row: body.p_row }; break;
    case "receipt_reverse": args = { p_id: body.p_id, p_revision: body.p_revision, p_idempotency_key: body.idempotency_key, p_reason: body.reason }; break;
    default: args = { p_id: body.p_id, p_revision: body.p_revision, p_idempotency_key: body.idempotency_key };
  }
  // A new client per request prevents one employee's session header leaking into another request.
  // The database verifies this token again; gateway role checks do not replace database authorization.
  const scoped = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { "x-session-token": token } },
  });
  const { data, error } = await scoped.rpc(`warehouse_${action}`, args);
  if (error) {
    const code = error.code || "warehouse_failed";
    const status = code === "28000" ? 401 : code === "42501" ? 403 : ["40001", "23505", "55000"].includes(code) ? 409 : code.startsWith("22") ? 400 : 500;
    return respond(origin, { error: status < 500 ? error.message : "تعذر تنفيذ إجراء المخزون", code }, status);
  }
  return respond(origin, data);
});
