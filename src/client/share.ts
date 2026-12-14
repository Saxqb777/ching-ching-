// 1080x1350 share card: the climb as a stack of bars, the prize, the host's parting line.
import { LADDER, SAFE_LEVELS, fmtAED } from "@/lib/ladder";

export type CardData = {
  prize: number;
  reached: number; // highest level answered correctly
  outcome: "won" | "lost" | "walked" | "timeout";
  fellAt?: number;
  quote?: string;
  name?: string | null;
  mode: string;
  date: string;
};

function fontVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function wrap(g: CanvasRenderingContext2D, text: string, maxW: number) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (g.measureText(t).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

export async function drawCard(d: CardData): Promise<HTMLCanvasElement> {
  await document.fonts?.ready;
  const W = 1080, H = 1350;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const display = fontVar("--font-display", "Impact, sans-serif");
  const body = fontVar("--font-body", "system-ui, sans-serif");
  const arabic = fontVar("--font-arabic", "sans-serif");

  // ground
  g.fillStyle = "#0A1220";
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(760, 520, 40, 760, 520, 720);
  glow.addColorStop(0, "rgba(217,169,62,0.28)");
  glow.addColorStop(1, "rgba(10,18,32,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);
  // lattice watermark
  g.save();
  g.strokeStyle = "rgba(242,223,167,0.06)";
  g.lineWidth = 2;
  for (let y = 0; y < H; y += 120)
    for (let x = 0; x < W; x += 120) {
      g.beginPath();
      for (let k = 0; k < 2; k++) {
        const a0 = (k * Math.PI) / 4;
        for (let i = 0; i <= 4; i++) {
          const a = a0 + Math.PI / 4 + (i * Math.PI) / 2;
          const px = x + 60 + 34 * Math.cos(a), py = y + 60 + 34 * Math.sin(a);
          i ? g.lineTo(px, py) : g.moveTo(px, py);
        }
      }
      g.stroke();
    }
  g.restore();
  // frame
  g.strokeStyle = "rgba(242,223,167,0.5)";
  g.lineWidth = 2;
  g.strokeRect(36, 36, W - 72, H - 72);

  // wordmark
  g.fillStyle = "#F2DFA7";
  g.font = `500 30px ${body}`;
  g.fillText("Who will be", 84, 128);
  g.fillStyle = "#D9A93E";
  g.font = `900 112px ${display}`;
  g.fillText("CHING CHING", 80, 230);
  g.fillStyle = "rgba(242,223,167,0.7)";
  g.font = `500 34px ${arabic}`;
  g.textAlign = "right";
  g.direction = "rtl";
  g.fillText("مَن سيصبح تشينغ تشينغ؟", W - 84, 128);
  g.direction = "ltr";
  g.textAlign = "left";

  // the stack of 15 bars
  const bx = 690, by = 1100, bw = 260, bh = 38, gap = 8;
  for (let L = 1; L <= 15; L++) {
    const y = by - (L - 1) * (bh + gap);
    const w = L === 15 ? bw * 0.7 : bw;
    const x = bx + (bw - w) / 2;
    const inset = 14;
    g.beginPath();
    g.moveTo(x, y + bh);
    g.lineTo(x + w, y + bh);
    g.lineTo(x + w - inset, y);
    g.lineTo(x + inset, y);
    g.closePath();
    const lit = L <= d.reached;
    if (lit) {
      const gr = g.createLinearGradient(0, y, 0, y + bh);
      gr.addColorStop(0, "#FFE3A0");
      gr.addColorStop(0.45, "#E2AE45");
      gr.addColorStop(1, "#9A6E22");
      g.fillStyle = gr;
      g.fill();
    } else {
      g.fillStyle = "rgba(255,255,255,0.03)";
      g.fill();
      g.strokeStyle = "rgba(242,223,167,0.25)";
      g.lineWidth = 2;
      g.stroke();
    }
    if (d.fellAt === L) {
      g.strokeStyle = "#E0493C";
      g.lineWidth = 3;
      g.setLineDash([8, 6]);
      g.stroke();
      g.setLineDash([]);
      g.beginPath();
      g.moveTo(x + w * 0.35, y + 4);
      g.lineTo(x + w * 0.45, y + bh * 0.55);
      g.lineTo(x + w * 0.4, y + bh - 4);
      g.stroke();
    }
    g.fillStyle = lit ? "rgba(10,18,32,0.85)" : "rgba(242,223,167,0.45)";
    g.font = `700 22px ${display}`;
    g.textAlign = "center";
    g.fillText(LADDER[L - 1].toLocaleString("en-US"), x + w / 2, y + bh - 10);
    g.textAlign = "left";
    if (SAFE_LEVELS.includes(L)) {
      g.fillStyle = "rgba(242,223,167,0.7)";
      g.fillRect(bx - 26, y + bh / 2 - 2, 14, 4);
    }
  }

  // the prize
  const outcomeLine =
    d.outcome === "won" ? "Took the million." : d.outcome === "walked" ? `Walked away at question ${d.reached + 1}.` : d.outcome === "timeout" ? `Ran out of time at question ${d.fellAt}.` : `Fell at question ${d.fellAt}.`;
  g.fillStyle = "#EEE7D8";
  g.font = `600 34px ${body}`;
  g.fillText(d.name ? `${d.name} banked` : "Banked", 84, 430);
  g.fillStyle = "#D9A93E";
  const prizeText = d.prize.toLocaleString("en-US");
  let size = 170;
  g.font = `900 ${size}px ${display}`;
  while (g.measureText(prizeText).width > 560 && size > 80) {
    size -= 6;
    g.font = `900 ${size}px ${display}`;
  }
  g.fillText(prizeText, 80, 430 + size * 0.95);
  g.fillStyle = "#F2DFA7";
  g.font = `700 40px ${display}`;
  g.fillText("AED", 86, 430 + size * 0.95 + 56);
  g.fillStyle = "#EEE7D8";
  g.font = `500 34px ${body}`;
  g.fillText(outcomeLine, 84, 430 + size * 0.95 + 120);

  // host quote
  if (d.quote) {
    g.font = `500 32px ${body}`;
    const lines = wrap(g, `“${d.quote}”`, 540).slice(0, 6);
    let y = 900;
    g.fillStyle = "rgba(242,223,167,0.85)";
    for (const l of lines) {
      g.fillText(l, 84, y);
      y += 44;
    }
    g.fillStyle = "#8B8577";
    g.font = `700 24px ${display}`;
    g.fillText("DAHAB, YOUR HOST", 84, y + 14);
  }

  // footer
  g.fillStyle = "#8B8577";
  g.font = `500 26px ${body}`;
  const mode = d.mode === "daily" ? `Daily Vault, ${d.date}` : d.mode === "custom" ? "Custom vault" : d.mode === "party" ? "Party night" : "Classic";
  g.fillText(`${mode}  ·  ${typeof location !== "undefined" ? location.host : ""}`, 84, H - 84);
  return c;
}

export async function shareCard(d: CardData): Promise<"shared" | "downloaded" | "cancelled"> {
  const c = await drawCard(d);
  const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), "image/png"));
  const file = new File([blob], "ching-ching.png", { type: "image/png" });
  const text = `I banked ${fmtAED(d.prize)} on Who Will Be Ching Ching. Your turn.`;
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], text, url: location.origin });
      return "shared";
    } catch {
      return "cancelled";
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "ching-ching.png";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return "downloaded";
}
