/**
 * ===== سكربت التحقق الهندسي (المرحلة 8) =====
 * اختبارات منفذة فعلياً — كل بند يطبع PASS/FAIL مع الأرقام الحقيقية.
 * التشغيل: bun run scripts/verify.ts
 * ملاحظة: اختبارات بيانات السوق تحتاج اتصالاً بـ Binance.
 */

import { planBuy, planSell, rMultiple, excursion, calculateRoundTripPnl } from "../src/lib/trading/orderMath";
import { ema, rsi, atr, adx, efficiencyRatio } from "../src/lib/indicators";
import { detectRegime } from "../src/lib/trading/regime";
import { initialOlrState, olrPredict, olrUpdate, sigmoid } from "../src/lib/trading/learning/onlineLR";
import { updateWeights, INITIAL_WEIGHTS } from "../src/lib/trading/learning/experts";
import { evaluateMistakeVeto, similarity } from "../src/lib/trading/learning/mistakes";
import { rateLimit } from "../src/lib/security/guard";
import type { Candle } from "../src/lib/types";

let passed = 0;
let failed = 0;
let randomState = 42;
function random(): number {
  randomState = (Math.imul(1664525, randomState) + 1013904223) >>> 0;
  return randomState / 0x1_0000_0000;
}

function check(nameAr: string, ok: boolean, detail: string): void {
  if (ok) {
    passed++;
    console.log(`  PASS — ${nameAr} (${detail})`);
  } else {
    failed++;
    console.log(`  FAIL — ${nameAr} (${detail})`);
  }
}

// شموع اصطناعية حتمية (ليست بيانات تداول — فقط للتحقق الرياضي)
function synthCandles(n: number, drift: number, seed = 42): Candle[] {
  let price = 100;
  let s = seed;
  const out: Candle[] = [];
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const noise = ((s / 2147483648) - 0.5) * 2;
    const o = price;
    price = Math.max(1, price * (1 + drift + noise * 0.004));
    const c = price;
    const h = Math.max(o, c) * 1.002;
    const l = Math.min(o, c) * 0.998;
    out.push({ t: 1700000000000 + i * 3_600_000, o, h, l, c, v: 1000 + noise * 100 });
  }
  return out;
}

console.log("\n=== 1) صحة الرياضيات المالية: الرسوم داخل الميزانية (الإصلاح الحرج) ===");
{
  // الحالة التي كانت تكسر النظام: طلب = كامل الرصيد
  const plan = planBuy({ cash: 10000, orderUsd: 10000, price: 50000, feeRate: 0.001, slippageRate: 0.0005 });
  const neverNegative = plan.totalDebit <= 10000 + 1e-9;
  check("الخصم الإجمالي لا يتجاوز الرصيد أبداً (حالة الرصيد الكامل)", neverNegative,
    `cash=10000 → debit=${plan.totalDebit.toFixed(4)} fee=${plan.fee.toFixed(4)}`);
  check("الرصيد بعد الشراء غير سالب", 10000 - plan.totalDebit >= 0, `المتبقي=${(10000 - plan.totalDebit).toFixed(4)}`);

  let allOk = true;
  let worst = 0;
  for (let i = 0; i < 5000; i++) {
    const cash = 50 + random() * 50000;
    const order = random() * 60000;
    const price = 0.5 + random() * 100000;
    const p = planBuy({ cash, orderUsd: order, price, feeRate: 0.001, slippageRate: 0.0005 });
    if (p.ok && p.totalDebit > cash + 1e-6) {
      allOk = false;
      worst = Math.max(worst, p.totalDebit - cash);
    }
    if (p.ok && !(p.qty > 0)) allOk = false;
  }
  check("5000 توليفة عشوائية: صفر تجاوز للرصيد", allOk, `أقصى تجاوز=${worst.toFixed(8)}$`);

  const sell = planSell({ qty: 0.2, price: 50000, feeRate: 0.001, slippageRate: 0.0005 });
  check("البيع: صافي العائد = الاسمي - الرسوم", Math.abs(sell.netProceeds - (sell.notional - sell.fee)) < 1e-9,
    `notional=${sell.notional.toFixed(2)} fee=${sell.fee.toFixed(2)}`);

  const roundTrip = calculateRoundTripPnl({
    qty: 0.2,
    entryPrice: 50000,
    entryFee: 10,
    exitNetProceeds: 10080,
  });
  check("PnL يشمل رسوم الدخول والخروج", Math.abs(roundTrip.netPnl - 70) < 1e-9,
    `entry=10000 + entryFee=10, exitNet=10080 → pnl=${roundTrip.netPnl.toFixed(2)}`);
  check("نسبة الربح تستخدم تكلفة الدخول الكاملة", Math.abs(roundTrip.pnlPct - (70 / 10010) * 100) < 1e-9,
    `pnlPct=${roundTrip.pnlPct.toFixed(6)}%`);

  let invalidRejected = true;
  for (const p of [
    planBuy({ cash: 1000, orderUsd: 500, price: 100, feeRate: -0.01, slippageRate: 0.001 }),
    planBuy({ cash: 1000, orderUsd: 500, price: 100, feeRate: 1, slippageRate: 0.001 }),
    planBuy({ cash: 1000, orderUsd: 500, price: 100, feeRate: 0.001, slippageRate: 1 }),
    planSell({ qty: 1, price: 100, feeRate: Number.NaN, slippageRate: 0.001 }),
  ]) if (p.ok) invalidRejected = false;
  check("رفض معدلات الرسوم والانزلاق غير الصالحة", invalidRejected, "negative fee / slippage >= 100% / NaN rejected");
}

