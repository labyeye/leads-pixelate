// 0-100: how worth calling a lead is right now. Worked out on read, so it is always current.
const SOURCE = {
  Website: 15, WhatsApp: 15, "Google Ads": 15,
  IndiaMART: 12, TradeIndia: 12, Justdial: 12,
  Facebook: 8, Instagram: 8, Meta: 8, LinkedIn: 8,
  Manual: 5,
};
const DAY = 864e5;

function leadScore(l, now = Date.now()) {
  if (["WON", "DROP"].includes(l.status)) return { score: null, reasons: [] };
  const reasons = [];
  let score = 0;
  const add = (points, why) => {
    score += points;
    if (why) reasons.push(why);
  };
  if (l.contactTag === "HOT") add(30, "Tagged HOT");
  else if (l.contactTag === "WARM") add(15, "Tagged WARM");
  add(SOURCE[l.source] || 5, SOURCE[l.source] >= 15 ? `Came from ${l.source}` : "");
  if (Number(l.expectedValue) > 0 || /\d/.test(l.budget || "")) add(10, "Budget known");
  if (l.purchaseTimeline === "immediate") add(15, "Wants to buy now");
  else if (l.purchaseTimeline === "1-3 months") add(8, "Buying in 1-3 months");
  if (l.lastReplyAt && now - new Date(l.lastReplyAt) < 7 * DAY) add(15, "Replied on WhatsApp this week");
  if (/^(QUOTATION|VISIT)/.test(l.status || "")) add(15, "Quotation or visit stage");
  else if (/^DISCUSSION/.test(l.status || "")) add(8, "In discussion");
  const age = now - new Date(l.createdAt || 0);
  if (age < 2 * DAY) add(10, "New lead");
  else if (age < 7 * DAY) add(5);
  return { score: Math.min(100, score), reasons };
}

module.exports = { leadScore };
