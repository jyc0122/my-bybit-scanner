import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const inputPath = resolve(process.argv[2] || "automation-state/latest.json");
const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
const chatId = process.env.TELEGRAM_CHAT_ID?.trim();

if (!token || !chatId) {
  console.log("Telegram secrets are not configured; skipping notification.");
  process.exit(0);
}

const latest = JSON.parse(await readFile(inputPath, "utf8"));
const opportunities = Array.isArray(latest.opportunities)
  ? [...latest.opportunities].sort((left, right) => {
      const leftLrc21 = Number(left.selectedLrc21);
      const rightLrc21 = Number(right.selectedLrc21);
      if (!Number.isFinite(leftLrc21)) return Number.isFinite(rightLrc21) ? 1 : 0;
      if (!Number.isFinite(rightLrc21)) return -1;
      return rightLrc21 - leftLrc21;
    })
  : [];

if (!latest.notify || opportunities.length === 0) {
  console.log("No LRC21 structure opportunities; skipping Telegram notification.");
  process.exit(0);
}

const sideLabel = (side) => side === "long" ? "多" : side === "short" ? "空" : side;
const angle = (value) => Number.isFinite(Number(value)) ? `${Number(value).toFixed(2)}°` : "—";
const header = `OKX LRC21 结构机会 | ${latest.date} ${latest.time} SGT`;
const lines = opportunities.map((item) => [
  item.symbol,
  `${item.selectedTimeframe}${sideLabel(item.side)}机会`,
  `LRC21 ${angle(item.selectedLrc21)} | ${item.structure}`,
].join(" | "));

const messages = [];
let current = header;
for (const line of lines) {
  const next = `${current}\n${line}`;
  if (next.length > 3900) {
    messages.push(current);
    current = `${header}（续）\n${line}`;
  } else {
    current = next;
  }
}
messages.push(current);

const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;
for (const text of messages) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(30_000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    throw new Error(`Telegram sendMessage failed: ${payload.description || response.statusText}`);
  }
}

console.log(`Sent ${opportunities.length} LRC21 structure opportunity pair(s) in ${messages.length} Telegram message(s).`);