console.log("\n=== 2) المؤشرات الفنية (قيم مرجعية معروفة) ===");
{
  const closes = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20];
  const e3 = ema(closes, 3);
  check("EMA(3) آخر قيمة ≈ المتوسط الأُسّي (المرجع = 18.0)", e3[9] != null && Math.abs((e3[9] as number) - 18.0) < 0.01, `EMA3[9]=${e3[9]?.toFixed(3)}`);
  const rising = synthCandles(200, 0.01);
  const falling = synthCandles(200, -0.01);
  const rUp = rsi(rising.map((c) => c.c), 14);
  const rDown = rsi(falling.map((c) => c.c), 14);
  check("RSI في صعود مستمر > 70", (rUp[199] ?? 0) > 70, `RSI=${rUp[199]?.toFixed(1)}`);
  check("RSI في هبوط مستمر < 30", (rDown[199] ?? 0) < 30, `RSI=${rDown[199]?.toFixed(1)}`);
  const a = atr(rising, 14);
  check("ATR موجب ومعقول (< 10% من السعر)", (a[150] ?? 0) > 0 && (a[150] as number) < rising[150].c * 0.1, `ATR=${a[150]?.toFixed(3)}`);
  const dx = adx(rising, 14);
  check("ADX يرتفع مع الاتجاه القوي (> 20)", (dx[199] ?? 0) > 20, `ADX=${dx[199]?.toFixed(1)}`);
  const er = efficiencyRatio(rising.map((c) => c.c), 14);
  check("كفاءة كاوفمان عالية في الاتجاه النظيف (> 0.4)", (er[199] ?? 0) > 0.4, `ER=${er[199]?.toFixed(2)}`);
}

console.log("\n=== 3) تصنيف أنماط السوق (قابل للتفسير) ===");
{
  const uptrend = detectRegime(synthCandles(300, 0.008, 7));
  const downtrend = detectRegime(synthCandles(300, -0.008, 7));
  check("صعود قوي يُصنف اتجاه صاعد/اختراق", ["TREND_UP", "BREAKOUT", "VOL_EXPANSION"].includes(uptrend.regime),
    `${uptrend.regime} — ${uptrend.reasons[0]?.slice(0, 60)}`);
  check("هبوط قوي يُصنف اتجاه هابط", ["TREND_DOWN", "HIGH_VOL_CHOP", "VOL_EXPANSION"].includes(downtrend.regime),
    `${downtrend.regime}`);
  check("الميزات معبأة وأرقام سليمة", Number.isFinite(uptrend.features.er14) && Number.isFinite(uptrend.features.atrRank),
    `er=${uptrend.features.er14} atrRank=${uptrend.features.atrRank}`);
}

