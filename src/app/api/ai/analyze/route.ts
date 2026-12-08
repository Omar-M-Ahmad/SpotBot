import { NextRequest, NextResponse } from "next/server";
import ZAI from "z-ai-web-dev-sdk";
import { guardMutation } from "@/lib/security/guard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface AnalyzeBody {
  kind: "backtest" | "bot";
  metrics: Record<string, unknown>;
  symbol?: string;
  interval?: string;
  strategyName?: string;
  period?: string;
}

function buildPrompt(body: AnalyzeBody): string {
  const m = body.metrics;
  const context = [
    body.kind === "backtest" ? "نوع التحليل: قراءة نتيجة اختبار رجعي" : "نوع التحليل: قراءة أداء الروبوت المباشر (تداول ورقي)",
    body.symbol ? `الزوج: ${body.symbol}` : "",
    body.interval ? `الفاصل الزمني: ${body.interval}` : "",
    body.strategyName ? `الاستراتيجية: ${body.strategyName}` : "",
    body.period ? `فترة البيانات: ${body.period}` : "",
    `المقاييس: ${JSON.stringify(m)}`,
  ]
    .filter(Boolean)
    .join("\n");

  return `أنت محلل أداء أنظمة تداول خوارزمية. اقرأ المقاييس التالية الناتجة من محرك اختبار حقيقي على بيانات Binance الفعلية، واكتب قراءة تحليلية بالعربية من 3 إلى 5 جمل قصيرة:
- علّق على العائد مقارنة بشراء والاحتفاظ، ومعدل الربح، وعمق أكبر تراجع، ومعامل الربح.
- كن متوازناً وصادقاً: إن كانت النتائج ضعيفة قل ذلك بوضوح، وإن كانت قوية وضّح مخاطر الاعتماد على نتائج تاريخية.
- لا تقدم نصائح استثمارية ولا توصيات شراء/بيع، ولا تذكر أرقاماً غير موجودة في المعطيات.
- لا تستخدم عناوين أو نقاط تعداد، نص متصل فقط.

${context}`;
}

export async function POST(req: NextRequest) {
  const denied = await guardMutation(req, "ai_analyze", { maxRequests: 5, windowMs: 60_000 });
  if (denied) return denied;
  try {
    const body = (await req.json()) as AnalyzeBody;
    if (!body || typeof body.metrics !== "object" || body.metrics == null) {
      return NextResponse.json({ error: "معطيات التحليل ناقصة" }, { status: 400 });
    }

    const zai = await ZAI.create();
    const completion = await zai.chat.completions.create({
      messages: [
        {
          role: "assistant",
          content:
            "أنت محلل كمي حيادي وصادق، تكتب بالعربية الفصحى المبسطة، بلا مبالغة ولا وعود أرباح، وتلتزم بعدد الجمل المطلوب.",
        },
        { role: "user", content: buildPrompt(body) },
      ],
      thinking: { type: "disabled" },
    });

    const analysis = completion.choices[0]?.message?.content?.trim();
    if (!analysis) {
      return NextResponse.json({ error: "لم يُرجع المحلل أي نتيجة" }, { status: 502 });
    }
    return NextResponse.json({ analysis });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "فشل تحليل الذكاء الاصطناعي" },
      { status: 500 },
    );
  }
}
