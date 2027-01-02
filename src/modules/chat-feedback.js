// Service-interface layer batch 1: feedback handlers extracted verbatim
// from src/index.js. Protocol, auth, rate-limit order, SQL and replies are
// unchanged; ctx injects the room primitives (quota gate, rate limiter,
// text cleaning/blocking, attachment serialization, send).
import { verifiedClient } from "./chat-reactions.js";

const KINDS = ["bug", "feature", "other"];
const LIST_SQL = "SELECT id, name, kind, text, ts, done FROM feedback ORDER BY done ASC, id DESC LIMIT 100";

export function handleFeedback(ctx, att, msg) {
  if (ctx.quotaGate(4, "问题反馈")) return;
  const kind = KINDS.includes(msg.kind) ? msg.kind : "other";
  const text = ctx.clean(msg.text, 500);
  if (!text) return;
  if (ctx.textBlocked(text)) { ctx.send({ type: "error", text: "这类内容不能发" }); return; }
  if (!ctx.rateOk("fbAt", 3, 60000)) {
    ctx.serialize();
    ctx.send({ type: "error", text: "反馈太频繁了，歇一会儿" });
    return;
  }
  ctx.serialize();
  ctx.db.execute("admin", "insert_feedback",
    "INSERT INTO feedback (name, kind, text, ts, client_id) VALUES (?, ?, ?, ?, ?)",
    att.name, kind, text, Date.now(), verifiedClient(att));
  ctx.send({ type: "feedback_ok" });
}

export function handleFeedbackList(ctx, att) {
  if (!att.admin) return;
  const rows = ctx.db.queryAll("admin", "select_feedback", LIST_SQL);
  ctx.send({ type: "feedback_list", rows });
}

export function handleFeedbackDone(ctx, att, msg) {
  if (!att.admin) return;
  ctx.db.execute("admin", "update_feedback",
    "UPDATE feedback SET done = 1 - done WHERE id = ?", Number(msg.id));
  const rows = ctx.db.queryAll("admin", "select_feedback", LIST_SQL);
  ctx.send({ type: "feedback_list", rows });
}