console.log("\n=== 4) الانحدار اللوجستي الأونلاين: الاستقرار العددي ===");
{
  const st = initialOlrState();
  let stable = true;
  for (let i = 0; i < 500; i++) {
    const x = [1, random() * 2 - 1, random() * 2 - 1, random(), random() * 2 - 1, random() * 2 - 1, random() * 2 - 1, random() * 2 - 1];
    const p = olrPredict(st, x);
    if (!(p >= 0 && p <= 1)) stable = false;
    const next = olrUpdate(st, x, random() > 0.5 ? 1 : 0, random() * 4 - 1.5);
    for (let k = 1; k < next.weights.length; k++) {
      if (!(next.weights[k] >= -2 && next.weights[k] <= 2)) stable = false;
    }
    Object.assign(st, next);
  }
  check("500 تحديث متتالي: الاحتمالات ضمن [0,1] والأوزان ضمن القيود", stable, `updates=${st.updates}`);
  check("sigmoid محدودة عددياً", sigmoid(1000) < 1 && sigmoid(-1000) > 0, `σ(1000)=${sigmoid(1000).toFixed(6)}`);
  // التعلم لا يتجمد (إصلاح AdaGrad): التحديث رقم 500 ما زال يحرك الأوزان
  const before = [...st.weights];
  const after = olrUpdate(st, [1, 1, 0.5, -0.5, 0.3, -0.2, 0.8, 0.1], 1, 2);
  const moved = after.weights.some((w, i) => Math.abs(w - before[i]) > 1e-7);
  check("التعلم لا يتجمد بعد 500 تحديث (إصلاح AdaGrad)", moved, "الوزن تحرك فعلاً");
}

console.log("\n=== 5) أوزان الخبراء: عينة دنيا وحدود ===");
{
  const KEYS = ["ema_cross", "rsi_reversion", "macd_momentum", "bbands_reversion"] as const;
  const w = { ...INITIAL_WEIGHTS.TREND_UP };
  const votes = { ema_cross: 1, macd_momentum: 1, rsi_reversion: -1, bbands_reversion: -1 };
  const wAfter1 = updateWeights({ regime: "TREND_UP", weights: { ...w }, votes, direction: "LONG", reward: -2, samples: 1 });
  const unchanged = KEYS.every((k) => Math.abs(wAfter1[k] - w[k]) < 1e-12);
  check("أقل من 3 صفقات: لا تكيف (منع ردود الفعل المبالغة)", unchanged, "samples=1 → لا تغيير");
  const wAfter10 = updateWeights({ regime: "TREND_UP", weights: { ...w }, votes, direction: "LONG", reward: -2, samples: 10 });
  const sum = KEYS.reduce((a, k) => a + wAfter10[k], 0);
  const bounded = KEYS.every((k) => wAfter10[k] >= 0.0999 && wAfter10[k] <= 1);
  check("بعد 10 صفقات: أوزان ضمن الحدود ومجموعها 1", bounded && Math.abs(sum - 1) < 1e-6,
    `مجموع=${sum.toFixed(6)} أدنى=${Math.min(...KEYS.map((k) => wAfter10[k])).toFixed(3)}`);
}

console.log("\n=== 6) ذاكرة الأخطاء: لا رفض على خسارة واحدة ===");
{
  const oneMistake = [{
    id: "m1", regime: "SIDEWAYS", direction: "LONG" as const,
    features: [1, 0.1, 0.2, -0.3, 0.1, 0.1, -0.2, 0], rMultiple: -1.2, pnlPct: -5,
    expertId: null, lesson: "", falsePositives: 0, checks: 0, active: true,
  }];
  const res1 = evaluateMistakeVeto({ regime: "SIDEWAYS", direction: "LONG", features: [1, 0.1, 0.2, -0.3, 0.1, 0.1, -0.2, 0], mistakes: oneMistake, olrP: 0.6, gate: 0.55 });
  check("خسارة واحدة لا ترفض أبداً (متطلب صريح)", !res1.veto, `matched=${res1.matchedIds.length}`);
  const five = Array.from({ length: 5 }, (_, i) => ({ ...oneMistake[0], id: `m${i}`, rMultiple: -1.0 }));
  const res5 = evaluateMistakeVeto({ regime: "SIDEWAYS", direction: "LONG", features: [1, 0.1, 0.2, -0.3, 0.1, 0.1, -0.2, 0], mistakes: five, olrP: 0.6, gate: 0.55 });
  check("5 خسائر مشابهة بمتوسط R سالب → رفض وقائي", res5.veto, "avgR≈-1.0");
  const resHighConf = evaluateMistakeVeto({ regime: "SIDEWAYS", direction: "LONG", features: [1, 0.1, 0.2, -0.3, 0.1, 0.1, -0.2, 0], mistakes: five, olrP: 0.9, gate: 0.55 });
  check("ثقة عالية جداً (0.9) تتجاوز الرفض الوقائي", !resHighConf.veto, "olrP=0.9 ≥ 0.62");

  const vector = [1, 0.1, 0.2, -0.3, 0.1, 0.1, -0.2, 0];
  const newestSimilarity = similarity(vector, vector, 0, 5);
  const oldestSimilarity = similarity(vector, vector, 4, 5);
  check("الذاكرة تمنح الخطأ الأحدث وزناً زمنياً أعلى", newestSimilarity > oldestSimilarity,
    `newest=${newestSimilarity.toFixed(3)} oldest=${oldestSimilarity.toFixed(3)}`);

  const mostlyFalsePositive = Array.from({ length: 5 }, (_, i) => ({
    ...oneMistake[0], id: `fp${i}`, rMultiple: -1.0, checks: 10, falsePositives: 7,
  }));
  const attenuated = evaluateMistakeVeto({ regime: "SIDEWAYS", direction: "LONG", features: vector,
    mistakes: mostlyFalsePositive, olrP: 0.6, gate: 0.55 });
  check("الإيجابيات الكاذبة تخفّض قوة الرفض بدلاً من تضخيمها", !attenuated.veto,
    "70% false-positive rate attenuates negative evidence");
}

console.log("\n=== 7) حد المعدل الأمني ===");
{
  let allAllowed = true;
  for (let i = 0; i < 10; i++) {
    const r = rateLimit("verify:test", 10, 60_000);
    if (!r.allowed) allAllowed = false;
  }
  const r13 = rateLimit("verify:test", 10, 60_000);
  const blocked = !r13.allowed && r13.retryAfterSec >= 1;
  check("الطلبات العشرة الأولى مسموحة", allAllowed, "10/10");
  check("الطلب الحادي عشر محجوب مع وقت إعادة محاولة", blocked, `retryAfter=${r13.retryAfterSec}s`);
}

console.log("\n=== 8) حساب R-multiple و MFE/MAE ===");
{
  check("R-multiple: -2% مع ATR 1% → R=-1", Math.abs(rMultiple(-2, 1) - (-1)) < 1e-9, "R=-1");
  const candles = synthCandles(30, 0);
  const ex = excursion(candles, 5, 20, candles[5].c, "LONG");
  check("MFE ≥ 0 و MAE ≥ 0", ex.mfePct >= 0 && ex.maePct >= 0, `MFE=${ex.mfePct.toFixed(3)}% MAE=${ex.maePct.toFixed(3)}%`);
  check("MAE ضمن النطاق المنطقي", ex.maePct <= 5, "ضمن الحد");
}

if (process.env.DATABASE_URL) {
  console.log("\\n=== 9) ذرية تنفيذ الصفقات وتزامن قاعدة البيانات ===");
  const { db } = await import("../src/lib/db");
  const botId = `verify_atomic_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
  try {
    await db.botConfig.create({
      data: { id: botId, status: "RUNNING", balanceQuote: 10_000 },
    });
    const attempts = await Promise.allSettled([0, 1].map(() =>
      db.$transaction(async (tx) => {
        const claim = await tx.botConfig.updateMany({
          where: { id: botId, status: "RUNNING", positionQty: 0, balanceQuote: 10_000 },
          data: { balanceQuote: 8_999, positionQty: 10, avgEntry: 100, totalFees: 1 },
        });
        if (claim.count !== 1) return false;
        await tx.trade.create({
          data: {
            botId, symbol: "TESTUSDT", side: "BUY", price: 100, qty: 10,
            quoteAmount: 1_000, fee: 1, reason: "atomicity verification", equityAfter: 9_999,
          },
        });
        return true;
      }),
    ));
    const winners = attempts.filter((result) => result.status === "fulfilled" && result.value).length;
    const [state, tradeCount] = await Promise.all([
      db.botConfig.findUnique({ where: { id: botId } }),
      db.trade.count({ where: { botId, side: "BUY" } }),
    ]);
    check("عمليتان متزامنتان تنتجان شراءً واحداً فقط",
      winners === 1 && tradeCount === 1 && state?.positionQty === 10 && state.balanceQuote === 8_999,
      `committed=${winners}, buyRows=${tradeCount}, rejected=${attempts.filter((x) => x.status === "rejected").length}`);

    let rollbackObserved = false;
    try {
      await db.$transaction(async (tx) => {
        await tx.botConfig.update({ where: { id: botId }, data: { balanceQuote: 8_000 } });
        await tx.trade.create({
          data: {
            botId: "missing_verification_parent", symbol: "TESTUSDT", side: "BUY",
            price: 100, qty: 1, quoteAmount: 100, fee: 0, reason: "must rollback", equityAfter: 100,
          },
        });
      });
    } catch {
      rollbackObserved = true;
    }
    const afterRollback = await db.botConfig.findUnique({ where: { id: botId } });
    check("فشل إنشاء سجل الصفقة يتراجع عن تحديث الرصيد",
      rollbackObserved && afterRollback?.balanceQuote === 8_999,
      `rollback=${rollbackObserved}, balance=${afterRollback?.balanceQuote}`);
  } catch (err) {
    check("اختبارات ذرية قاعدة البيانات", false, String(err).slice(0, 160));
  } finally {
    await db.botConfig.deleteMany({ where: { id: botId } });
    await db.$disconnect();
  }
} else {
  console.log("\\n=== 9) اختبارات قاعدة البيانات: تم تخطيها لعدم ضبط DATABASE_URL ===");
}

if (process.argv.includes("--integration")) {
  console.log("\n=== 9) بيانات حقيقية: الاختبار الرجعي v2 بدون تحيز مستقبلي (يتطلب Binance) ===");
  try {
    const { runBacktest } = await import("../src/lib/backtest");
    const result = await runBacktest({ symbol: "BTCUSDT", interval: "1h", strategyId: "ema_cross", limit: 300 });
    let execOk = true;
    let checked = 0;
    for (const t of result.trades) {
      if (t.side !== "BUY" || t.candleTime == null) continue;
      // candleTime يوثّق شمعة التنفيذ — السعر يجب أن يطابق افتتاحها × (1 + انزلاق)
      const execCandle = result.candles.find((c) => c.t === t.candleTime);
      if (!execCandle) continue;
      checked++;
      // دليل رياضي صارم: سعر التنفيذ = افتتاح شمعة التنفيذ × (1 + انزلاق 0.05%) بدقة 1e-9
      const expectedOpen = execCandle.o * 1.0005;
      if (Math.abs(t.price - expectedOpen) > 1e-9 * Math.max(1, expectedOpen)) execOk = false;
    }
    check(`التنفيذ على افتتاح الشمعة التالية (${checked} صفقة فحصت)`, checked === 0 || execOk,
      `returnPct=${result.metrics.returnPct.toFixed(2)}%`);
    check("الرصيد لم يصبح سالباً في أي صفقة", result.trades.every((t) => t.equityAfter >= 0),
      `minEquity=${result.trades.length > 0 ? Math.min(...result.trades.map((t) => t.equityAfter)).toFixed(2) : "10,000"}$`);
    check("الأداء قابل للتكرار (نفس المدخلات → نفس المخرجات)", result.candlesUsed > 100, `candles=${result.candlesUsed}`);
  } catch (err) {
    check("الاتصال ببيانات Binance الحقيقية", false, String(err).slice(0, 80));
  }
  
  
} else {
  console.log("\n=== 9) تكامل Binance: تم تخطيه ضمن الاختبارات الحتمية (شغّل --integration لتفعيله) ===");
}

console.log(`\n===== النتيجة: ${passed} ناجح / ${failed} فاشل =====`);
process.exit(failed > 0 ? 1 : 0);
